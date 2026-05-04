"""
app/api/routes.py

REST API surface — annotation-first flow:

  POST /sessions/preselect      Upload PDF+OCR, render pages, return pages+OCR words for tagging
  POST /sessions/start          Submit annotations + entities → kicks off LangGraph
  GET  /sessions/{id}/status    Poll for status + scores + gap analysis
  POST /sessions/{id}/resume    Submit human edits and resume paused graph
  GET  /sessions/{id}/template  Final template.json
  GET  /sessions/{id}/pages/{n} Serve rendered page PNG
  GET  /sessions/{id}/annotations  Match-bbox overlays for review page
  GET  /sessions/{id}/state     Debug full state dump
"""
import os
import json
import uuid
import aiofiles
from pathlib import Path

from fastapi import APIRouter, UploadFile, File, HTTPException, BackgroundTasks, Query
from fastapi.responses import JSONResponse, FileResponse
from langgraph.types import Command

from app.services.graph_builder import get_graph
from app.services.state import PatternState
from app.services.pdf_renderer import (
    render_pdf_pages, get_page_path, get_page_count, list_document_page_counts,
)
from app.services.annotation_builder import build_annotations, _words_from_ocr, _bbox_to_rect
from app.core.config import get_settings

import structlog

log    = structlog.get_logger()
router = APIRouter(prefix="/sessions", tags=["sessions"])

UPLOAD_DIR = Path(get_settings().upload_dir)
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)


def _calibration_ocr_path(session_id: str, doc_id: str) -> Path | None:
    """Resolve OCR JSON for a calibration upload (doc_id = cal_<10 hex>)."""
    if not doc_id.startswith("cal_"):
        return None
    tail = doc_id[4:]
    p = UPLOAD_DIR / session_id / "calibrations" / tail / "ocr.json"
    return p if p.is_file() else None


def _config(session_id: str) -> dict:
    return {"configurable": {"thread_id": session_id}}


async def _get_state(session_id: str) -> PatternState | None:
    graph = await get_graph()
    snap  = await graph.aget_state(_config(session_id))
    if snap is None or snap.values is None:
        return None
    return snap.values


async def _is_awaiting_validation(session_id: str) -> bool:
    """Check via snapshot whether the graph is paused at human_interrupt."""
    graph = await get_graph()
    snap  = await graph.aget_state(_config(session_id))
    if snap is None:
        return False
    next_nodes = list(snap.next) if snap.next else []
    return "human_interrupt" in next_nodes


# In-memory store for pre-pipeline session data (PDF path, OCR json, etc.)
# This is needed because LangGraph state only exists after /start is called.
_preselect_store: dict[str, dict] = {}


def _documents_from_state(state: PatternState) -> list[dict]:
    docs = state.get("documents")
    if docs:
        return list(docs)
    return [{
        "doc_id":   "doc_0",
        "pdf_path": state["pdf_path"],
        "ocr_json": state["ocr_json"],
    }]


def _ocr_json_for_doc(state: PatternState, doc_id: str | None) -> dict:
    did = doc_id or "doc_0"
    for d in _documents_from_state(state):
        if d.get("doc_id", "doc_0") == did:
            return d["ocr_json"]
    return state["ocr_json"]


def _extraction_results_for_doc(state: PatternState, doc_id: str | None) -> dict:
    """Restrict extraction_results to one document when building bbox overlays."""
    ext = state.get("extraction_results") or {}
    did = doc_id or "doc_0"
    out: dict = {}
    for entity_name, er in ext.items():
        if isinstance(er, dict) and "by_doc" in er and did in (er.get("by_doc") or {}):
            out[entity_name] = er["by_doc"][did]
        else:
            out[entity_name] = er
    return out


def _merge_annotations_by_doc(annotations_by_doc: dict) -> dict:
    """Merge per-doc annotations into one dict per entity (n03 / LLM context)."""
    merged: dict = {}
    for _doc_id, entity_map in (annotations_by_doc or {}).items():
        if not isinstance(entity_map, dict):
            continue
        for entity_name, ann in entity_map.items():
            if entity_name not in merged:
                merged[entity_name] = {"key": [], "value": []}
            merged[entity_name]["key"].extend((ann or {}).get("key") or [])
            merged[entity_name]["value"].extend((ann or {}).get("value") or [])
    return merged


