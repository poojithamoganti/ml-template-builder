"""
app/services/nodes/n02_graph_retrieval.py

Node 2 — Graph Retrieval
------------------------
For each selected entity name:
  1. Exact match in Neo4j by name
  2. If found → pull full entity subgraph (patterns + rules)
     AND pull any existing Template → TemplateEntitySetting → NerRule
     subgraph for that entity (used as structural reference in template builder)
  3. If NOT found → vector similarity search to find closest entity,
     pull its subgraph as GraphRAG context for create_patterns_node

All retrieved data is stored in state so downstream nodes never query Neo4j again.
"""
import structlog
from app.services.state import PatternState, EntitySubgraph
from app.services.embeddings.ollama_embedder import get_embedder
from app.core.neo4j_client import run_query

log = structlog.get_logger()

ENTITY_SUBGRAPH_QUERY = """
MATCH (e:Entity {_id: $entity_id})
OPTIONAL MATCH (e)-[lr:LINKED_ENTITY]->(le:Entity)
OPTIONAL MATCH (p:Pattern)-[:EXTRACTS_ENTITY]->(e)
OPTIONAL MATCH (r:Rule)-[:TARGETS_ENTITY]->(e)
OPTIONAL MATCH (r)-[:USES_VALUE_PATTERN]->(vp:Pattern)
OPTIONAL MATCH (r)-[:USES_KEY_PATTERN]->(kp:Pattern)
OPTIONAL MATCH (r)-[:USES_KEY_ENTITY]->(ke:Entity)
RETURN
  e,
  collect(DISTINCT {entity: le, slot: lr.slot})   AS linked,
  collect(DISTINCT p)                              AS patterns,
  collect(DISTINCT {
      rule: r,
      valuePatterns: collect(DISTINCT vp),
      keyPatterns:   collect(DISTINCT kp),
      keyEntities:   collect(DISTINCT ke)
  })                                               AS rules
"""

# Finds Templates whose NerRules relate to this entity's TemplateEntitySetting.
# Gives template_builder the real NerRule/NerMatchSetting shapes to replicate.
TEMPLATE_SUBGRAPH_QUERY = """
MATCH (t:Template)-[:HAS_ENTITY_SETTING]->(tes:TemplateEntitySetting)
      -[:HAS_NER_RULE]->(nr:NerRule)
WHERE tes.nerTemplateId IS NOT NULL
OPTIONAL MATCH (nr)-[:VALUE_MATCH_SETTING]->(vms:NerMatchSetting)
OPTIONAL MATCH (nr)-[:KEY_MATCH_SETTING]->(kms:NerMatchSetting)
OPTIONAL MATCH (vms)-[:INCLUDES_PATTERN]->(vp:Pattern)
OPTIONAL MATCH (kms)-[:INCLUDES_PATTERN]->(kp:Pattern)
WITH t, tes, nr, vms, kms,
     collect(DISTINCT vp) AS valuePatterns,
     collect(DISTINCT kp) AS keyPatterns
WHERE tes.nerTemplateEntitySettingId IS NOT NULL
RETURN t, tes,
  collect(DISTINCT {
      rule: nr,
      valueMatchSetting: vms,
      keyMatchSetting:   kms,
      valuePatterns:     valuePatterns,
      keyPatterns:       keyPatterns
  }) AS nerRules
LIMIT 3
"""

NAME_LOOKUP = """
MATCH (e:Entity)
WHERE e._id = $name
   OR toLower(e._id) = toLower($name)
RETURN e LIMIT 1
"""

VECTOR_SEARCH = """
CALL db.index.vector.queryNodes('entity_embedding', 5, $vec)
YIELD node AS e, score
RETURN e, score ORDER BY score DESC
"""

ENTITY_SUBGRAPH_QUERY = """
MATCH (e:Entity {_id: $entity_id})
OPTIONAL MATCH (e)-[lr:LINKED_ENTITY]->(le:Entity)
WITH e, collect(DISTINCT {entity: le, slot: lr.slot}) AS linked
OPTIONAL MATCH (p:Pattern)-[:EXTRACTS_ENTITY]->(e)
WITH e, linked, collect(DISTINCT p) AS patterns
OPTIONAL MATCH (r:Rule)-[:TARGETS_ENTITY]->(e)
OPTIONAL MATCH (r)-[:USES_VALUE_PATTERN]->(vp:Pattern)
OPTIONAL MATCH (r)-[:USES_KEY_PATTERN]->(kp:Pattern)
OPTIONAL MATCH (r)-[:USES_KEY_ENTITY]->(ke:Entity)
WITH e, linked, patterns, r,
     collect(DISTINCT vp) AS valuePatterns,
     collect(DISTINCT kp) AS keyPatterns,
     collect(DISTINCT ke) AS keyEntities
RETURN
  e,
  linked,
  patterns,
  collect(DISTINCT {
      rule:          r,
      valuePatterns: valuePatterns,
      keyPatterns:   keyPatterns,
      keyEntities:   keyEntities
  }) AS rules
"""

