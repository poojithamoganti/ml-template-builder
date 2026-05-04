"""
app/services/annotation_builder.py

Builds per-page annotation data by matching extraction results
back to the original OCR word-level bounding boxes.

Azure OCR bbox format (your schema):
  boundingBox: [
    {"x": float, "y": float},   # top-left
    {"x": float, "y": float},   # top-right
    {"x": float, "y": float},   # bottom-right
    {"x": float, "y": float},   # bottom-left
  ]
  units: "inch"
  resX: 72, resY: 72            # DPI the coords are relative to
  pageNumber: int               # 1-indexed
  text: str                     # word/token text

Strategy:
  For each entity extraction result (value_matches + key_matches),
  we find every OCR word whose text appears in the matched string,
  on the correct page, and record its bbox.

  We return normalised pixel coordinates at RENDER_DPI (150) so the
  frontend can draw SVG overlays directly on the rendered PNG images.
"""
import re
from collections import defaultdict
from app.services.pdf_renderer import RENDER_DPI

# Entity colour palette — one per entity, cycles if >8 entities
ENTITY_COLORS = [
    {"stroke": "#2563eb", "fill": "rgba(37,99,235,0.12)"},   # blue
    {"stroke": "#16a34a", "fill": "rgba(22,163,74,0.12)"},   # green
    {"stroke": "#d97706", "fill": "rgba(217,119,6,0.12)"},   # amber
    {"stroke": "#dc2626", "fill": "rgba(220,38,38,0.12)"},   # red
    {"stroke": "#7c3aed", "fill": "rgba(124,58,237,0.12)"},  # violet
    {"stroke": "#0891b2", "fill": "rgba(8,145,178,0.12)"},   # cyan
    {"stroke": "#be185d", "fill": "rgba(190,24,93,0.12)"},   # pink
    {"stroke": "#065f46", "fill": "rgba(6,95,70,0.12)"},     # emerald
]


def _inch_to_px(val: float, res: float) -> float:
    """Convert inch coord at original res to pixels at RENDER_DPI."""
    return val * (RENDER_DPI / res)


def _bbox_to_rect(bbox: list[dict], res_x: float, res_y: float) -> dict:
    """
    Convert 4-point polygon bbox (inches) to a pixel rect at RENDER_DPI.
    Returns {x, y, w, h, points} where points is the polygon for SVG.
    """
    xs = [_inch_to_px(p["x"], res_x) for p in bbox]
    ys = [_inch_to_px(p["y"], res_y) for p in bbox]
    x  = min(xs)
    y  = min(ys)
    w  = max(xs) - x
    h  = max(ys) - y
    return {
        "x": round(x, 2),
        "y": round(y, 2),
        "w": round(w, 2),
        "h": round(h, 2),
        # polygon points string for SVG <polygon points="...">
        "points": " ".join(f"{round(px,2)},{round(py,2)}" for px, py in zip(xs, ys)),
    }


def _normalise(text: str) -> str:
    """Lowercase, collapse whitespace, strip punctuation for fuzzy match."""
    return re.sub(r"[^\w\s]", "", text.lower()).strip()


def _words_from_ocr(ocr_json: dict) -> list[dict]:
    """
    Flatten OCR json into a list of word dicts:
      {text, page (0-indexed), bbox_rect, res_x, res_y}
    Handles both list-of-words and analyzeResult wrapper shapes.
    """
    words = []

    # Your schema: top-level list of word objects
    items = ocr_json if isinstance(ocr_json, list) else []

    # Wrapped schema: {"analyzeResult": {"readResults": [...]}}
    if not items:
        analyze = ocr_json.get("analyzeResult") or ocr_json
        pages   = analyze.get("readResults") or analyze.get("pages") or []
        for page in pages:
            page_num = page.get("page", page.get("pageNumber", 1))
            for line in page.get("lines") or []:
                for word in line.get("words") or [line]:
                    bbox = word.get("boundingBox") or word.get("polygon")
                    if not bbox:
                        continue
                    words.append({
                        "text":  word.get("text") or word.get("content") or "",
                        "page":  int(page_num) - 1,   # 0-indexed
                        "bbox":  bbox,
                        "res_x": word.get("resX", 72),
                        "res_y": word.get("resY", 72),
                    })
        return words

    # Your flat list schema
    for item in items:
        bbox = item.get("boundingBox")
        if not bbox:
            continue
        words.append({
            "text":  item.get("text", ""),
            "page":  int(item.get("pageNumber", 1)) - 1,   # 0-indexed
            "bbox":  bbox,
            "res_x": item.get("resX", 72),
            "res_y": item.get("resY", 72),
        })
    return words


def build_annotations(
    ocr_json: dict,
    extraction_results: dict[str, dict],
    page_count: int,
) -> dict:
    """
    Main entry point.

    Returns:
    {
      "render_dpi": 150,
      "pages": {
        0: [                          # 0-indexed page number
          {
            "entity":    "invoice_date",
            "match":     "15/03/2024",
            "side":      "value",      # "value" | "key"
            "color":     {"stroke": ..., "fill": ...},
            "rect":      {x, y, w, h, points},
            "word_text": "15/03/2024",
          },
          ...
        ],
        1: [...],
      }
    }
    """
    words       = _words_from_ocr(ocr_json)
    entity_list = sorted(extraction_results.keys())

    # Group words by page for fast lookup
    words_by_page: dict[int, list[dict]] = defaultdict(list)
    for w in words:
        words_by_page[w["page"]].append(w)

    pages_out: dict[int, list[dict]] = {i: [] for i in range(page_count)}

    for entity_idx, entity_name in enumerate(entity_list):
        color   = ENTITY_COLORS[entity_idx % len(ENTITY_COLORS)]
        result  = extraction_results.get(entity_name, {})

        sides = [
            ("value", result.get("value_matches", [])),
            ("key",   result.get("key_matches",   [])),
        ]

        for side, matches in sides:
            for match_text in matches:
                if not match_text:
                    continue
                norm_match = _normalise(match_text)

                # Search every page for words whose text appears in this match
                for page_idx, page_words in words_by_page.items():
                    for word in page_words:
                        norm_word = _normalise(word["text"])
                        if not norm_word:
                            continue
                        # Word text appears somewhere in the match string
                        if norm_word in norm_match or norm_match in norm_word:
                            rect = _bbox_to_rect(
                                word["bbox"],
                                word["res_x"],
                                word["res_y"],
                            )
                            pages_out[page_idx].append({
                                "entity":    entity_name,
                                "match":     match_text,
                                "side":      side,
                                "color":     color,
                                "rect":      rect,
                                "word_text": word["text"],
                            })

    return {
        "render_dpi": RENDER_DPI,
        "pages":      {str(k): v for k, v in pages_out.items()},
    }