# =============================================================================
# POST /sessions/preselect
# =============================================================================
@router.post("/preselect")
async def preselect_session(
    background_tasks: BackgroundTasks,
    pdf_files: list[UploadFile] = File(...),
    ocr_files: list[UploadFile] = File(...),
):
    """
    Step 1 — Upload one or more PDF + OCR JSON pairs in order.
    Returns session_id, per-document page counts, and word-level OCR for tagging.
    """
    if len(pdf_files) != len(ocr_files) or not pdf_files:
        raise HTTPException(400, "Provide the same number of PDF and OCR files (at least one pair)")

    session_id = str(uuid.uuid4())
    log.info("session.preselect", session_id=session_id, document_count=len(pdf_files))

    session_dir = UPLOAD_DIR / session_id
    session_dir.mkdir(parents=True, exist_ok=True)

    documents_meta: list[dict] = []

    for i, (pdf_file, ocr_file) in enumerate(zip(pdf_files, ocr_files)):
        doc_id  = f"doc_{i}"
        doc_dir = session_dir / doc_id
        doc_dir.mkdir(parents=True, exist_ok=True)
        pdf_path = doc_dir / "input.pdf"
        async with aiofiles.open(pdf_path, "wb") as f:
            await f.write(await pdf_file.read())

        ocr_raw  = await ocr_file.read()
        ocr_json = json.loads(ocr_raw)
        async with aiofiles.open(doc_dir / "ocr.json", "wb") as f:
            await f.write(ocr_raw)

        paths = render_pdf_pages(str(pdf_path), session_id, doc_id)

        words = _words_from_ocr(ocr_json)
        pages_words: dict[str, list[dict]] = {}
        for w in words:
            page_key = str(w["page"])
            if page_key not in pages_words:
                pages_words[page_key] = []
            rect = _bbox_to_rect(w["bbox"], w["res_x"], w["res_y"])
            pages_words[page_key].append({
                "id":    f"{w['page']}-{len(pages_words[page_key])}",
                "text":  w["text"],
                "rect":  rect,
            })

        documents_meta.append({
            "doc_id":      doc_id,
            "pdf_path":    str(pdf_path),
            "ocr_json":    ocr_json,
            "page_count":  len(paths),
            "pages_words": pages_words,
        })

    first = documents_meta[0]
    _preselect_store[session_id] = {
        "documents":   documents_meta,
        "pdf_path":    first["pdf_path"],
        "ocr_json":    first["ocr_json"],
        "page_count":  first["page_count"],
    }

    return {
        "session_id": session_id,
        "documents": [
            {
                "doc_id":      d["doc_id"],
                "page_count":  d["page_count"],
                "pages_words": d["pages_words"],
            }
            for d in documents_meta
        ],
        "page_count":  first["page_count"],
        "pages_words": first["pages_words"],
        "render_dpi":  150,
    }


# =============================================================================
# POST /sessions/start
# =============================================================================
@router.post("/start")
async def start_session(
    background_tasks: BackgroundTasks,
    body: dict,
):
    """
    Step 2 — Submit user annotations + selected entities, kick off LangGraph.

    Body:
    {
      "session_id": "uuid (from /preselect)",
      "selected_entities": ["invoice_date", ...],
      "document_type_id": "optional frontend doc-type id",
      "annotations_by_doc": {
        "doc_0": { "invoice_date": { "key": [...], "value": [...] } },
        "doc_1": {}
      },
      "annotations": { ... }   // optional legacy flat shape (same as single-doc doc_0 merge)
    }
    """
    session_id = body.get("session_id")
    if not session_id or session_id not in _preselect_store:
        raise HTTPException(400, "Invalid or expired session_id (run /preselect first)")

    pre = _preselect_store[session_id]
    selected_entities = body.get("selected_entities") or []
    annotations_by_doc = body.get("annotations_by_doc") or {}
    flat_ann = body.get("annotations") or {}

    if annotations_by_doc and flat_ann:
        raise HTTPException(400, "Use either annotations_by_doc or annotations, not both")

    if annotations_by_doc:
        user_annotations_by_doc = annotations_by_doc
        user_annotations = _merge_annotations_by_doc(annotations_by_doc)
    elif flat_ann:
        user_annotations = flat_ann
        user_annotations_by_doc = {"doc_0": flat_ann}
    else:
        user_annotations = {}
        user_annotations_by_doc = {}

    if not selected_entities:
        raise HTTPException(400, "selected_entities required")

    documents_meta = pre.get("documents") or [{
        "doc_id": "doc_0", "pdf_path": pre["pdf_path"], "ocr_json": pre["ocr_json"],
        "page_count": pre.get("page_count", 0),
    }]
    documents: list = []
    for d in documents_meta:
        documents.append({
            "doc_id":     d["doc_id"],
            "pdf_path":   d["pdf_path"],
            "ocr_json":   d["ocr_json"],
            "page_count": d.get("page_count", 0),
        })

    log.info("session.start",
             session_id=session_id,
             entities=selected_entities,
             doc_count=len(documents),
             annotation_count=sum(len(v.get("key", [])) + len(v.get("value", []))
                                  for v in user_annotations.values()))

    doc_type = body.get("document_type_id") or ""

    initial_state = PatternState(
        session_id=session_id,
        pdf_path=pre["pdf_path"],
        ocr_json=pre["ocr_json"],
        ocr_text_sample="",
        documents=documents,
        document_type_id=doc_type,
        selected_entities=selected_entities,
        user_annotations=user_annotations,
        user_annotations_by_doc=user_annotations_by_doc,
        existing_entities={},
        new_entities=[],
        existing_template_contexts={},
        all_patterns={},
        extraction_results={},
        validation_scores={},
        retry_count=0,
        max_retries=get_settings().max_retries,
        human_edits={},
        template_json={},
        status="running",
        error=None,
        rule_actions={},
        template_run_result={},
        entity_approvals={},
    )

    background_tasks.add_task(_run_graph, session_id, initial_state)
    return {"session_id": session_id, "status": "running"}


