"""
app/services/nodes/n04_pattern_application.py

Node 4 — Pattern Application + Rule Scoring
--------------------------------------------
Applies every pattern in all_patterns against the OCR text.
Supports three pattern types: regex, string, spacy.

For each rule, computes a composite score:
  - proximity_score:   key and value bboxes appear close on same page (key_value rules)
  - specificity_score: how precise the regex is vs generic wildcards
  - hit_count_score:   normalised hit count
  final_score = 0.5 * proximity + 0.3 * specificity + 0.2 * hit_count

The best_rule (highest score) per entity is flagged in extraction_results.
"""
import re
import json
import math
import structlog
from typing import Any
from app.services.state import PatternState

log = structlog.get_logger()

_MAX_MATCHES_PER_PATTERN = 10


# =============================================================================
# Pattern matching helpers
# =============================================================================

def _apply_regex(text: str, pattern_str: str,
                 max_matches: int = _MAX_MATCHES_PER_PATTERN) -> list[str]:
    if not pattern_str:
        return []
    try:
        hits = re.findall(pattern_str, text, re.IGNORECASE | re.MULTILINE)
        out: list[str] = []
        for h in hits:
            if isinstance(h, tuple):
                joined = "".join(g for g in h if g)
                if joined:
                    out.append(joined)
            elif isinstance(h, str) and h:
                out.append(h)
        return out[:max_matches]
    except re.error as e:
        log.warning("pattern.regex_error", pattern=pattern_str, error=str(e))
        return []


def _apply_regex_with_offsets(text: str, pattern_str: str,
                               max_matches: int = _MAX_MATCHES_PER_PATTERN) -> list[dict]:
    if not pattern_str:
        return []
    try:
        out = []
        for m in re.finditer(pattern_str, text, re.IGNORECASE | re.MULTILINE):
            matched = m.group(0) if not m.groups() else "".join(g for g in m.groups() if g)
            if matched:
                out.append({"text": matched, "start": m.start(), "end": m.end()})
            if len(out) >= max_matches:
                break
        return out
    except re.error:
        return []


def _apply_string(text: str, string_pattern: str,
                  string_regex: str | None) -> list[str]:
    if string_regex:
        return _apply_regex(text, string_regex)
    if string_pattern:
        lower_text = text.lower()
        lower_pat  = string_pattern.lower()
        results = []
        idx = 0
        while True:
            pos = lower_text.find(lower_pat, idx)
            if pos == -1:
                break
            results.append(text[pos:pos + len(string_pattern)])
            idx = pos + 1
            if len(results) >= _MAX_MATCHES_PER_PATTERN:
                break
        return results
    return []


def _apply_string_with_offsets(text: str, string_pattern: str,
                                string_regex: str | None) -> list[dict]:
    if string_regex:
        return _apply_regex_with_offsets(text, string_regex)
    if string_pattern:
        lower_text = text.lower()
        lower_pat  = string_pattern.lower()
        results = []
        idx = 0
        while True:
            pos = lower_text.find(lower_pat, idx)
            if pos == -1:
                break
            results.append({
                "text":  text[pos:pos + len(string_pattern)],
                "start": pos,
                "end":   pos + len(string_pattern),
            })
            idx = pos + 1
            if len(results) >= _MAX_MATCHES_PER_PATTERN:
                break
        return results
    return []


def _apply_spacy_pattern(text: str, spacy_pattern: Any) -> list[str]:
    if not spacy_pattern:
        return []
    try:
        if isinstance(spacy_pattern, str):
            spacy_pattern = json.loads(spacy_pattern)
        tokens = [t.get("LOWER") or t.get("TEXT") or t.get("ORTH") or ""
                  for t in spacy_pattern if isinstance(t, dict)]
        if not tokens:
            return []
        regex = r"\s+".join(re.escape(t) for t in tokens if t)
        return _apply_regex(text, regex)
    except Exception as e:
        log.warning("pattern.spacy_error", error=str(e))
        return []


# =============================================================================
# Spatial index
# =============================================================================

