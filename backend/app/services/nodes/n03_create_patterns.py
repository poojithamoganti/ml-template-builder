"""
app/services/nodes/n03_create_patterns.py

Node 3 — Create Patterns  (only reached for new_entities)
----------------------------------------------------------
For each entity NOT found in Neo4j:

  1. Pulls similar entity subgraphs from existing_entities
     (those stored under "__similar__<name>" by graph_retrieval_node).

  2. NEW: Reads user_annotations from state — the user has tagged
     specific tokens on the PDF as "key" or "value" for each entity.
     These tagged texts become ground-truth examples for the LLM.

  3. Calls Ollama/llama3.1:8b with both the GraphRAG context
     AND the user's annotated examples.

  4. Generates patterns + rules in the EXACT same JSON schema as existing.
     Patterns derived directly from user annotations are tagged
     source='user_annotation', LLM-generated ones are source='generated'.

  5. Assigns fresh UUIDs and merges into all_patterns.
"""
import json
import re
import uuid
import structlog
from app.services.state import PatternState, EntitySubgraph
from app.services.llm.ollama_llm import get_llm

log = structlog.get_logger()

SYSTEM_PROMPT = """You are a document extraction pattern engineer.
Your job is to generate extraction patterns for new document entities.
You will be shown:
  1. Examples of structurally similar existing entities and their patterns
  2. Tokens the user has explicitly annotated as keys/values on the document
You MUST reply ONLY with a single valid JSON object — no markdown, no explanation.
The JSON must exactly match the schema shown."""


def _build_context_block(similar_subgraphs):
    """Serialise similar entity subgraphs into readable LLM context."""
    if not similar_subgraphs:
        return "No similar entities found in the knowledge graph."
    blocks = []
    for original_name, sg in similar_subgraphs:
        e = sg["entity"]
        pattern_lines = "\n".join(
            f"    - type={p.get('type')} | regex={p.get('regexPattern')} "
            f"| string={p.get('stringPattern')}"
            for p in sg["patterns"]
        )
        rule_lines = "\n".join(
            f"    - ruleType={rb['rule'].get('ruleType')} "
            f"| key={rb['rule'].get('keyJson')} "
            f"| value={rb['rule'].get('valueJson')}"
            for rb in sg["rules"]
        )
        blocks.append(f"""
Similar entity: "{e.get('name')}" (retrieved for: "{original_name}")
  entityType: {e.get('entityType')} | dataType: {e.get('dataType')}
  Patterns:
{pattern_lines or "    (none)"}
  Rules:
{rule_lines or "    (none)"}""")
    return "\n".join(blocks)


def _build_annotation_block(entity_name: str, annotation: dict | None) -> str:
    """Serialise the user's bbox annotations for this entity."""
    if not annotation:
        return "(user did not annotate this entity)"
    keys   = annotation.get("key",   [])
    values = annotation.get("value", [])

    parts = []
    if keys:
        parts.append("  Key tokens (the LABELS for this entity):")
        for k in keys[:5]:
            parts.append(f'    - "{k.get("text", "")}"  on page {k.get("page", 0)}')
    if values:
        parts.append("  Value tokens (the actual extracted DATA):")
        for v in values[:5]:
            parts.append(f'    - "{v.get("text", "")}"  on page {v.get("page", 0)}')
    if not parts:
        return "(no annotations)"
    return "\n".join(parts)


def _build_user_prompt(entity_name, context, annotation_block, ocr_sample):
    return f"""Generate extraction patterns for the new entity: "{entity_name}"

=== USER'S GROUND-TRUTH ANNOTATIONS ===
The user has manually tagged these tokens in the document:
{annotation_block}

These annotations are AUTHORITATIVE — your generated regex/string patterns MUST match
the value examples above when applied to similar text.

=== STRUCTURALLY SIMILAR ENTITIES IN KNOWLEDGE BASE ===
{context}

=== OCR TEXT SAMPLE ===
{ocr_sample}

=== OUTPUT SCHEMA (follow EXACTLY) ===
{{
  "entity": {{
    "name": "string", "entityType": "single|compound",
    "dataType": "string", "compoundEntityScope": null
  }},
  "patterns": [
    {{
      "name": "string",
      "type": "regex|string|spacy",
      "regexPattern": "string or null",
      "stringPattern": "string or null",
      "stringPatternRegex": "string or null",
      "spacyPattern": []
    }}
  ],
  "rules": [
    {{
      "name": "string",
      "ruleType": "key_value|value_only|key_only",
      "filtersJson": {{}},
      "entityJson": {{"entityId": "placeholder"}},
      "valueJson": {{"valuePattern": []}},
      "keyJson":   {{"keyPattern": [], "keyEntity": []}}
    }}
  ],
  "linked": []
}}

If user provided BOTH key and value annotations → ruleType MUST be "key_value".
If user provided ONLY value annotations → ruleType MUST be "value_only".
If user provided ONLY key annotations  → ruleType MUST be "key_only".

Reply ONLY with the JSON. No explanation. No markdown."""


def _patterns_from_annotations(entity_name: str, annotation: dict) -> tuple[list[dict], list[dict]]:
    """
    Convert user's annotated tokens into seed patterns BEFORE calling the LLM.
    These are tagged source='user_annotation' for gap analysis.

    Returns (value_patterns, key_patterns) — each is a list of Pattern dicts.
    """
    val_patterns = []
    key_patterns = []

    for v in annotation.get("value", []):
        text = v.get("text", "").strip()
        if not text:
            continue
        # Build a regex that matches this exact text (escaped)
        val_patterns.append({
            "_id":                str(uuid.uuid4()),
            "name":               f"{entity_name}_user_value_{len(val_patterns)}",
            "type":               "regex",
            "regexPattern":       re.escape(text),
            "stringPattern":      text,
            "stringPatternRegex": None,
            "spacyPattern":       "[]",
            "source":             "user_annotation",
        })

    for k in annotation.get("key", []):
        text = k.get("text", "").strip()
        if not text:
            continue
        key_patterns.append({
            "_id":                str(uuid.uuid4()),
            "name":               f"{entity_name}_user_key_{len(key_patterns)}",
            "type":               "string",
            "regexPattern":       None,
            "stringPattern":      text,
            "stringPatternRegex": re.escape(text),
            "spacyPattern":       "[]",
            "source":             "user_annotation",
        })

    return val_patterns, key_patterns


