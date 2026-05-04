# Manual Setup Guide (Conda + Native)

Step-by-step walkthrough to set up the ML Pattern Generator without
Docker, using a Conda environment for the backend.

Run each step in order. Each command shows the expected output below it.

---

## Step 1 — Verify prerequisites

Open PowerShell and check that everything is installed.

### 1a. Check Conda

```powershell
conda --version
```

Expected:
```
conda 23.x.x  (or any 23+ version)
```

If missing, install Miniconda from https://docs.conda.io/en/latest/miniconda.html

### 1b. Check Node.js

```powershell
node --version
```

Expected:
```
v20.x.x  (or any 20+ version)
```

If missing, install from https://nodejs.org (v20 LTS recommended).

### 1c. Check Ollama

```powershell
curl http://localhost:11434/api/tags
```

Expected — JSON response with `"models": [...]`. If it errors with "connection refused", start Ollama:

```powershell
ollama serve
```

Then in a new terminal, retry the curl above. If Ollama isn't installed, get it from https://ollama.com/download/windows.

### 1d. Check Neo4j

Open http://localhost:7474 in your browser. You should see the Neo4j browser. Log in with your credentials (default `neo4j / password123`).

If you can't reach it, start your Neo4j instance and confirm the bolt port (default 7687) is accessible.

### 1e. (Optional) Check GPU

```powershell
nvidia-smi
```

If you see your GPU listed, Ollama will use it automatically. If not, Ollama runs on CPU — `llama3.1:8b` will be slow (use `llama3.2:3b` instead, see Step 4).

---

## Step 2 — Pull Ollama models

These run inside the Ollama service, not in conda. One-time download (~5 GB total).

```powershell
ollama pull llama3.1:8b
```

Expected:
```
pulling manifest
pulling 6a0746a1ec1a... 100%  4.7 GB
pulling 4fa551d4f938... 100%  ...
verifying sha256 digest
success
```

```powershell
ollama pull nomic-embed-text
```

Expected:
```
pulling manifest
pulling ...                 100%  274 MB
success
```

Verify both are available:

```powershell
ollama list
```

Expected:
```
NAME                       SIZE
llama3.1:8b                4.7 GB
nomic-embed-text:latest    274 MB
```

---

## Step 3 — Create the Conda environment

From the project root.

### 3a. Create the env

```powershell
conda create -n pattern-gen python=3.11 -y
```

Expected — long output ending with:
```
Preparing transaction: done
Verifying transaction: done
Executing transaction: done
```

### 3b. Activate it

```powershell
conda activate pattern-gen
```

Your prompt should now be prefixed with `(pattern-gen)`.

### 3c. Verify Python version

```powershell
python --version
```

Expected:
```
Python 3.11.x
```

---

## Step 4 — Install backend dependencies

Make sure `(pattern-gen)` is active in your prompt, then:

```powershell
cd backend
pip install --upgrade pip
pip install -r requirements.txt
```

This installs FastAPI, LangGraph, neo4j driver, pypdfium2, etc. Takes 2–4 minutes.

Verify the key packages installed:

```powershell
pip list | findstr "langgraph fastapi pypdfium2 neo4j"
```

Expected:
```
fastapi               0.111.0
langgraph             0.1.x
neo4j                 5.20.0
pypdfium2             4.30.0
```

Go back to the project root for the next step:

```powershell
cd ..
```

---

## Step 5 — Build embeddings on existing Neo4j entities

Your Neo4j already has Entity/Pattern/Rule/Template nodes loaded. This step adds vector embeddings to Entity nodes that don't have them yet — required for the vector similarity search used when new entities arrive.

The script reads `NEO4J_URI`, `NEO4J_PASSWORD`, and `OLLAMA_BASE_URL` from environment variables. Set them if your defaults differ:

```powershell
$env:NEO4J_URI="bolt://localhost:7687"
$env:NEO4J_USER="neo4j"
$env:NEO4J_PASSWORD="password123"
$env:OLLAMA_BASE_URL="http://localhost:11434"
```

Run the embedding script:

```powershell
python graph_db\scripts\seed_and_embed.py
```

Expected output:
```
Connecting to Neo4j at bolt://localhost:7687 ...
Entity stats: 0/142 have embeddings
Templates in graph: 8
Found 142 entities without embeddings
  [1/142] Embedded: invoice_date (768-dim)
  [2/142] Embedded: invoice_total (768-dim)
  ...
Found 0 patterns without embeddings
Entity stats: 142/142 have embeddings
Templates in graph: 8
Done. Vector index will update in the background.
```

This takes ~5 seconds per entity on GPU, 30 seconds on CPU. Re-run anytime new entities are added — it skips entities that already have embeddings.

---

## Step 6 — Install frontend dependencies