async def _run_graph(session_id: str, initial_state: PatternState):
    try:
        graph  = await get_graph()
        config = _config(session_id)
        async for event in graph.astream(initial_state, config=config):
            node = list(event.keys())[0] if event else "?"
            log.debug("graph.event", session_id=session_id, node=node)
    except Exception as e:
        log.error("graph.error", session_id=session_id, error=str(e))


# =============================================================================
# GET /sessions/{id}/status
# =============================================================================
@router.get("/{session_id}/status")
async def get_status(session_id: str):
    """
    Returns current status + validation scores + gap analysis.
    """
    graph = await get_graph()
    snap  = await graph.aget_state(_config(session_id))
    if snap is None or snap.values is None:
        raise HTTPException(404, "Session not found")
    state = snap.values

    # Compute gap analysis from all_patterns
    gap = _compute_gap_analysis(state)

    # ── Override status based on graph pause state ─────────────────────
    raw_status = state.get("status", "running")
    next_nodes = list(snap.next) if snap.next else []
    if "human_interrupt" in next_nodes:
        raw_status = "awaiting_validation"
    elif not next_nodes and state.get("template_json"):
        raw_status = "done"

    return {
        "session_id":        session_id,
        "status":            raw_status,
        "retry_count":       state.get("retry_count", 0),
        "validation_scores": state.get("validation_scores", {}),
        "new_entities":      state.get("new_entities", []),
        "gap_analysis":      gap,
        "error":             state.get("error"),
    }


def _compute_gap_analysis(state: PatternState) -> dict:
    """
    Returns per-entity breakdown of how patterns were sourced:
      {
        "entity_name": {
          "source":         "kb" | "generated" | "hybrid",
          "kb_pattern_count":        N,
          "generated_pattern_count": N,
          "kb_rule_count":           N,
          "generated_rule_count":    N,
          "kb_similar_to":           "invoice_date",  (if vector match was used)
          "annotation_used":         true,            (if user-annotated)
        }
      }
    """
    out = {}
    all_patterns = state.get("all_patterns", {})
    user_anns    = state.get("user_annotations", {})
    new_entities = state.get("new_entities", [])
    existing     = state.get("existing_entities", {})

    for entity_name, sg in all_patterns.items():
        kb_p = sum(1 for p in sg.get("patterns", []) if p.get("source") not in ("generated", "user_annotation"))
        gen_p = sum(1 for p in sg.get("patterns", []) if p.get("source") == "generated")
        ann_p = sum(1 for p in sg.get("patterns", []) if p.get("source") == "user_annotation")

        kb_r = sum(1 for rb in sg.get("rules", [])
                   if (rb.get("rule") or {}).get("source") not in ("generated", "user_annotation"))
        gen_r = sum(1 for rb in sg.get("rules", [])
                    if (rb.get("rule") or {}).get("source") == "generated")

        # Determine source
        is_new = entity_name in new_entities
        if is_new and kb_p == 0:
            source = "generated"
        elif kb_p > 0 and gen_p == 0:
            source = "kb"
        else:
            source = "hybrid"

        # Find similar entity that was used as template (if vector match)
        similar_to = None
        sim_key = f"__similar__{entity_name}"
        if sim_key in existing:
            similar_to = (existing[sim_key].get("entity") or {}).get("name")

        ann_by_doc = state.get("user_annotations_by_doc") or {}
        annotation_used = False
        if ann_by_doc:
            for _doc_id, emap in ann_by_doc.items():
                ann = (emap or {}).get(entity_name)
                if ann and ((ann.get("key") or []) or (ann.get("value") or [])):
                    annotation_used = True
                    break
        else:
            annotation_used = entity_name in user_anns and bool(user_anns[entity_name])

        out[entity_name] = {
            "source":                  source,
            "kb_pattern_count":        kb_p,
            "generated_pattern_count": gen_p,
            "annotation_pattern_count":ann_p,
            "kb_rule_count":           kb_r,
            "generated_rule_count":    gen_r,
            "kb_similar_to":           similar_to,
            "annotation_used":         annotation_used,
            "is_new_entity":           is_new,
        }
    return out