def _build_spatial_index(ocr_json) -> tuple[str, list[dict]]:
    """
    Reconstruct the OCR text and build a per-word spatial index.
    Returns (full_text, index) where index entries are:
      {start, end, text, page, x, y, w, h}  (x/y/w/h in OCR-native inch units)
    """
    from app.services.annotation_builder import _words_from_ocr
    words = _words_from_ocr(ocr_json)
    words.sort(key=lambda w: (w["page"], w["bbox"][0]["y"], w["bbox"][0]["x"]))

    parts: list[str] = []
    index: list[dict] = []
    pos = 0

    for w in words:
        txt = w["text"]
        if not txt:
            continue
        bbox = w["bbox"]
        xs = [p["x"] for p in bbox]
        ys = [p["y"] for p in bbox]
        index.append({
            "start": pos,
            "end":   pos + len(txt),
            "text":  txt,
            "page":  w["page"],
            "x":     min(xs),
            "y":     min(ys),
            "w":     max(xs) - min(xs),
            "h":     max(ys) - min(ys),
        })
        parts.append(txt)
        pos += len(txt) + 1

    return " ".join(parts), index


def _match_text_and_spatial_index(ocr_json: dict, max_chars: int = 50_000) -> tuple[str, list[dict]]:
    """
    Text used for regex / string matching must be the same string whose character
    offsets the spatial index was built from (word order, single spaces).  Using
    line-joined OCR text elsewhere (see n01 ``_extract_ocr_text``) desynchronises
    offsets and produces wrong proximity scores and bbox mapping.

    When ``max_chars`` truncates, index entries beyond the cut are dropped so
    every remaining ``start``/``end`` lies on the returned string.
    """
    full_text, index = _build_spatial_index(ocr_json)
    if len(full_text) <= max_chars:
        return full_text, index
    truncated = full_text[:max_chars]
    filt = [e for e in index if e["end"] <= len(truncated)]
    return truncated, filt


def _find_words_for_offset(start: int, end: int,
                            index: list[dict]) -> list[dict]:
    return [e for e in index if e["start"] < end and e["end"] > start]


# =============================================================================
# Scoring helpers
# =============================================================================

def _specificity_score(regex: str | None, string: str | None) -> float:
    pat = regex or string or ""
    if not pat:
        return 0.0
    if pat.strip() in (r"\d+", r".+", r"\w+", r".*", r"\d*", r"\w*"):
        return 0.05
    if len(pat) < 4:
        return 0.10
    escaped_literals = len(re.findall(r"\\[^dwsWDSbBAZ0-9]", pat))
    raw_literals      = len(re.findall(r"[A-Za-z0-9]{2,}", pat))
    generic_tokens    = len(re.findall(r"\\[dwsWDS]|\.\+|\.\*|\.\?", pat))
    score = 0.20
    score += min(0.40, (escaped_literals + raw_literals) * 0.05)
    score -= min(0.15, generic_tokens * 0.05)
    score += min(0.20, len(pat) / 200)
    return max(0.0, min(1.0, score))


def _proximity_score(val_words: list[dict], key_words: list[dict]) -> float:
    if not val_words or not key_words:
        return 0.0
    best = 0.0
    for v in val_words:
        for k in key_words:
            if v["page"] != k["page"]:
                continue
            vx = v["x"] + v["w"] / 2
            vy = v["y"] + v["h"] / 2
            kx = k["x"] + k["w"] / 2
            ky = k["y"] + k["h"] / 2
            dist  = math.sqrt((vx - kx) ** 2 + (vy - ky) ** 2)
            score = 1.0 / (1.0 + dist)
            best  = max(best, score)
    return best


def _score_rule(rb: dict, val_match_offsets: list[dict],
                key_match_offsets: list[dict], spatial_index: list[dict],
                max_val_hits: int) -> dict:
    rule_type = (rb.get("rule") or {}).get("ruleType", "value_only")

    val_words = []
    for m in val_match_offsets:
        val_words.extend(_find_words_for_offset(m["start"], m["end"], spatial_index))

    key_words = []
    for m in key_match_offsets:
        key_words.extend(_find_words_for_offset(m["start"], m["end"], spatial_index))

    if rule_type == "key_value":
        prox = _proximity_score(val_words, key_words)
    else:
        prox = 1.0 if val_words else 0.0

    val_patterns = (rb.get("valuePatterns") or []) + (rb.get("keyPatterns") or [])
    spec = max(
        [_specificity_score(p.get("regexPattern"), p.get("stringPattern"))
         for p in val_patterns] or [0.0]
    )

    hit_n     = len(val_match_offsets)
    hit_score = min(1.0, hit_n / max(max_val_hits, 1))
    composite = 0.5 * prox + 0.3 * spec + 0.2 * hit_score

    return {
        "hit_count":       hit_n,
        "key_hit_count":   len(key_match_offsets),
        "proximity":       round(prox, 3),
        "specificity":     round(spec, 3),
        "hit_count_score": round(hit_score, 3),
        "score":           round(composite, 3),
        "is_best":         False,   # set after all rules scored
    }


