"""
app/main.py

FastAPI application entry point.
Handles startup (Neo4j check, vector index creation) and lifespan events.
"""
import structlog
from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.routes import router
from app.core.neo4j_client import get_driver, close_driver
from app.core.config import get_settings

log = structlog.get_logger()


async def _ensure_neo4j_schema():
    """
    Create constraints and vector index if they don't exist.
    Safe to run on every startup (IF NOT EXISTS).
    """
    from app.core.neo4j_client import run_query
    s = get_settings()

    # Uniqueness constraints
    constraints = [
        "CREATE CONSTRAINT entity_id IF NOT EXISTS FOR (e:Entity) REQUIRE e._id IS UNIQUE",
        "CREATE CONSTRAINT pattern_id IF NOT EXISTS FOR (p:Pattern) REQUIRE p._id IS UNIQUE",
        "CREATE CONSTRAINT rule_id IF NOT EXISTS FOR (r:Rule) REQUIRE r._id IS UNIQUE",
    ]
    for c in constraints:
        await run_query(c)

    # Vector index for entity embeddings (Neo4j 5.11+)
    await run_query(f"""
        CREATE VECTOR INDEX entity_embeddings IF NOT EXISTS
        FOR (e:Entity)
        ON e.embedding
        OPTIONS {{
            indexConfig: {{
                `vector.dimensions`: {s.embed_dimension},
                `vector.similarity_function`: 'cosine'
            }}
        }}
    """)
    log.info("neo4j.schema_ready")


@asynccontextmanager
async def lifespan(app: FastAPI):
    # ── Startup ───────────────────────────────────────────────────────────
    log.info("app.startup")
    await get_driver()
    await _ensure_neo4j_schema()
    yield
    # ── Shutdown ──────────────────────────────────────────────────────────
    log.info("app.shutdown")
    await close_driver()


app = FastAPI(
    title="ML Pattern Generator API",
    version="2.0.0",
    description="LangGraph-powered pattern/rule extraction with Neo4j + Ollama",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:3000",   # Vite dev server
        "http://localhost:4173",   # Vite preview
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(router, prefix="/api")


@app.get("/health")
async def health():
    return {"status": "ok"}
