"""
app/services/nodes/n01_ingest.py

Node 1 — Ingest
---------------
Reads the uploaded PDF path + Azure OCR json already parsed by the API layer.
Extracts a plain-text sample from the OCR for use as LLM context downstream.
Sets up the initial state fields consumed by every subsequent node.
"""
import fitz                          # PyMuPDF
import structlog
from app.services.state import PatternState

log = structlog.get_logger()


def _extract_ocr_text(ocr_json: dict, max_chars: int = 2000) -> str:
    """
    Pull plain text from Azure OCR (line ``text`` / ``content``, joined with newlines).

    Intended for LLM context (readable layout).  For regex offsets aligned to
    word bounding boxes, use ``n04_pattern_application._match_text_and_spatial_index``.
    """
    text_parts = []

    # Azure Read API v3.x / v4.x shape
    analyze = ocr_json.get("analyzeResult") or ocr_json
    pages = analyze.get("readResults") or analyze.get("pages") or []

    for page in pages:
        lines = page.get("lines") or []
        for line in lines:
            # v3.x: line["text"], v4.x: line["content"]
            text_parts.append(line.get("text") or line.get("content") or "")

    raw = "\n".join(text_parts)
    return raw[:max_chars]


async def ingest_node(state: PatternState) -> dict:
    """
    Input:  documents[] or legacy pdf_path + ocr_json
    Output: ocr_text_sample (concatenated across docs), documents with page_count, status=running
    """
    log.info("node.ingest.start", session_id=state["session_id"])

    raw_docs = state.get("documents")
    if not raw_docs:
        raw_docs = [{
            "doc_id":     "doc_0",
            "pdf_path":   state["pdf_path"],
            "ocr_json":   state["ocr_json"],
        }]

    sample_chunks: list[str] = []
    out_docs: list[dict] = []

    for doc in raw_docs:
        path = doc["pdf_path"]
        oj   = doc["ocr_json"]
        did  = doc.get("doc_id", "doc_0")
        try:
            fdoc = fitz.open(path)
            page_count = fdoc.page_count
            fdoc.close()
            log.info("node.ingest.pdf_ok", doc_id=did, pages=page_count)
        except Exception as e:
            log.error("node.ingest.pdf_error", doc_id=did, error=str(e))
            return {"status": "failed", "error": f"Cannot open PDF ({did}): {e}"}

        sample_chunks.append(_extract_ocr_text(oj, max_chars=2500))
        out_docs.append({
            **doc,
            "doc_id":     did,
            "pdf_path":   path,
            "ocr_json":   oj,
            "page_count": page_count,
        })

    ocr_text_sample = "\n\n--- DOCUMENT ---\n\n".join(sample_chunks)[:8000]
    first = out_docs[0]

    return {
        "documents":                  out_docs,
        "ocr_text_sample":            ocr_text_sample,
        "pdf_path":                   first["pdf_path"],
        "ocr_json":                   first["ocr_json"],
        "status":                     "running",
        "retry_count":                0,
        "existing_entities":          {},
        "new_entities":               [],
        "existing_template_contexts": {},
        "all_patterns":               {},
        "extraction_results":         {},
        "validation_scores":          {},
        "human_edits":                {},
        "template_json":              {},
        "error":                      None,
        "rule_actions":               {},
        "template_run_result":        {},
        "entity_approvals":           {},
    }
