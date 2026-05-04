"""
Apply an exported template.json (nerTemplateEntitySettings + nerRules) to OCR text
using the same regex/string matching stack as pattern_application (via _extract_entity).
"""
from __future__ import annotations

import json
import structlog

from app.services.annotation_builder import build_annotations
from app.services.nodes.n04_pattern_application import (
    _extract_entity,
    _match_text_and_spatial_index,
)

log = structlog.get_logger()


def _ner_rule_type_to_internal(rt: str | None) -> str:
    x = (rt or "value_only").lower().replace("-", "_")
    if x in ("key_value_pair", "keyvaluepair"):
        return "key_value"
    if x == "value":
        return "value_only"
    return x


def _inline_pattern_to_sg_pattern(p: dict) -> dict:
    """Map templates.json inline pattern to Neo4j-style Pattern node dict for n04."""
    ptype = (p.get("type") or "regex_pattern").lower()
    line = (p.get("pattern") or p.get("regexPattern") or "").strip()
    pid = str(p.get("_id") or "")[:80] or f"inl_{abs(hash(line)) % 10**6}"
    name = p.get("name") or "pattern"
    if ptype == "string_pattern":
        return {
            "_id":             pid,
            "name":            name,
            "type":            "string",
            "stringPattern":   line,
            "stringPatternRegex": line,
            "regexPattern":    None,
        }
    return {
        "_id":            pid,
        "name":           name,
        "type":           "regex",
        "regexPattern":   line,
        "stringPattern":  None,
    }


def _patterns_from_match_setting(ms: dict | None) -> list[dict]:
    if not ms:
        return []
    raw = ms.get("patterns")
    if not raw and ms.get("json"):
        try:
            inner = json.loads(ms["json"]) if isinstance(ms["json"], str) else ms["json"]
            raw = (inner or {}).get("patterns") or []
        except (json.JSONDecodeError, TypeError, AttributeError):
            raw = []
    raw = raw or []
    out = []
    for p in raw:
        if isinstance(p, dict):
            out.append(_inline_pattern_to_sg_pattern(p))
    return out


def template_json_to_all_patterns(template_json: dict) -> dict[str, dict]:
    """
    Build minimal entity subgraphs compatible with _extract_entity from exported template.
    """
    out: dict[str, dict] = {}
    for tes in template_json.get("nerTemplateEntitySettings") or []:
        key = (tes.get("name") or str(tes.get("nerTemplateEntitySettingId"))).strip()
        if not key:
            continue
        rules_out: list[dict] = []
        for nr in tes.get("nerRules") or []:
            rt = _ner_rule_type_to_internal(nr.get("nerRuleType"))
            vms = nr.get("valueMatchSetting") or {}
            kms = nr.get("keyMatchSetting") or {}
            val_pats = _patterns_from_match_setting(vms if isinstance(vms, dict) else {})
            key_pats = _patterns_from_match_setting(kms if isinstance(kms, dict) else {})
            rid = nr.get("nerRuleId")
            rid_str = f"tpl_{rid}" if rid is not None else f"tpl_{abs(hash(key + (nr.get('name') or ''))) % 1000000}"
            rules_out.append({
                "rule": {
                    "_id":      rid_str,
                    "ruleType": rt,
                    "name":     nr.get("name") or key,
                },
                "valuePatterns": val_pats,
                "keyPatterns":   key_pats,
            })
        out[key] = {
            "entity":   {"name": key},
            "patterns": [],
            "rules":    rules_out,
        }
    return out


def _page_count_from_ocr(ocr_json: dict) -> int:
    analyze = ocr_json.get("analyzeResult") or ocr_json
    pages = analyze.get("readResults") or analyze.get("pages") or []
    return max(len(pages), 1)


def run_template_json_on_ocr(template_json: dict, ocr_json: dict) -> dict:
    """
    Returns:
      extraction_results: { entity_name: { value_matches, key_matches, ... } }
      annotations:        build_annotations payload
    """
    allp = template_json_to_all_patterns(template_json)
    if not allp:
        log.warning("template_preview.no_entity_settings")
        return {
            "extraction_results": {},
            "annotations": {"render_dpi": 150, "pages": {}},
        }

    text, spatial = _match_text_and_spatial_index(ocr_json, max_chars=50_000)

    extraction_results: dict[str, dict] = {}
    for entity_name, sg in allp.items():
        extraction_results[entity_name] = _extract_entity(
            entity_name=entity_name,
            sg=sg,
            text=text,
            human_edit=None,
            user_annotation=None,
            spatial_index=spatial,
        )

    pc_ocr = _page_count_from_ocr(ocr_json)
    # Prefer rendered page count if caller passes it — default to OCR-derived
    annotations = build_annotations(ocr_json, extraction_results, pc_ocr)
    return {
        "extraction_results": extraction_results,
        "annotations":        annotations,
    }

