"""
app/services/nodes/n07_write_to_graph.py

Node 7 — Write to Graph
------------------------
Persists newly generated entities, patterns, and rules to Neo4j.
Only writes entities that were in new_entities (not already in DB).
After writing, embeds the new entity name and upserts into the
Neo4j vector index so future retrievals can find it.

Also upserts embeddings for existing entities if they don't have one yet.
"""
import json
import structlog
from app.services.state import PatternState, EntitySubgraph
from app.services.embeddings.ollama_embedder import get_embedder
from app.core.neo4j_client import run_query

log = structlog.get_logger()


def _entity_embed_text(sg: EntitySubgraph) -> str:
    """Canonical string to embed for an entity."""
    e = sg["entity"]
    return f"{e.get('name', '')} {e.get('entityType', '')} {e.get('dataType', '')}"


async def _write_entity(sg: EntitySubgraph):
    e = sg["entity"]
    await run_query("""
        MERGE (e:Entity {_id: $id})
        SET e.name               = $name,
            e.entityType         = $entityType,
            e.dataType           = $dataType,
            e.compoundEntityScope= $compoundEntityScope,
            e.source             = $source
    """,
        id=e["_id"], name=e.get("name"), entityType=e.get("entityType"),
        dataType=e.get("dataType"), compoundEntityScope=e.get("compoundEntityScope"),
        source=e.get("source", "generated"),
    )

    for link in sg.get("linked", []):
        le = link.get("entity")
        if not le:
            continue
        await run_query("""
            MERGE (le:Entity {_id: $lid})
            SET le.name       = $lname,
                le.dataType   = $ldataType,
                le.entityType = $lentityType
            WITH le
            MATCH (e:Entity {_id: $eid})
            MERGE (e)-[:LINKED_ENTITY {slot: $slot}]->(le)
        """,
            lid=le["_id"], lname=le.get("name"), ldataType=le.get("dataType"),
            lentityType=le.get("entityType", "single"),
            eid=e["_id"], slot=link.get("slot"),
        )


async def _write_patterns(sg: EntitySubgraph):
    e = sg["entity"]
    for p in sg.get("patterns", []):
        spacy = p.get("spacyPattern")
        spacy_str = json.dumps(spacy) if isinstance(spacy, list) else (spacy or "[]")
        await run_query("""
            MERGE (p:Pattern {_id: $id})
            SET p.name               = $name,
                p.type               = $type,
                p.regexPattern       = $regexPattern,
                p.stringPattern      = $stringPattern,
                p.stringPatternRegex = $stringPatternRegex,
                p.spacyPattern       = $spacyPattern,
                p.source             = $source
            WITH p
            MATCH (e:Entity {_id: $eid})
            MERGE (p)-[:EXTRACTS_ENTITY]->(e)
        """,
            id=p["_id"], name=p.get("name"), type=p.get("type"),
            regexPattern=p.get("regexPattern"), stringPattern=p.get("stringPattern"),
            stringPatternRegex=p.get("stringPatternRegex"),
            spacyPattern=spacy_str, source=p.get("source", "generated"),
            eid=e["_id"],
        )


async def _write_rules(sg: EntitySubgraph):
    e = sg["entity"]
    for rb in sg.get("rules", []):
        r = rb.get("rule", {})
        if not r.get("_id"):
            continue
        await run_query("""
            MERGE (r:Rule {_id: $id})
            SET r.name       = $name,
                r.ruleType   = $ruleType,
                r.filtersJson= $filtersJson,
                r.entityJson = $entityJson,
                r.valueJson  = $valueJson,
                r.keyJson    = $keyJson
            WITH r
            MATCH (e:Entity {_id: $eid})
            MERGE (r)-[:TARGETS_ENTITY]->(e)
        """,
            id=r["_id"], name=r.get("name"), ruleType=r.get("ruleType"),
            filtersJson=json.dumps(r.get("filtersJson") or {}),
            entityJson=json.dumps(r.get("entityJson") or {}),
            valueJson=json.dumps(r.get("valueJson") or {}),
            keyJson=json.dumps(r.get("keyJson") or {}),
            eid=e["_id"],
        )
        for vp in rb.get("valuePatterns", []):
            if vp and vp.get("_id"):
                await run_query("""
                    MATCH (r:Rule {_id: $rid}), (p:Pattern {_id: $pid})
                    MERGE (r)-[:USES_VALUE_PATTERN]->(p)
                """, rid=r["_id"], pid=vp["_id"])

        for kp in rb.get("keyPatterns", []):
            if kp and kp.get("_id"):
                await run_query("""
                    MATCH (r:Rule {_id: $rid}), (p:Pattern {_id: $pid})
                    MERGE (r)-[:USES_KEY_PATTERN]->(p)
                """, rid=r["_id"], pid=kp["_id"])

        for ke in rb.get("keyEntities", []):
            if ke and ke.get("_id"):
                await run_query("""
                    MATCH (r:Rule {_id: $rid}), (e:Entity {_id: $eid})
                    MERGE (r)-[:USES_KEY_ENTITY]->(e)
                """, rid=r["_id"], eid=ke["_id"])