# =============================================================================
# Main entity extraction
# =============================================================================

def _extract_entity(entity_name: str, sg: dict, text: str,
                    human_edit: dict | None,
                    user_annotation: dict | None = None,
                    spatial_index: list[dict] | None = None) -> dict[str, Any]:
    all_value_matches: list[str] = []
    all_key_matches:   list[str] = []
    pattern_hits: dict[str, bool] = {}
    rule_scores:  dict[str, dict] = {}

    patterns = sg.get("patterns", [])
    rules    = sg.get("rules", [])

    if human_edit and human_edit.get("regexOverride"):
        m = _apply_regex(text, human_edit["regexOverride"])
        if m:
            all_value_matches.extend(m)

    if user_annotation:
        for v in user_annotation.get("value", []):
            t = v.get("text", "").strip()
            if t:
                seed = _apply_regex(text, re.escape(t))
                all_value_matches.extend(seed)
                pattern_hits[f"user_value::{t}"] = bool(seed)
        for k in user_annotation.get("key", []):
            t = k.get("text", "").strip()
            if t:
                seed = _apply_regex(text, re.escape(t))
                all_key_matches.extend(seed)
                pattern_hits[f"user_key::{t}"] = bool(seed)

    for p in patterns:
        pid   = p.get("_id", "")
        ptype = p.get("type", "regex")
        matches: list[str] = []
        if ptype == "regex" or (not ptype):
            matches = _apply_regex(text, p.get("regexPattern") or "")
        elif ptype == "string":
            matches = _apply_string(text, p.get("stringPattern") or "",
                                    p.get("stringPatternRegex"))
        elif ptype == "spacy":
            matches = _apply_spacy_pattern(text, p.get("spacyPattern"))
        pattern_hits[pid] = bool(matches)
        all_value_matches.extend(matches)

    max_val_hits = 1
    per_rule_val: dict[str, list[dict]] = {}
    per_rule_key: dict[str, list[dict]] = {}

    for rb in rules:
        rule      = rb.get("rule", {})
        rid       = rule.get("_id", "")
        rule_type = rule.get("ruleType", "value_only")

        val_offs: list[dict] = []
        key_offs: list[dict] = []

        for p in rb.get("valuePatterns", []):
            ptype = p.get("type", "regex")
            if ptype == "regex" or (not ptype):
                val_offs.extend(_apply_regex_with_offsets(text, p.get("regexPattern") or ""))
            elif ptype == "string":
                val_offs.extend(_apply_string_with_offsets(text, p.get("stringPattern") or "",
                                                            p.get("stringPatternRegex")))

        if rule_type in ("key_value", "key_only"):
            for kp in rb.get("keyPatterns", []):
                ptype = kp.get("type", "regex")
                if ptype == "regex" or (not ptype):
                    key_offs.extend(_apply_regex_with_offsets(text, kp.get("regexPattern") or ""))
                elif ptype == "string":
                    key_offs.extend(_apply_string_with_offsets(text, kp.get("stringPattern") or "",
                                                                kp.get("stringPatternRegex")))

        per_rule_val[rid] = val_offs
        per_rule_key[rid] = key_offs
        max_val_hits = max(max_val_hits, len(val_offs))

        for m in val_offs:
            all_value_matches.append(m["text"])
        for m in key_offs:
            all_key_matches.append(m["text"])

    for rb in rules:
        rid = (rb.get("rule") or {}).get("_id", "")
        if not rid:
            continue
        rule_scores[rid] = _score_rule(
            rb=rb,
            val_match_offsets=per_rule_val.get(rid, []),
            key_match_offsets=per_rule_key.get(rid, []),
            spatial_index=spatial_index or [],
            max_val_hits=max_val_hits,
        )

    best_rule_id: str | None = None
    if rule_scores:
        best_rule_id = max(rule_scores, key=lambda r: rule_scores[r]["score"])
        for rid, s in rule_scores.items():
            s["is_best"] = (rid == best_rule_id)

    return {
        "value_matches": list(dict.fromkeys(all_value_matches))[:20],
        "key_matches":   list(dict.fromkeys(all_key_matches))[:20],
        "pattern_hits":  pattern_hits,
        "rule_scores":   rule_scores,
        "best_rule_id":  best_rule_id,
        "raw_text_used": text[:200],
    }