In a new PowerShell terminal (the conda env doesn't matter for npm):

```powershell
cd frontend
npm install
```

Takes 1–2 minutes. Expected ending:
```
added 287 packages in 1m
```

---

## Step 7 — Run the application

You need TWO terminals running side-by-side.

### Terminal 1 — backend

```powershell
conda activate pattern-gen
cd backend

$env:NEO4J_URI="bolt://localhost:7687"
$env:NEO4J_USER="neo4j"
$env:NEO4J_PASSWORD="password123"
$env:OLLAMA_BASE_URL="http://localhost:11434"
$env:OLLAMA_LLM_MODEL="llama3.1:8b"
$env:OLLAMA_EMBED_MODEL="nomic-embed-text"
$env:EMBED_DIMENSION="768"
$env:UPLOAD_DIR="$PWD\uploads"

python -m uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```

Expected:
```
INFO:     Uvicorn running on http://0.0.0.0:8000 (Press CTRL+C to quit)
INFO:     Started reloader process
INFO:     Started server process
INFO:     Waiting for application startup.
2026-04-28 ... [info] neo4j.connected
2026-04-28 ... [info] neo4j.schema_ready
2026-04-28 ... [info] app.startup
INFO:     Application startup complete.
```

Verify the backend works:

```powershell
curl http://localhost:8000/health
```

Expected:
```json
{"status":"ok"}
```

### Terminal 2 — frontend

```powershell
cd frontend
npm run dev
```

Expected:
```
VITE v5.x.x  ready in 380 ms

➜  Local:   http://localhost:3000/
➜  Network: http://192.168.x.x:3000/
➜  press h + enter to show help
```

### Open the app

Open http://localhost:3000 in your browser.

---

## Step 8 — Test the full flow

1. **Upload page** — drop your PDF + Azure OCR JSON, add entity names like `invoice_date`, `invoice_total`. Click "Continue to tagging".

2. **Tagging page** — pick an entity from the left panel, choose "value" or "key", then click word bboxes on the rendered PDF. Tags appear with the entity's color. Tag at least one value per entity (or skip and let the LLM infer). Click "Run extraction".

3. **Processing page** — watch the pipeline stages tick through. When validation scores arrive you'll see the gap analysis showing which patterns came from your KB vs. were newly generated.

4. **Review page** — if scores are below 90%, you'll be prompted to review. Inspect the annotation overlay on the PDF, optionally add regex overrides per entity. Click "Submit edits & re-run" or "Approve all as-is".

5. **Template page** — final `template.json` matching your Neo4j Cypher schema. Download with the button.

---

## Daily startup (after initial setup)

Once everything is installed, daily startup is just:

**Terminal 1:**
```powershell
conda activate pattern-gen
cd backend
python -m uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```

**Terminal 2:**
```powershell
cd frontend
npm run dev
```

(Set the env vars in your PowerShell profile if you want to avoid re-typing them.)

---

## Useful commands

**Activate / deactivate the conda env:**
```powershell
conda activate pattern-gen
conda deactivate
```

**Update backend dependencies:**
```powershell
conda activate pattern-gen
cd backend
pip install -r requirements.txt --upgrade
```

**Run Cypher directly against Neo4j:**
```powershell
# adjust path to your Neo4j install
& "C:\Program Files\Neo4j\bin\cypher-shell.bat" `
  -u neo4j -p password123 `
  "MATCH (e:Entity) RETURN count(e)"
```

**Check vector index status (in Neo4j browser):**
```cypher
SHOW INDEXES WHERE type = 'VECTOR'
```

**Re-embed entities after bulk import:**
```powershell
conda activate pattern-gen
python graph_db\scripts\seed_and_embed.py
```

**Wipe rendered PDF caches:**
```powershell
Remove-Item -Recurse -Force .\backend\uploads
```

**Switch to smaller LLM (if 8 GB VRAM is tight):**
```powershell
ollama pull llama3.2:3b
# Then set env var before starting backend:
$env:OLLAMA_LLM_MODEL="llama3.2:3b"
```

---

## Troubleshooting

**`conda: command not found`**
Make sure Conda was added to your PATH during install. Reopen PowerShell after install, or run from the "Anaconda Powershell Prompt" shortcut.

**`ModuleNotFoundError: No module named 'langgraph'`**
The conda env isn't active. Run `conda activate pattern-gen` and verify with `where python` — it should point inside `Miniconda3/envs/pattern-gen/`.

**Ollama very slow / stuck on first generation**
First call loads the model into VRAM, takes 10–30 seconds. Subsequent calls are fast. Watch with `nvidia-smi` — VRAM usage should jump.

**Neo4j connection refused**
Verify Neo4j is running. The default bolt URL is `bolt://localhost:7687`. If you set a non-default password, set `$env:NEO4J_PASSWORD` before starting the backend.

**`pypdfium2` import error on Windows**
This package ships prebuilt binaries. If it fails to install, try:
```powershell
pip install --no-binary :all: pypdfium2
```

**Frontend shows 404 on `/api/*`**
The Vite dev server proxies `/api` to `localhost:8000`. Confirm the backend is running with `curl http://localhost:8000/health`. If it's running on a different port, update `frontend/vite.config.ts`.

**Port 3000 or 8000 already in use**
Find the process: `Get-NetTCPConnection -LocalPort 3000`. Kill it: `Stop-Process -Id <PID>`. Or change the port in `vite.config.ts` / the uvicorn command.