# =============================================================================
# POST /sessions/{id}/resume
# =============================================================================
@router.post("/{session_id}/resume")
async def resume_session(session_id: str, body: dict, background_tasks: BackgroundTasks):
    state = await _get_state(session_id)
    if state is None:
        raise HTTPException(404, "Session not found")
    if not await _is_awaiting_validation(session_id):
        raise HTTPException(400, "Session is not awaiting validation")

    human_edits = body.get("human_edits", {})
    background_tasks.add_task(_resume_graph, session_id, human_edits)
    return {"session_id": session_id, "status": "running"}


async def _resume_graph(session_id: str, human_edits: dict):
    try:
        graph  = await get_graph()
        config = _config(session_id)
        await graph.aupdate_state(config, {"human_edits": human_edits, "status": "running"})
        async for event in graph.astream(Command(resume=None), config=config):
            pass
    except Exception as e:
        log.error("graph.resume_error", session_id=session_id, error=str(e))


# =============================================================================
# GET /sessions/{id}/template
# =============================================================================
@router.get("/{session_id}/template")
async def get_template(session_id: str):
    state = await _get_state(session_id)
    if state is None:
        raise HTTPException(404, "Session not found")
    if state.get("status") != "done":
        raise HTTPException(400, f"Template not ready (status={state.get('status')})")
    return JSONResponse(content=state.get("template_json", {}))


# =============================================================================
# GET /sessions/{id}/documents  — doc ids + page counts (multi-PDF)
# =============================================================================
@router.get("/{session_id}/documents")
async def list_documents(session_id: str):
    rows = list_document_page_counts(session_id)
    rows = [(d, n) for d, n in rows if not str(d).startswith("cal_")]
    return {
        "session_id": session_id,
        "documents": [{"doc_id": d, "page_count": n} for d, n in rows],
    }


# =============================================================================
# GET /sessions/{id}/pages/{doc_id}/{n}  — serve rendered PNG
# =============================================================================
@router.get("/{session_id}/pages/{doc_id}/{page_index}")
async def get_page_image(session_id: str, doc_id: str, page_index: int):
    path = get_page_path(session_id, page_index, doc_id)
    if path is None:
        raise HTTPException(404, f"Page {page_index} not found for {doc_id}")
    return FileResponse(str(path), media_type="image/png")


# =============================================================================
# GET /sessions/{id}/pages/count
# =============================================================================
@router.get("/{session_id}/pages/count")
async def page_count(session_id: str, doc_id: str | None = None):
    return {
        "session_id": session_id,
        "doc_id": doc_id,
        "page_count": get_page_count(session_id, doc_id),
    }


# =============================================================================
# GET /sessions/{id}/annotations  — match overlays for review page
# =============================================================================
@router.get("/{session_id}/annotations")
async def get_annotations(session_id: str, doc_id: str | None = Query(None)):
    state = await _get_state(session_id)
    if state is None:
        raise HTTPException(404, "Session not found")

    base_ext = state.get("extraction_results")
    if not base_ext:
        raise HTTPException(400, "No extraction yet")

    did = doc_id or "doc_0"
    ocr_json   = _ocr_json_for_doc(state, did)
    extraction = _extraction_results_for_doc(state, did)

    pc = get_page_count(session_id, did)
    if pc == 0:
        raise HTTPException(400, "Pages not rendered")

    annotations = build_annotations(
        ocr_json=ocr_json,
        extraction_results=extraction,
        page_count=pc,
    )
    return JSONResponse(content=annotations)


# =============================================================================
# GET /sessions/{id}/state  (debug)
# =============================================================================
@router.get("/{session_id}/state")
async def get_full_state(session_id: str):
    state = await _get_state(session_id)
    if state is None:
        raise HTTPException(404, "Session not found")
    safe = {k: v for k, v in state.items() if k not in ("ocr_json", "all_patterns")}
    return safe


# =============================================================================
#  VALIDATION WORKFLOW ENDPOINTS
# =============================================================================