def _merge_extraction_across_docs(by_doc: dict[str, dict[str, Any]]) -> dict[str, Any]:
    """
    Combine per-document extraction into aggregate rule_scores and matches.
    best_rule_id is the rule with highest average composite score across docs.
    """
    if len(by_doc) == 1:
        sole_doc_id, sole = next(iter(by_doc.items()))
        return {**sole, "by_doc": {sole_doc_id: sole}}

    all_rule_ids: set[str] = set()
    for res in by_doc.values():
        all_rule_ids.update((res.get("rule_scores") or {}).keys())

    merged_rule_scores: dict[str, dict] = {}
    for rid in all_rule_ids:
        scores = []
        for res in by_doc.values():
            rs = (res.get("rule_scores") or {}).get(rid)
            if rs:
                scores.append(rs)
        if not scores:
            continue
        n = len(scores)
        avg_score = sum(s.get("score", 0) for s in scores) / n
        merged_rule_scores[rid] = {
            "hit_count":       sum(s.get("hit_count", 0) for s in scores),
            "key_hit_count":   sum(s.get("key_hit_count", 0) for s in scores),
            "proximity":       round(sum(s.get("proximity", 0) for s in scores) / n, 3),
            "specificity":     round(sum(s.get("specificity", 0) for s in scores) / n, 3),
            "hit_count_score": round(sum(s.get("hit_count_score", 0) for s in scores) / n, 3),
            "score":           round(avg_score, 3),
            "is_best":         False,
        }

    best_rule_id: str | None = None
    if merged_rule_scores:
        best_rule_id = max(merged_rule_scores, key=lambda r: merged_rule_scores[r]["score"])
        for rid in merged_rule_scores:
            merged_rule_scores[rid]["is_best"] = (rid == best_rule_id)

    value_matches: list[str] = []
    key_matches: list[str] = []
    pattern_hits: dict[str, bool] = {}
    for res in by_doc.values():
        value_matches.extend(res.get("value_matches") or [])
        key_matches.extend(res.get("key_matches") or [])
        for k, v in (res.get("pattern_hits") or {}).items():
            pattern_hits[k] = pattern_hits.get(k, False) or bool(v)

    value_matches = list(dict.fromkeys(value_matches))[:40]
    key_matches = list(dict.fromkeys(key_matches))[:40]

    return {
        "value_matches":     value_matches,
        "key_matches":       key_matches,
        "pattern_hits":      pattern_hits,
        "rule_scores":       merged_rule_scores,
        "best_rule_id":      best_rule_id,
        "raw_text_used":     "",
        "by_doc":            by_doc,
    }


# =============================================================================
# Pipeline node
# =============================================================================

async def pattern_application_node(state: PatternState) -> dict:
    log.info("node.pattern_application.start",
             entities=list(state["all_patterns"].keys()),
             retry=state.get("retry_count", 0))

    docs = state.get("documents")
    if not docs:
        docs = [{
            "doc_id":   "doc_0",
            "pdf_path": state["pdf_path"],
            "ocr_json": state["ocr_json"],
        }]

    extraction_results: dict[str, Any] = {}
    human_edits           = state.get("human_edits", {})
    merged_user_ann       = state.get("user_annotations", {})
    user_by_doc           = state.get("user_annotations_by_doc") or {}

    for entity_name, sg in state["all_patterns"].items():
        by_doc_results: dict[str, dict[str, Any]] = {}
        for doc in docs:
            doc_id = doc.get("doc_id", "doc_0")
            ocr    = doc["ocr_json"]
            full_text, spatial_index = _match_text_and_spatial_index(ocr, max_chars=50_000)
            ann = (user_by_doc.get(doc_id) or {}).get(entity_name)
            if ann is None:
                ann = merged_user_ann.get(entity_name)
            r = _extract_entity(
                entity_name=entity_name,
                sg=sg,
                text=full_text,
                human_edit=human_edits.get(entity_name),
                user_annotation=ann,
                spatial_index=spatial_index,
            )
            by_doc_results[doc_id] = r

        merged = _merge_extraction_across_docs(by_doc_results)
        extraction_results[entity_name] = merged
        best = merged.get("best_rule_id")
        best_score = (merged.get("rule_scores") or {}).get(best, {}).get("score", 0) if best else 0
        log.debug("node.pattern_application.entity",
                  entity=entity_name,
                  value_hits=len(merged.get("value_matches") or []),
                  key_hits=len(merged.get("key_matches") or []),
                  best_rule=best,
                  best_score=round(best_score or 0, 3),
                  doc_count=len(by_doc_results))

    return {"extraction_results": extraction_results}


# =============================================================================
# Per-rule extraction (for /preview-rule endpoint)
# =============================================================================