async def _upsert_embedding(sg: EntitySubgraph):
    embedder = get_embedder()
    text = _entity_embed_text(sg)
    vec  = await embedder.embed(text)
    await run_query("""
        MATCH (e:Entity {_id: $id})
        SET e.embedding = $vec
    """, id=sg["entity"]["_id"], vec=vec)


async def write_to_graph_node(state: PatternState) -> dict:
    """
    Input:  new_entities, all_patterns, rule_actions, entity_approvals
    Output: status update

    Only writes:
      - Entities that the user APPROVED in Validate Template
      - Rules that were NOT rejected in Validate Rules
      - Patterns associated with non-rejected rules
    """
    log.info("node.write_to_graph.start", new_entities=state.get("new_entities", []))
    all_patterns     = state.get("all_patterns", {})
    rule_actions     = state.get("rule_actions", {})
    entity_approvals = state.get("entity_approvals", {})

    # If user did Validate Template, only write entities they approved.
    # If user skipped, write everything that wasn't explicitly rejected.
    if entity_approvals:
        approved_only = {n for n, s in entity_approvals.items() if s == "approved"}
    else:
        approved_only = None  # write everything not explicitly rejected

    for entity_name in state.get("new_entities", []):
        if approved_only is not None and entity_name not in approved_only:
            log.info("node.write_to_graph.skip_unapproved", entity=entity_name)
            continue

        sg = all_patterns.get(entity_name)
        if not sg:
            log.warning("node.write_to_graph.missing", entity=entity_name)
            continue

        # Apply rule_actions: drop rejected rules, modify overridden ones
        sg = _apply_rule_actions(sg, rule_actions.get(entity_name, {}))
        if not sg.get("rules"):
            log.info("node.write_to_graph.no_rules_left", entity=entity_name)
            continue

        log.info("node.write_to_graph.writing", entity=entity_name)
        await _write_entity(sg)
        await _write_patterns(sg)
        await _write_rules(sg)
        await _upsert_embedding(sg)
        log.info("node.write_to_graph.done", entity=entity_name)

    # Refresh embeddings on existing entities that don't have one
    for name, sg in state.get("existing_entities", {}).items():
        if not name.startswith("__similar__") and not sg["entity"].get("embedding"):
            try:
                await _upsert_embedding(sg)
            except Exception as e:
                log.warning("node.write_to_graph.embed_existing_failed",
                            entity=name, error=str(e))

    return {"status": "running"}


def _apply_rule_actions(sg: dict, actions: dict[str, dict]) -> dict:
    """
    Filter and mutate rules based on user's Validate Rules decisions.
      action='reject'    → rule is removed
      action='override'  → rule's primary value pattern regex is replaced
      action='approve' (or missing) → rule unchanged
    """
    if not actions:
        return sg

    new_rules = []
    for rb in sg.get("rules", []):
        rid = (rb.get("rule") or {}).get("_id", "")
        decision = actions.get(rid, {})
        action = decision.get("action", "approve")

        if action == "reject":
            continue

        if action == "override":
            override_regex = decision.get("regex")
            if override_regex:
                # Replace value patterns with a single regex pattern
                import uuid as _uuid
                new_pattern = {
                    "_id":           str(_uuid.uuid4()),
                    "name":          f"override_{rid[:8]}",
                    "type":          "regex",
                    "regexPattern":  override_regex,
                    "stringPattern": None,
                    "stringPatternRegex": None,
                    "spacyPattern":  "[]",
                    "source":        "user_override",
                }
                rb["valuePatterns"] = [new_pattern]
                # Also rewrite valueJson so Cypher loader picks up the new pattern
                rule = rb["rule"]
                if isinstance(rule.get("valueJson"), dict):
                    rule["valueJson"]["valuePattern"] = [new_pattern["_id"]]
                elif isinstance(rule.get("valueJson"), str):
                    import json as _json
                    try:
                        vj = _json.loads(rule["valueJson"])
                        vj["valuePattern"] = [new_pattern["_id"]]
                        rule["valueJson"] = _json.dumps(vj)
                    except Exception:
                        pass

        new_rules.append(rb)

    sg = dict(sg)
    sg["rules"] = new_rules
    # Drop patterns that are no longer referenced by any rule
    referenced_ids = set()
    for rb in new_rules:
        for p in rb.get("valuePatterns", []):
            if p.get("_id"): referenced_ids.add(p["_id"])
        for p in rb.get("keyPatterns", []):
            if p.get("_id"): referenced_ids.add(p["_id"])
    sg["patterns"] = [p for p in sg.get("patterns", [])
                      if p.get("_id") in referenced_ids
                      or p.get("source") == "user_annotation"]
    return sg