# =============================================================================
# POST /sessions/{id}/rule-action
# =============================================================================
@router.post("/{session_id}/rule-action")
async def set_rule_action(session_id: str, body: dict):
    """
    Apply a user decision to a single rule.

    Body:
    {
      "entity":  "consumer_first_name",
      "rule_id": "consumer_first_name_all",
      "action":  "approve" | "reject" | "override",
      "regex":   "..."         // required only when action=override
    }
    """
    state = await _get_state(session_id)
    if state is None:
        raise HTTPException(404, "Session not found")
    if not await _is_awaiting_validation(session_id):
        raise HTTPException(400, "Session not awaiting validation")

    entity  = body.get("entity")
    rule_id = body.get("rule_id")
    action  = body.get("action")
    regex   = body.get("regex")

    if not entity or not rule_id or action not in ("approve", "reject", "override"):
        raise HTTPException(400, "entity, rule_id, action are required (action: approve|reject|override)")
    if action == "override" and not regex:
        raise HTTPException(400, "regex is required when action=override")

    # Update state.rule_actions in place
    rule_actions = dict(state.get("rule_actions") or {})
    entity_actions = dict(rule_actions.get(entity) or {})
    entity_actions[rule_id] = {"action": action, "regex": regex} if regex else {"action": action}
    rule_actions[entity] = entity_actions

    graph = await get_graph()
    await graph.aupdate_state(_config(session_id), {"rule_actions": rule_actions})

    log.info("session.rule_action", session_id=session_id,
             entity=entity, rule_id=rule_id, action=action)
    return {"ok": True, "rule_actions": rule_actions}


# =============================================================================
# POST /sessions/{id}/run-full-template
# =============================================================================
@router.post("/{session_id}/run-full-template")
async def run_full_template(session_id: str):
    """
    Re-applies the assembled template (after rule_actions are applied) to the
    PDF and returns extracted entities. Used by Validate Template.

    This does NOT advance the graph — it just runs pattern_application logic
    in isolation against current state and stores the result.
    """
    state = await _get_state(session_id)
    if state is None:
        raise HTTPException(404, "Session not found")

    from app.services.nodes.n04_pattern_application import (
        _extract_entity,
        _merge_extraction_across_docs,
        _match_text_and_spatial_index,
    )

    all_patterns = state.get("all_patterns", {})
    rule_actions = state.get("rule_actions", {})
    user_anns    = state.get("user_annotations", {})
    user_by_doc  = state.get("user_annotations_by_doc") or {}
    docs         = _documents_from_state(state)

    template_run_result: dict = {}
    for entity_name, sg in all_patterns.items():
        from app.services.nodes.n08_template_builder import _apply_rule_actions_for_template
        filtered_sg = _apply_rule_actions_for_template(sg, rule_actions.get(entity_name, {}))

        if not filtered_sg.get("rules"):
            template_run_result[entity_name] = {
                "extracted_values": [],
                "status": "no_rules",
                "message": "All rules were rejected for this entity",
            }
            continue

        by_doc: dict = {}
        for doc in docs:
            doc_id = doc.get("doc_id", "doc_0")
            ocr    = doc["ocr_json"]
            full_text, spatial_index = _match_text_and_spatial_index(ocr, max_chars=50_000)
            ann = (user_by_doc.get(doc_id) or {}).get(entity_name)
            if ann is None:
                ann = user_anns.get(entity_name)
            by_doc[doc_id] = _extract_entity(
                entity_name=entity_name,
                sg=filtered_sg,
                text=full_text,
                human_edit=None,
                user_annotation=ann,
                spatial_index=spatial_index,
            )

        merged = _merge_extraction_across_docs(by_doc)
        vals = merged.get("value_matches") or []
        template_run_result[entity_name] = {
            "extracted_values": vals,
            "key_matches":      merged.get("key_matches") or [],
            "by_doc": {
                k: {
                    "extracted_values": v.get("value_matches") or [],
                    "key_matches":      v.get("key_matches") or [],
                }
                for k, v in by_doc.items()
            },
            "status": "extracted" if vals else "no_match",
        }

    graph = await get_graph()
    await graph.aupdate_state(_config(session_id), {
        "template_run_result": template_run_result,
    })

    log.info("session.run_full_template", session_id=session_id,
             entities=len(template_run_result))
    return {"ok": True, "template_run_result": template_run_result}


