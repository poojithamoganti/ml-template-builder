"""
app/services/nodes/n09_rule_llm_screen.py

After programmatic validation scores exist, call the LLM once per entity to judge whether
the top-N scoring rules' extracted spans plausibly represent the entity (semantic/type fit).

Output merged into state.llm_rule_screening for the validation-detail API and UI filtering.
"""
from __future__ import annotations

import json
import structlog

from app.services.state import PatternState
from app.core.config import get_settings
from app.services.llm.ollama_llm import get_llm
from app.services.nodes.n04_pattern_application import (
    extract_for_single_rule,
    _match_text_and_spatial_index,
)

log = structlog.get_logger()

_SYSTEM = """You are a document-entity extraction validator.
Given an entity label and data type, a short OCR excerpt, and for each rule the text
the rule's patterns matched (values and keys), decide whether those matches are a
PLAUSIBLE correct extraction for that entity (right kind of information, not obvious garbage).

verdict must be one of:
- "correct" — the extracted value(s) fit the entity (e.g. a date for Payment Date, money for Amount).
- "incorrect" — wrong semantic (e.g. a name where a date is required), or empty matches when the rule should fire.
- "uncertain" — ambiguous, partial, or cannot tell from the strings.

Reply ONLY with a single JSON object, no markdown. Schema:
{"evaluations":[{"rule_id":"string","verdict":"correct|incorrect|uncertain","reason":"one short sentence"}]}"""


def _norm_verdict(v: str) -> str:
    x = (v or "").strip().lower()
    if x in ("correct", "ok", "valid", "good", "pass", "true"):
        return "correct"
    if x in ("incorrect", "bad", "wrong", "invalid", "fail", "false"):
        return "incorrect"
    return "uncertain"


def _parse_evaluations(raw: dict) -> dict[str, dict[str, str]]:
    out: dict[str, dict[str, str]] = {}
    evs = raw.get("evaluations")
    if not isinstance(evs, list):
        return out
    for item in evs:
        if not isinstance(item, dict):
            continue
        rid = item.get("rule_id") or item.get("id") or item.get("ruleId")
        if not rid or not isinstance(rid, str):
            continue
        reason = str(item.get("reason") or item.get("explanation") or "")[:500]
        out[rid] = {
            "verdict": _norm_verdict(str(item.get("verdict") or "uncertain")),
            "reason":  reason,
        }
    return out


async def rule_llm_screen_node(state: PatternState) -> dict:
    s = get_settings()
    if not s.rule_llm_screen_enabled:
        log.info("node.rule_llm_screen.skipped", reason="disabled")
        return {
            "llm_rule_screening":   {},
            "llm_screening_status": "skipped",
        }

    top_n = max(1, min(s.rule_llm_screen_top_n, 20))
    selected = state.get("selected_entities") or []
    extraction = state.get("extraction_results") or {}
    all_patterns = state.get("all_patterns") or {}

    docs = state.get("documents")
    if not docs:
        docs = [{
            "doc_id":   "doc_0",
            "ocr_json": state.get("ocr_json") or {},
        }]
    primary = docs[0]
    ocr_json = primary.get("ocr_json") or {}
    doc_id = primary.get("doc_id", "doc_0")
    full_text, spatial_index = _match_text_and_spatial_index(ocr_json, max_chars=50_000)
    excerpt = full_text[:2800]

    screening: dict[str, dict[str, dict[str, str]]] = {}
    llm = get_llm()
    any_error = False

    for entity_name in selected:
        sg = all_patterns.get(entity_name)
        if not sg:
            continue

        rs_all = (extraction.get(entity_name) or {}).get("rule_scores") or {}
        if not rs_all:
            screening[entity_name] = {}
            continue

        ranked = sorted(
            rs_all.keys(),
            key=lambda rid: (rs_all.get(rid) or {}).get("score") or 0.0,
            reverse=True,
        )[:top_n]

        ent_props = sg.get("entity") or {}
        ent_label = ent_props.get("name") or entity_name
        data_type = ent_props.get("dataType") or "Unknown"

        blocks: list[str] = []
        for rid in ranked:
            ex = extract_for_single_rule(
                sg, rid, full_text,
                override_regex=None,
                spatial_index=spatial_index,
                ocr_json=ocr_json,
            )
            vals = (ex.get("value_matches") or [])[:6]
            keys = (ex.get("key_matches") or [])[:6]
            rmeta = next(
                (rb.get("rule") for rb in sg.get("rules", []) if (rb.get("rule") or {}).get("_id") == rid),
                {},
            )
            rname = (rmeta or {}).get("name") or rid
            rtype = (rmeta or {}).get("ruleType") or "value_only"
            score = (rs_all.get(rid) or {}).get("score")
            blocks.append(
                f"- rule_id: {rid}\n"
                f"  name: {rname}\n"
                f"  ruleType: {rtype}\n"
                f"  matcher_score: {score}\n"
                f"  extracted_values: {json.dumps(vals, ensure_ascii=False)}\n"
                f"  extracted_keys: {json.dumps(keys, ensure_ascii=False)}\n"
            )

        user_prompt = (
            f"Entity label: {ent_label}\n"
            f"Entity dataType: {data_type}\n"
            f"Primary document id (context): {doc_id}\n\n"
            f"OCR excerpt (truncated):\n{excerpt}\n\n"
            f"Top {len(blocks)} rules by matcher score — evaluate each:\n\n"
            + "\n".join(blocks)
            + '\n\nReturn JSON: {"evaluations":[{"rule_id":"...","verdict":"...","reason":"..."}]}'
        )

        entity_screen: dict[str, dict[str, str]] = {}
        try:
            raw = await llm.generate_json(_SYSTEM, user_prompt)
            entity_screen = _parse_evaluations(raw)
            # Ensure every ranked rule has an entry; default uncertain if LLM omitted
            for rid in ranked:
                if rid not in entity_screen:
                    entity_screen[rid] = {
                        "verdict": "uncertain",
                        "reason":  "Model did not return a verdict for this rule.",
                    }
        except Exception as e:
            log.warning("node.rule_llm_screen.llm_failed", entity=entity_name, error=str(e))
            any_error = True
            for rid in ranked:
                entity_screen[rid] = {
                    "verdict": "uncertain",
                    "reason":  f"LLM screening failed: {e!s}"[:300],
                }

        screening[entity_name] = entity_screen

    status = "partial" if any_error else "complete"
    log.info("node.rule_llm_screen.done", status=status, entities=len(screening))

    return {
        "llm_rule_screening":   screening,
        "llm_screening_status": status,
    }