def _assign_ids(generated: dict, entity_name: str,
                annotation_patterns: tuple[list, list]) -> EntitySubgraph:
    """Stamp UUIDs on LLM output and merge with annotation-derived patterns."""
    val_ann_patterns, key_ann_patterns = annotation_patterns

    entity_id = str(uuid.uuid4())
    generated["entity"]["_id"]    = entity_id
    generated["entity"]["source"] = "generated"

    # LLM patterns (tagged 'generated')
    llm_patterns = []
    for p in generated.get("patterns", []):
        p["_id"]    = str(uuid.uuid4())
        p["source"] = "generated"
        llm_patterns.append(p)

    # Combine: user annotations FIRST (highest priority), then LLM
    all_patterns = val_ann_patterns + key_ann_patterns + llm_patterns
    pattern_ids  = [p["_id"] for p in all_patterns]
    val_pattern_ids = [p["_id"] for p in val_ann_patterns + llm_patterns
                       if p.get("name", "").endswith("_value") or "value" in p.get("name", "")]
    key_pattern_ids = [p["_id"] for p in key_ann_patterns]

    # Rules
    out_rules = []
    for rb in generated.get("rules", []):
        rule_obj = rb if "ruleType" in rb else rb.get("rule", rb)
        rule_obj["_id"]        = str(uuid.uuid4())
        rule_obj["source"]     = "generated"
        rule_obj["entityJson"] = {"entityId": entity_id}
        if rule_obj.get("valueJson"):
            rule_obj["valueJson"]["valuePattern"] = val_pattern_ids or pattern_ids
        out_rules.append({
            "rule":          rule_obj,
            "valuePatterns": val_ann_patterns + llm_patterns,
            "keyPatterns":   key_ann_patterns,
            "keyEntities":   [],
        })

    return EntitySubgraph(
        entity=generated["entity"],
        linked=generated.get("linked", []),
        patterns=all_patterns,
        rules=out_rules,
    )


async def create_patterns_node(state: PatternState) -> dict:
    """
    Input:  new_entities, existing_entities (with __similar__ keys),
            ocr_text_sample, user_annotations
    Output: all_patterns (merged existing + new)
    """
    log.info("node.create_patterns.start", new_entities=state["new_entities"])
    llm = get_llm()
    all_patterns = dict(state.get("all_patterns", {}))

    # Carry confirmed existing entities through
    for name, sg in state["existing_entities"].items():
        if not name.startswith("__similar__"):
            all_patterns[name] = sg

    user_anns = state.get("user_annotations", {})

    for entity_name in state["new_entities"]:
        # Similar context for GraphRAG
        sim_key = f"__similar__{entity_name}"
        similar_subgraphs = []
        if sim_key in state["existing_entities"]:
            similar_subgraphs.append((entity_name, state["existing_entities"][sim_key]))

        context_block    = _build_context_block(similar_subgraphs)
        annotation       = user_anns.get(entity_name, {})
        annotation_block = _build_annotation_block(entity_name, annotation)
        user_prompt      = _build_user_prompt(
            entity_name=entity_name,
            context=context_block,
            annotation_block=annotation_block,
            ocr_sample=state.get("ocr_text_sample", "")[:1500],
        )

        # Build user-annotation seed patterns (these are kept regardless of LLM result)
        ann_patterns = _patterns_from_annotations(entity_name, annotation)

        log.info("node.create_patterns.calling_llm",
                 entity=entity_name,
                 has_annotation=bool(annotation),
                 ann_value_count=len(ann_patterns[0]),
                 ann_key_count=len(ann_patterns[1]))

        try:
            generated = await llm.generate_json(SYSTEM_PROMPT, user_prompt)
            sg = _assign_ids(generated, entity_name, ann_patterns)
            all_patterns[entity_name] = sg
            log.info("node.create_patterns.ok",
                     entity=entity_name,
                     patterns=len(sg["patterns"]),
                     rules=len(sg["rules"]))
        except Exception as e:
            log.error("node.create_patterns.failed", entity=entity_name, error=str(e))
            # Fallback — at least keep the user's annotated patterns
            val_p, key_p = ann_patterns
            all_patterns[entity_name] = EntitySubgraph(
                entity={
                    "name": entity_name, "_id": str(uuid.uuid4()),
                    "entityType": "single", "dataType": "unknown",
                    "source": "generated",
                },
                linked=[],
                patterns=val_p + key_p,
                rules=[{
                    "rule": {
                        "_id":      str(uuid.uuid4()),
                        "name":     f"{entity_name}_rule",
                        "ruleType": "key_value" if key_p else "value_only",
                        "source":   "user_annotation",
                        "filtersJson": "{}",
                        "entityJson":  json.dumps({"entityId": ""}),
                        "valueJson":   json.dumps({"valuePattern": [p["_id"] for p in val_p]}),
                        "keyJson":     json.dumps({"keyPattern": [p["_id"] for p in key_p], "keyEntity": []}),
                    },
                    "valuePatterns": val_p,
                    "keyPatterns":   key_p,
                    "keyEntities":   [],
                }],
            )

    return {"all_patterns": all_patterns}
