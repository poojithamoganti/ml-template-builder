"""
app/services/state.py

The PatternState TypedDict flows through every LangGraph node.
Every node receives the full state and returns a partial update dict.
LangGraph merges updates automatically.
"""
from typing import TypedDict, Literal, Any, NotRequired


class EntitySubgraph(TypedDict):
    """Full Neo4j subgraph for one entity — retrieved or newly generated."""
    entity: dict           # Entity node props
    linked: list[dict]     # [{entity: {...}, slot: "linkedEntity1"|"linkedEntity2"}]
    patterns: list[dict]   # [Pattern node props]
    rules: list[dict]      # [{rule: {...}, valuePatterns: [...], keyPatterns: [...], keyEntities: [...]}]


class DocumentEntry(TypedDict, total=False):
    """One uploaded PDF + OCR pair in a multi-document session."""
    doc_id: str
    pdf_path: str
    ocr_json: dict
    page_count: int                     # filled during ingest
    label: str                          # optional UI label


class PatternState(TypedDict):
    # ── Inputs (set once at graph entry) ──────────────────────────────────────
    session_id: str
    pdf_path: str                       # primary doc (legacy + alias for documents[0])
    ocr_json: dict                      # primary doc OCR (legacy + alias for documents[0])
    ocr_text_sample: str                # concatenated sample from all docs for LLM context

    # Multi-document sessions: when set, pattern application runs extraction per doc
    # and merges scores. pdf_path / ocr_json mirror documents[0] for backward compatibility.
    documents: NotRequired[list[DocumentEntry]]

    # Document type chosen in the UI (frontend config id), optional metadata for template naming.
    document_type_id: NotRequired[str]

    # ── Entity selection (filled by entity_selector node / human) ─────────────
    selected_entities: list[str]        # names chosen by user

    # ── User annotations from frontend bbox tagging ──────────────────────────
    # Shape: {entity_name: {"key": [...], "value": [...]}} — merged across all docs for LLM/n03.
    # Used by create_patterns_node as ground-truth examples for LLM context,
    # and by pattern_application_node to seed initial value/key patterns.
    user_annotations: dict[str, dict]

    # Per-document optional tagging: {doc_id: {entity_name: {key, value}}}
    user_annotations_by_doc: NotRequired[dict[str, dict[str, dict]]]

    # ── Graph retrieval results ────────────────────────────────────────────────
    existing_entities: dict[str, EntitySubgraph]   # name → subgraph (found in Neo4j)
    new_entities: list[str]                        # names NOT found in Neo4j

    # Existing Template → TemplateEntitySetting → NerRule subgraphs per entity.
    # Used by template_builder_node to replicate the exact schema shape.
    # Keys match entity names (or "__similar__<name>" for vector-matched entities).
    existing_template_contexts: dict[str, list]

    # ── Pattern state ──────────────────────────────────────────────────────────
    # Merged dict of both existing + newly generated subgraphs
    all_patterns: dict[str, EntitySubgraph]

    # Raw extraction results from applying patterns to PDF
    extraction_results: dict[str, Any]  # entity_name → {value, key, matches, ...}

    # Validation scores per entity (0.0 – 1.0)
    validation_scores: dict[str, float]

    # ── Loop control ──────────────────────────────────────────────────────────
    retry_count: int
    max_retries: int

    # Human edits injected at human_interrupt node
    # Keys match entity names, values are partial pattern overrides
    human_edits: dict[str, Any]

    # ── Output ────────────────────────────────────────────────────────────────
    template_json: dict
    status: Literal["running", "awaiting_validation", "done", "failed"]
    error: str | None

    # ── Validate Rules step ──────────────────────────────────────────────────
    # Per-rule user action: approve | reject | override
    # Shape: {entity_name: {rule_id: {"action": "approve|reject|override", "regex": "..."}}}
    rule_actions: dict[str, dict[str, dict]]

    # ── Validate Template step ───────────────────────────────────────────────
    # Result of running the full assembled template against the PDF.
    # Shape: {entity_name: {"extracted_values": [...], "ran_at": "iso8601"}}
    template_run_result: dict

    # Per-entity approval after full-template run.
    # Shape: {entity_name: "approved" | "rejected" | "pending"}
    entity_approvals: dict[str, str]

    # LLM pre-screen of top-scoring rules before human validation (see n09_rule_llm_screen).
    # Shape: {entity_name: {rule_id: {"verdict": "correct"|"incorrect"|"uncertain", "reason": str}}}
    llm_rule_screening: NotRequired[dict[str, dict[str, dict[str, str]]]]
    llm_screening_status: NotRequired[Literal["complete", "skipped", "error", "partial"]]