TEMPLATE_SUBGRAPH_QUERY = """
MATCH (t:Template)-[:HAS_ENTITY_SETTING]->(tes:TemplateEntitySetting)
      -[:HAS_NER_RULE]->(nr:NerRule)
WHERE tes.nerTemplateEntitySettingId IS NOT NULL
OPTIONAL MATCH (nr)-[:VALUE_MATCH_SETTING]->(vms:NerMatchSetting)
OPTIONAL MATCH (nr)-[:KEY_MATCH_SETTING]->(kms:NerMatchSetting)
OPTIONAL MATCH (vms)-[:INCLUDES_PATTERN]->(vp:Pattern)
OPTIONAL MATCH (kms)-[:INCLUDES_PATTERN]->(kp:Pattern)
WITH t, tes, nr, vms, kms,
     collect(DISTINCT vp) AS valuePatterns,
     collect(DISTINCT kp) AS keyPatterns
RETURN t, tes,
  collect(DISTINCT {
      rule:              nr,
      valueMatchSetting: vms,
      keyMatchSetting:   kms,
      valuePatterns:     valuePatterns,
      keyPatterns:       keyPatterns
  }) AS nerRules
LIMIT 3
"""


def _to_entity_subgraph(record: dict) -> EntitySubgraph:
    return EntitySubgraph(
        entity=dict(record["e"]),
        linked=[
            {"entity": dict(l["entity"]) if l.get("entity") else None,
             "slot": l.get("slot")}
            for l in (record.get("linked") or []) if l.get("entity")
        ],
        patterns=[dict(p) for p in (record.get("patterns") or []) if p],
        rules=[
            {
                "rule":          dict(rb["rule"]) if rb.get("rule") else {},
                "valuePatterns": [dict(p) for p in (rb.get("valuePatterns") or []) if p],
                "keyPatterns":   [dict(p) for p in (rb.get("keyPatterns") or []) if p],
                "keyEntities":   [dict(e) for e in (rb.get("keyEntities") or []) if e],
            }
            for rb in (record.get("rules") or []) if rb.get("rule")
        ],
    )


def _to_template_context(records: list[dict]) -> list[dict]:
    results = []
    for rec in records:
        t   = dict(rec["t"])   if rec.get("t")   else {}
        tes = dict(rec["tes"]) if rec.get("tes") else {}
        ner_rules = []
        for rb in (rec.get("nerRules") or []):
            ner_rules.append({
                "rule":              dict(rb["rule"]) if rb.get("rule") else {},
                "valueMatchSetting": dict(rb["valueMatchSetting"]) if rb.get("valueMatchSetting") else None,
                "keyMatchSetting":   dict(rb["keyMatchSetting"])   if rb.get("keyMatchSetting")   else None,
                "valuePatterns":     [dict(p) for p in (rb.get("valuePatterns") or []) if p],
                "keyPatterns":       [dict(p) for p in (rb.get("keyPatterns") or []) if p],
            })
        results.append({
            "template":              t,
            "templateEntitySetting": tes,
            "nerRules":              ner_rules,
        })
    return results


async def graph_retrieval_node(state: PatternState) -> dict:
    log.info("node.graph_retrieval.start", entities=state["selected_entities"])
    embedder = get_embedder()

    existing:          dict[str, EntitySubgraph] = {}
    template_contexts: dict[str, list]           = {}
    new_entities:      list[str]                 = []

    for name in state["selected_entities"]:

        # ── Exact match ────────────────────────────────────────────────────
        rows = await run_query(NAME_LOOKUP, name=name)
        if rows:
            entity_id = rows[0]["e"]["_id"]
            sg_rows   = await run_query(ENTITY_SUBGRAPH_QUERY, entity_id=entity_id)
            if sg_rows:
                existing[name] = _to_entity_subgraph(sg_rows[0])
            tmpl_rows = await run_query(TEMPLATE_SUBGRAPH_QUERY, entity_id=entity_id)
            if tmpl_rows:
                template_contexts[name] = _to_template_context(tmpl_rows)
                log.info("node.graph_retrieval.found_template",
                         name=name, count=len(tmpl_rows))
            log.info("node.graph_retrieval.found_exact", name=name)
            continue

        # ── Vector search for new entities ─────────────────────────────────
        log.info("node.graph_retrieval.vector_search", name=name)
        SIMILARITY_THRESHOLD = 0.82   # below this → treat as genuinely new entity
        try:
            vec      = await embedder.embed(name)
            sim_rows = await run_query(VECTOR_SEARCH, vec=vec)
        except Exception as e:
            log.warning("node.graph_retrieval.vector_failed", name=name, error=str(e))
            sim_rows = []

        best_match = next(
            (r for r in sim_rows if r["score"] >= SIMILARITY_THRESHOLD), None
        )

        if best_match:
            top_id  = best_match["e"]["_id"]
            sg_rows = await run_query(ENTITY_SUBGRAPH_QUERY, entity_id=top_id)
            if sg_rows:
                existing[f"__similar__{name}"] = _to_entity_subgraph(sg_rows[0])
            tmpl_rows = await run_query(TEMPLATE_SUBGRAPH_QUERY, entity_id=top_id)
            if tmpl_rows:
                template_contexts[f"__similar__{name}"] = _to_template_context(tmpl_rows)
            log.info("node.graph_retrieval.found_similar",
                     name=name, similar_to=best_match["e"].get("name"),
                     score=best_match["score"])
        else:
            if sim_rows:
                log.info("node.graph_retrieval.weak_match_skipped",
                         name=name,
                         top_score=sim_rows[0]["score"],
                         top_match=sim_rows[0]["e"].get("name"),
                         threshold=SIMILARITY_THRESHOLD)
            else:
                log.info("node.graph_retrieval.no_similar_found", name=name)

        new_entities.append(name)

    return {
        "existing_entities":          existing,
        "new_entities":               new_entities,
        "existing_template_contexts": template_contexts,
    }