# =============================================================================
# POST /sessions/{id}/calibration-doc  — upload extra PDF + OCR for template QA
# =============================================================================
@router.post("/{session_id}/calibration-doc")
async def upload_calibration_doc(
    session_id: str,
    pdf: UploadFile = File(...),
    ocr: UploadFile = File(...),
):
    """
    Stores a non-session PDF + OCR under calibrations/<id>/ and renders pages to
    pages/cal_<id>/ so GET /pages/{doc_id}/{n} works. doc_id is hidden from /documents.
    """
    state = await _get_state(session_id)
    if state is None:
        raise HTTPException(404, "Session not found")

    cal_id = uuid.uuid4().hex[:10]
    doc_id = f"cal_{cal_id}"
    cal_root = UPLOAD_DIR / session_id / "calibrations" / cal_id
    cal_root.mkdir(parents=True, exist_ok=True)
    pdf_path = cal_root / "input.pdf"
    ocr_path = cal_root / "ocr.json"

    pdf_bytes = await pdf.read()
    if not pdf_bytes:
        raise HTTPException(400, "PDF file is empty")
    pdf_path.write_bytes(pdf_bytes)

    ocr_bytes = await ocr.read()
    if not ocr_bytes:
        raise HTTPException(400, "OCR file is empty")
    try:
        json.loads(ocr_bytes.decode("utf-8"))
    except (json.JSONDecodeError, UnicodeDecodeError) as e:
        raise HTTPException(400, f"OCR must be valid UTF-8 JSON: {e}") from e
    ocr_path.write_bytes(ocr_bytes)

    render_pdf_pages(str(pdf_path), session_id, doc_id)
    pc = get_page_count(session_id, doc_id)
    log.info("session.calibration_doc", session_id=session_id, doc_id=doc_id, pages=pc)
    return {"doc_id": doc_id, "page_count": pc}


# =============================================================================
# POST /sessions/{id}/preview-template-extract
# =============================================================================
@router.post("/{session_id}/preview-template-extract")
async def preview_template_extract(session_id: str, body: dict):
    """
    Apply client-supplied template.json to a calibration doc's OCR and return
    bbox annotations (same shape as GET /annotations) for live PDF overlay QA.
    """
    state = await _get_state(session_id)
    if state is None:
        raise HTTPException(404, "Session not found")

    doc_id = body.get("doc_id")
    template_json = body.get("template_json")
    if not doc_id or not isinstance(template_json, dict):
        raise HTTPException(400, "doc_id and template_json (object) are required")

    ocr_path = _calibration_ocr_path(session_id, doc_id)
    if ocr_path is None:
        raise HTTPException(404, "Calibration doc not found for doc_id")

    ocr_data = json.loads(ocr_path.read_text(encoding="utf-8"))
    from app.services.template_preview_extract import run_template_json_on_ocr

    out = run_template_json_on_ocr(template_json, ocr_data)
    pc_rendered = get_page_count(session_id, doc_id)
    analyze = ocr_data.get("analyzeResult") or ocr_data
    pages = analyze.get("readResults") or analyze.get("pages") or []
    pc_ocr = max(len(pages), 1)
    page_count = max(pc_rendered, pc_ocr, 1)

    log.info("session.preview_template_extract", session_id=session_id, doc_id=doc_id)
    return JSONResponse({
        "doc_id":             doc_id,
        "page_count":         page_count,
        "extraction_results": out["extraction_results"],
        "annotations":        out["annotations"],
    })


# =============================================================================
# POST /sessions/{id}/template-json  — persist edited template on checkpoint
# =============================================================================
@router.post("/{session_id}/template-json")
async def save_template_json(session_id: str, body: dict):
    """Replace template_json in graph state (e.g. after manual JSON edits)."""
    state = await _get_state(session_id)
    if state is None:
        raise HTTPException(404, "Session not found")
    tj = body.get("template_json")
    if not isinstance(tj, dict):
        raise HTTPException(400, "template_json object required")
    graph = await get_graph()
    await graph.aupdate_state(_config(session_id), {"template_json": tj})
    log.info("session.template_json_saved", session_id=session_id)
    return {"ok": True}


# =============================================================================
# POST /sessions/{id}/entity-approval
# =============================================================================
@router.post("/{session_id}/entity-approval")
async def set_entity_approval(session_id: str, body: dict):
    """
    Approve or reject an entity in Validate Template.

    Body:
    {
      "entity":  "consumer_first_name",
      "decision": "approved" | "rejected"
    }
    """
    state = await _get_state(session_id)
    if state is None:
        raise HTTPException(404, "Session not found")

    entity   = body.get("entity")
    decision = body.get("decision")
    if not entity or decision not in ("approved", "rejected", "pending"):
        raise HTTPException(400, "entity and decision (approved|rejected|pending) required")

    approvals = dict(state.get("entity_approvals") or {})
    approvals[entity] = decision

    graph = await get_graph()
    await graph.aupdate_state(_config(session_id), {"entity_approvals": approvals})

    log.info("session.entity_approval", session_id=session_id,
             entity=entity, decision=decision)
    return {"ok": True, "entity_approvals": approvals}