def extract_for_single_rule(sg: dict, rule_id: str, text: str,
                             override_regex: str | None = None,
                             spatial_index: list[dict] | None = None,
                             ocr_json: Any = None) -> dict:
    if spatial_index is None and ocr_json is not None:
        _, spatial_index = _build_spatial_index(ocr_json)
    spatial_index = spatial_index or []

    target_rule = None
    for rb in sg.get("rules", []):
        if (rb.get("rule") or {}).get("_id") == rule_id:
            target_rule = rb
            break

    if not target_rule:
        return {
            "value_matches": [], "key_matches": [],
            "value_annotations": {}, "key_annotations": {},
            "rule_id": rule_id, "rule_type": "unknown",
            "patterns_used": [], "score": {},
        }

    rule_obj  = target_rule.get("rule", {})
    rule_type = rule_obj.get("ruleType", "value_only")

    val_offsets: list[dict] = []
    key_offsets: list[dict] = []
    patterns_used: list[dict] = []

    if override_regex:
        offs = _apply_regex_with_offsets(text, override_regex)
        val_offsets.extend(offs)
        patterns_used.append({
            "name": "user_override", "regex": override_regex,
            "source": "user_override", "hit_count": len(offs), "side": "value",
        })
    else:
        for p in target_rule.get("valuePatterns", []):
            ptype = p.get("type", "regex")
            offs: list[dict] = []
            if ptype == "regex" or (not ptype):
                offs = _apply_regex_with_offsets(text, p.get("regexPattern") or "")
            elif ptype == "string":
                offs = _apply_string_with_offsets(text, p.get("stringPattern") or "",
                                                   p.get("stringPatternRegex"))
            val_offsets.extend(offs)
            patterns_used.append({
                "name": p.get("name", ""), "regex": p.get("regexPattern") or p.get("stringPattern"),
                "source": p.get("source", "kb"), "hit_count": len(offs), "side": "value",
            })

    if rule_type in ("key_value", "key_only"):
        for kp in target_rule.get("keyPatterns", []):
            ptype = kp.get("type", "regex")
            offs: list[dict] = []
            if ptype == "regex" or (not ptype):
                offs = _apply_regex_with_offsets(text, kp.get("regexPattern") or "")
            elif ptype == "string":
                offs = _apply_string_with_offsets(text, kp.get("stringPattern") or "",
                                                   kp.get("stringPatternRegex"))
            key_offsets.extend(offs)
            patterns_used.append({
                "name": kp.get("name", ""), "regex": kp.get("regexPattern") or kp.get("stringPattern"),
                "source": kp.get("source", "kb"), "hit_count": len(offs), "side": "key",
            })

    from app.services.pdf_renderer import RENDER_DPI

    def _px(word: dict) -> dict:
        x = word["x"] * RENDER_DPI
        y = word["y"] * RENDER_DPI
        w = word["w"] * RENDER_DPI
        h = word["h"] * RENDER_DPI
        return {
            "x": round(x, 2), "y": round(y, 2),
            "w": round(w, 2), "h": round(h, 2),
            "points": f"{x:.2f},{y:.2f} {x+w:.2f},{y:.2f} {x+w:.2f},{y+h:.2f} {x:.2f},{y+h:.2f}",
        }

    val_annotations: dict[str, list] = {}
    for m in val_offsets:
        for word in _find_words_for_offset(m["start"], m["end"], spatial_index):
            pk = str(word["page"])
            val_annotations.setdefault(pk, []).append({
                "rect": _px(word), "match": m["text"],
                "side": "value", "word_text": word["text"],
            })

    key_annotations: dict[str, list] = {}
    for m in key_offsets:
        for word in _find_words_for_offset(m["start"], m["end"], spatial_index):
            pk = str(word["page"])
            key_annotations.setdefault(pk, []).append({
                "rect": _px(word), "match": m["text"],
                "side": "key", "word_text": word["text"],
            })

    score = _score_rule(
        rb=target_rule,
        val_match_offsets=val_offsets,
        key_match_offsets=key_offsets,
        spatial_index=spatial_index,
        max_val_hits=max(len(val_offsets), 1),
    )

    return {
        "value_matches":     list(dict.fromkeys(m["text"] for m in val_offsets))[:30],
        "key_matches":       list(dict.fromkeys(m["text"] for m in key_offsets))[:30],
        "value_annotations": val_annotations,
        "key_annotations":   key_annotations,
        "rule_id":           rule_id,
        "rule_type":         rule_type,
        "patterns_used":     patterns_used,
        "score":             score,
    }
