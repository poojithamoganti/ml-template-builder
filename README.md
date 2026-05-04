# ML Pattern Generator — LangGraph + Ollama + Neo4j

End-to-end document entity extraction with annotation-based learning.
Runs natively on Windows with Conda. No Docker required.

---

## What it does

1. **Upload** — Select document type (pre-configured entity lists), upload PDF + OCR JSON pairs
2. **Tag** — Visually tag key/value tokens on the rendered PDF using bbox overlays
3. **Processing** — LangGraph pipeline runs:
   - Queries Neo4j for existing entity patterns (exact `_id` match)
   - Vector similarity search for new entities (nomic-embed-text, cosine, threshold 0.82)
   - LLM generates patterns for new entities using user annotations as ground truth
   - Applies patterns with proximity scoring (key+value co-occurrence on same page)
   - Shows gap analysis: KB / Generated / Hybrid / Annotation sources
4. **Validate** — Two-step validation:
   - *Validate Rules* (optional): inspect top 3 rules per entity, preview on PDF, approve/reject/override
   - *Validate Template* (required): run full extraction, approve entities, download template.json
5. **Template** — Final `template.json` matching your Neo4j Cypher schema, editable before download

---

## Setup

See **SETUP.md** for full step-by-step manual install with Conda.

Quick prereqs:
- Conda (Miniconda)
- Node.js 20 LTS
- Neo4j 5.11+ with APOC plugin
- Ollama (llama3.1:8b + nomic-embed-text)
- NVIDIA GPU recommended

---

## Running

**Terminal 1 — backend:**
```powershell
conda activate patgen
cd backend
$env:NEO4J_URI="bolt://localhost:7687"
$env:NEO4J_USER="neo4j"
$env:NEO4J_PASSWORD="your_password"
$env:NEO4J_DATABASE="your_database"
$env:OLLAMA_BASE_URL="http://localhost:11434"
$env:OLLAMA_LLM_MODEL="llama3.1:8b"
$env:OLLAMA_EMBED_MODEL="nomic-embed-text"
$env:EMBED_DIMENSION="768"
$env:UPLOAD_DIR="$PWD\uploads"
python -m uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```

**Terminal 2 — frontend:**
```powershell
cd frontend
npm run dev
```

Open http://localhost:3000

---

## Neo4j graph migration

If starting fresh, run the Cypher files in order (see SETUP.md for full Cypher).
After migration, embed all entities:

```powershell
conda activate patgen
cd backend
python ..\graph_db\scripts\seed_and_embed.py
```

---

## Adding document types

Edit `frontend/src/config/documentTypes.ts` and add entries to `DOCUMENT_TYPES`.
Entity `id` values must match `e._id` in your Neo4j Entity nodes.

---

## Architecture

```
Frontend (Vite/React/TS)  ←─/api─→  FastAPI  ←─→  LangGraph
                                        │
                           ┌────────────┴────────────┐
                           ↓                         ↓
                       Neo4j (graph              Ollama (LLM
                       + vector index)           + embeddings)
```

### Backend nodes

| Node | Purpose |
|---|---|
| n01_ingest | PDF validation, OCR text extraction, state init |
| n02_graph_retrieval | Neo4j exact lookup + vector similarity search |
| n03_create_patterns | LLM pattern generation with user annotation ground truth |
| n04_pattern_application | Pattern matching with spatial index + proximity scoring |
| n05_validation | Per-entity scoring, always routes to human_interrupt |
| n06_human_interrupt | Pause point — awaiting user validation |
| n07_write_to_graph | Persist approved new entities to Neo4j |
| n08_template_builder | Assemble final template.json |

### Scoring model (n04)

For each rule: `composite = 0.5 × proximity + 0.3 × specificity + 0.2 × hit_count`

- **Proximity**: key and value bboxes appear close together on the same page (inches)
  - `key_value` rule with no key hits → proximity = 0 (penalised)
- **Specificity**: regex precision (escaped literals score higher than wildcards)
- **Hit count**: normalised match count

### Key API endpoints

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/sessions/preselect` | Upload files, render pages, return word bboxes |
| POST | `/api/sessions/start` | Submit annotations + entities, kick off pipeline |
| GET  | `/api/sessions/{id}/status` | Poll pipeline status + gap analysis |
| GET  | `/api/sessions/{id}/validation-detail` | Load validate page data |
| POST | `/api/sessions/{id}/rule-action` | Approve/reject/override a rule |
| POST | `/api/sessions/{id}/preview-rule` | Eye icon → bbox overlays for a rule |
| POST | `/api/sessions/{id}/run-full-template` | Re-extract with approved rules |
| POST | `/api/sessions/{id}/entity-approval` | Approve/reject entity in Validate Template |
| POST | `/api/sessions/{id}/finalize` | Resume graph → write to Neo4j → build template |
| GET  | `/api/sessions/{id}/template` | Fetch final template.json |
| GET  | `/api/sessions/{id}/pages/{n}` | Serve rendered PDF page PNG |
| GET  | `/api/sessions/{id}/pages/count` | How many pages rendered |