# =============================================================================
# POST /sessions/{id}/finalize
# =============================================================================
@router.post("/{session_id}/finalize")
async def finalize_session(session_id: str, background_tasks: BackgroundTasks):
    """
    Resume the paused graph past human_interrupt. This triggers:
      → write_to_graph (persists approved entities)
      → template_builder (assembles template.json)

    Then status becomes "done" and frontend can fetch /template.
    """
    state = await _get_state(session_id)
    if state is None:
        raise HTTPException(404, "Session not found")
    if not await _is_awaiting_validation(session_id):
        raise HTTPException(400, "Session not awaiting validation")

    background_tasks.add_task(_resume_to_finalize, session_id)
    return {"ok": True, "status": "finalizing"}


async def _resume_to_finalize(session_id: str):
    try:
        graph  = await get_graph()
        config = _config(session_id)
        await graph.aupdate_state(config, {"status": "running"})
        async for event in graph.astream(Command(resume=None), config=config):
            node = list(event.keys())[0] if event else "?"
            log.debug("graph.finalize_event", session_id=session_id, node=node)
    except Exception as e:
        log.error("graph.finalize_error", session_id=session_id, error=str(e))


# =============================================================================
# GET /sessions/{id}/validation-detail
# =============================================================================
@router.get("/{session_id}/validation-detail")
async def get_validation_detail(session_id: str):
    """
    Returns everything the Validate Rules / Validate Template UI needs in one call:
      - per-entity gap analysis
      - patterns grouped by source (kb/generated/annotation)
      - rules with approval status from state.rule_actions
      - template-run results from state.template_run_result
      - entity approvals from state.entity_approvals
    """
    state = await _get_state(session_id)
    if state is None:
        raise HTTPException(404, "Session not found")

    all_patterns      = state.get("all_patterns", {})
    rule_actions      = state.get("rule_actions", {})
    entity_approvals  = state.get("entity_approvals", {})
    template_run      = state.get("template_run_result", {})
    gap               = _compute_gap_analysis(state)
    llm_screening_all = state.get("llm_rule_screening") or {}

    out: dict = {}
    for entity_name, sg in all_patterns.items():
        kb_p, gen_p, ann_p = [], [], []
        for p in sg.get("patterns", []):
            row = {
                "id":      p.get("_id", ""),
                "name":    p.get("name", ""),
                "type":    p.get("type", ""),
                "regex":   p.get("regexPattern"),
                "string":  p.get("stringPattern"),
                "source":  p.get("source", "kb"),
            }
            if   p.get("source") == "user_annotation": ann_p.append(row)
            elif p.get("source") == "generated":      gen_p.append(row)
            else:                                     kb_p.append(row)

        # Build a lookup of all entity-level patterns by _id for fallback resolution
        entity_patterns_by_id = {
            p.get("_id"): p for p in sg.get("patterns", []) if p.get("_id")
        }

        rules_out = []
        for rb in sg.get("rules", []):
            try:
                r   = rb.get("rule", {})
                rid = r.get("_id", "")
                if not rid:
                    continue
                decision = (rule_actions.get(entity_name) or {}).get(rid) or {"action": "approve"}

                # Pull rule score from extraction_results
                extraction = state.get("extraction_results", {})
                rule_score = (extraction.get(entity_name) or {}).get("rule_scores", {}).get(rid) or {}
                best_rule  = (extraction.get(entity_name) or {}).get("best_rule_id")

                # valuePatterns on rb may be empty for KB rules that store pattern IDs
                # in valueJson rather than embedding pattern objects directly.
                # Fall back to resolving from entity-level patterns via valueJson/keyJson.
                rb_val_patterns = list(rb.get("valuePatterns") or [])
                if not rb_val_patterns:
                    try:
                        import json as _j
                        vj = r.get("valueJson", {})
                        if isinstance(vj, str):
                            vj = _j.loads(vj)
                        for pid in (vj.get("valuePattern") or []):
                            p = entity_patterns_by_id.get(pid)
                            if p:
                                rb_val_patterns.append(p)
                    except Exception:
                        pass

                rb_key_patterns = list(rb.get("keyPatterns") or [])
                if not rb_key_patterns:
                    try:
                        import json as _j
                        kj = r.get("keyJson", {})
                        if isinstance(kj, str):
                            kj = _j.loads(kj)
                        for pid in (kj.get("keyPattern") or []):
                            p = entity_patterns_by_id.get(pid)
                            if p:
                                rb_key_patterns.append(p)
                    except Exception:
                        pass

                val_patterns = [
                    {"id": p.get("_id", ""), "name": p.get("name", ""),
                     "type": p.get("type", ""), "regex": p.get("regexPattern"),
                     "string": p.get("stringPattern"), "source": p.get("source", "kb")}
                    for p in rb_val_patterns
                ]
                key_patterns = [
                    {"id": p.get("_id", ""), "name": p.get("name", ""),
                     "type": p.get("type", ""), "regex": p.get("regexPattern"),
                     "string": p.get("stringPattern"), "source": p.get("source", "kb")}
                    for p in rb_key_patterns
                ]

                # If still no val_patterns, surface valueJson as a data-field hint
                if not val_patterns:
                    try:
                        import json as _j
                        vj = r.get("valueJson", {})
                        if isinstance(vj, str):
                            vj = _j.loads(vj)
                        if isinstance(vj, dict):
                            val_type   = vj.get("valueType", "")
                            data_field = vj.get("valueDataField", [])
                            if data_field or val_type:
                                val_patterns = [{
                                    "id":     "__data_field__",
                                    "name":   f"Data field: {', '.join(data_field) or val_type}",
                                    "type":   "data_field",
                                    "regex":  None,
                                    "string": f"valueType={val_type} dataField={data_field}",
                                    "source": "kb",
                                }]
                    except Exception:
                        pass

                screen_row = (llm_screening_all.get(entity_name) or {}).get(rid)
                llm_verdict = (screen_row or {}).get("verdict") if screen_row else None
                llm_reason = (screen_row or {}).get("reason") if screen_row else None
                llm_screened = bool(screen_row)
                needs_human = True
                if llm_screened:
                    needs_human = llm_verdict != "correct"

                rules_out.append({
                    "id":               rid,
                    "name":             r.get("name", ""),
                    "ruleType":         r.get("ruleType", ""),
                    "source":           r.get("source", "kb"),
                    "valuePatterns":    val_patterns,
                    "keyPatterns":      key_patterns,
                    "valuePatternCount":len(val_patterns),
                    "keyPatternCount":  len(key_patterns),
                    "action":           decision.get("action", "approve"),
                    "overrideRegex":    decision.get("regex"),
                    "hitCount":      rule_score.get("hit_count", 0),
                    "keyHitCount":   rule_score.get("key_hit_count", 0),
                    "score":         rule_score.get("score", 0.0),
                    "proximity":     rule_score.get("proximity", 0.0),
                    "specificity":   rule_score.get("specificity", 0.0),
                    "isBest":        rid == best_rule,
                    "llmVerdict":    llm_verdict,
                    "llmReason":     llm_reason,
                    "llmScreened":   llm_screened,
                    "needsHumanReview": needs_human,
                })
            except Exception as e:
                log.warning("validation_detail.rule_error",
                            entity=entity_name, error=str(e))

        out[entity_name] = {
            **(gap.get(entity_name) or {}),
            "kb_patterns":         kb_p[:30],
            "generated_patterns":  gen_p,
            "annotation_patterns": ann_p,
            "rules":               rules_out,
            "template_run":        template_run.get(entity_name, {}),
            "approval":            entity_approvals.get(entity_name, "pending"),
        }

    return {
        "entities":              out,
        "selected_entities":     state.get("selected_entities", []),
        "llm_screening_status":  state.get("llm_screening_status"),
    }


