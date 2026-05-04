"""
app/services/nodes/n05_validation.py

Node 5 — Validation
--------------------
Scores extraction quality per entity using three signals:
  1. Value match coverage   — did we get at least one value match?
  2. Key match coverage     — did we get key matches for key_value rules?
  3. Pattern hit rate       — fraction of patterns that fired

Scoring is recorded for the UI. The graph then runs rule LLM screening (n09) and
always pauses for human validation at human_interrupt.
"""
import structlog
from app.services.state import PatternState
from app.core.config import get_settings

log = structlog.get_logger()


def _score_entity(entity_name: str, sg: dict, result: dict) -> float:
    """
    Returns a float 0.0–1.0 representing extraction quality.
    """
    rules    = sg.get("rules", [])
    patterns = sg.get("patterns", [])
    score_parts: list[float] = []

    value_matches = result.get("value_matches", [])
    key_matches   = result.get("key_matches", [])
    pattern_hits  = result.get("pattern_hits", {})

    # ── Signal 1: value match presence ────────────────────────────────────
    score_parts.append(1.0 if value_matches else 0.0)

    # ── Signal 2: key match (only relevant for key_value rules) ───────────
    has_key_value_rule = any(
        (rb.get("rule") or {}).get("ruleType") == "key_value"
        for rb in rules
    )
    if has_key_value_rule:
        score_parts.append(1.0 if key_matches else 0.0)

    # ── Signal 3: pattern hit rate ─────────────────────────────────────────
    if pattern_hits:
        hit_rate = sum(1 for v in pattern_hits.values() if v) / len(pattern_hits)
        score_parts.append(hit_rate)

    # ── Signal 4: compound entity — both linked entities must resolve ──────
    entity_props = sg.get("entity", {})
    if entity_props.get("compoundEntityScope"):
        linked = sg.get("linked", [])
        if linked:
            # For compound entities we expect value_matches to contain
            # multiple segments — one per linked entity
            resolved = min(len(value_matches), len(linked)) / len(linked)
            score_parts.append(resolved)

    if not score_parts:
        return 0.0

    return sum(score_parts) / len(score_parts)


async def validation_node(state: PatternState) -> dict:
    """
    Input:  all_patterns, extraction_results, retry_count
    Output: validation_scores, retry_count (incremented)
    """
    s = get_settings()
    log.info("node.validation.start", retry=state.get("retry_count", 0))

    scores: dict[str, float] = {}
    all_patterns = state.get("all_patterns", {})
    extraction   = state.get("extraction_results", {})

    for entity_name, sg in all_patterns.items():
        result = extraction.get(entity_name, {})
        score  = _score_entity(entity_name, sg, result)
        scores[entity_name] = round(score, 3)
        log.info("node.validation.score", entity=entity_name, score=score)

    avg = sum(scores.values()) / max(len(scores), 1)
    log.info("node.validation.avg", avg=avg,
             pass_threshold=s.validation_pass_threshold,
             human_threshold=s.validation_human_threshold)

    return {
        "validation_scores": scores,
        "retry_count": state.get("retry_count", 0) + 1,
    }



# ── Conditional edge function — called by entity router ───────────────────────
def route_after_retrieval(state: PatternState) -> str:
    if state.get("new_entities"):
        return "create_patterns"
    return "pattern_application"