# =============================================================================
# POST /sessions/{id}/preview-rule
# =============================================================================
@router.post("/{session_id}/preview-rule")
async def preview_rule(session_id: str, body: dict):
    """
    Run extraction for a single rule and return matches with bbox overlays.

    Body:
    {
      "entity":         "consumer_first_name",
      "rule_id":        "consumer_first_name_all",
      "override_regex": "..."         // optional
    }

    Response:
    {
      "rule_id":       "...",
      "rule_type":     "value_only",
      "patterns_used": [{name, regex, source, hit_count}],
      "value_matches": [...],
      "key_matches":   [...],
      "annotations": {
        "0": [{rect, match, side, word_text}, ...],
        "1": [...]
      }
    }
    """
    state = await _get_state(session_id)
    if state is None:
        raise HTTPException(404, "Session not found")

    entity   = body.get("entity")
    rule_id  = body.get("rule_id")
    override = body.get("override_regex")
    doc_id   = body.get("doc_id")

    if not entity or not rule_id:
        raise HTTPException(400, "entity and rule_id required")

    sg = state.get("all_patterns", {}).get(entity)
    if not sg:
        raise HTTPException(404, f"No patterns for entity {entity}")

    from app.services.nodes.n04_pattern_application import (
        extract_for_single_rule,
        _match_text_and_spatial_index,
    )

    ocr_json = _ocr_json_for_doc(state, doc_id)
    full_text, spatial_index = _match_text_and_spatial_index(ocr_json, max_chars=50_000)
    result = extract_for_single_rule(
        sg, rule_id, full_text, override,
        spatial_index=spatial_index,
        ocr_json=None,
    )

    # Result now contains value_annotations and key_annotations directly
    # (built inside extract_for_single_rule using char offsets)
    return {**result}
