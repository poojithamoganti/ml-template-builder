"""
graph_db/scripts/seed_and_embed.py
====================================
Embeds all Entity nodes using Ollama nomic-embed-text.

WHAT WE EMBED AND WHY
----------------------
Vector similarity search is used ONLY when a user selects an entity name
that does NOT exist in the KB. We find the most similar KB entity to use
as GraphRAG context for the LLM pattern generator.

Embed text format:
  "{_id} {name} {entityType} {dataType}"
  Example: "payment_date Payment Date single Date"

CRITICAL: The SAME format must be used at query time in graph_retrieval_node.
At query time we embed just the user's input name e.g. "previous_balance".
This asymmetry is intentional — the index-side text is richer to anchor
the embedding; the query-side is lighter because we don't know type yet.

VECTOR INDEX
------------
Index name:  entity_embedding   (must match VECTOR_SEARCH in n02_graph_retrieval.py)
Dimensions:  768
Similarity:  cosine

Usage:
  conda activate patgen
  cd backend
  python ..\graph_db\scripts\seed_and_embed.py
"""
import asyncio
import os
import httpx
from neo4j import AsyncGraphDatabase

NEO4J_URI      = os.getenv("NEO4J_URI",          "bolt://localhost:7687")
NEO4J_USER     = os.getenv("NEO4J_USER",         "neo4j")
NEO4J_PASSWORD = os.getenv("NEO4J_PASSWORD",     "password123")
NEO4J_DATABASE = os.getenv("NEO4J_DATABASE",     "neo4j")
OLLAMA_URL     = os.getenv("OLLAMA_BASE_URL",    "http://localhost:11434")
EMBED_MODEL    = os.getenv("OLLAMA_EMBED_MODEL", "nomic-embed-text")
EMBED_DIM      = int(os.getenv("EMBED_DIMENSION", "768"))


async def embed_text(text: str) -> list[float]:
    async with httpx.AsyncClient(timeout=60.0) as client:
        resp = await client.post(
            f"{OLLAMA_URL}/api/embeddings",
            json={"model": EMBED_MODEL, "prompt": text},
        )
        resp.raise_for_status()
        return resp.json()["embedding"]


def _entity_embed_text(row: dict) -> str:
    """
    Build the embedding text for an entity.
    Format: "{_id} {name} {entityType} {dataType}"
    Example: "payment_date Payment Date single Date"
    """
    parts = [
        row.get("id", ""),
        row.get("name", ""),
        row.get("entityType", ""),
        row.get("dataType", ""),
    ]
    return " ".join(p for p in parts if p).strip()


async def ensure_vector_index(driver):
    async with driver.session(database=NEO4J_DATABASE) as session:
        result = await session.run(
            "SHOW INDEXES WHERE name = 'entity_embedding'"
        )
        rows = await result.data()
        if rows:
            print(f"Vector index 'entity_embedding' already exists "
                  f"({rows[0].get('state', '?')})")
            return
        print(f"Creating vector index 'entity_embedding' "
              f"({EMBED_DIM} dims, cosine)...")
        await session.run("""
            CREATE VECTOR INDEX entity_embedding IF NOT EXISTS
            FOR (e:Entity) ON (e.embedding)
            OPTIONS {indexConfig: {
              `vector.dimensions`: $dim,
              `vector.similarity_function`: 'cosine'
            }}
        """, dim=EMBED_DIM)
        print("Vector index created.")


async def embed_all_entities(driver):
    async with driver.session(database=NEO4J_DATABASE) as session:
        result = await session.run("""
            MATCH (e:Entity)
            WHERE e.embedding IS NULL
            RETURN e._id        AS id,
                   e.name       AS name,
                   coalesce(e.entityType, 'single') AS entityType,
                   coalesce(e.dataType,   'String') AS dataType
            ORDER BY e._id
        """)
        rows = await result.data()

    total = len(rows)
    print(f"Found {total} entities without embeddings")
    if not rows:
        print("All entities already have embeddings.")
        return

    failed = 0
    for i, row in enumerate(rows):
        text = _entity_embed_text(row)
        try:
            vec = await embed_text(text)
            if len(vec) != EMBED_DIM:
                print(f"  [{i+1}/{total}] WRONG DIM: {row['name']} "
                      f"got {len(vec)}, expected {EMBED_DIM}")
                failed += 1
                continue
            async with driver.session(database=NEO4J_DATABASE) as session:
                await session.run(
                    "MATCH (e:Entity {_id: $id}) SET e.embedding = $vec",
                    id=row["id"], vec=vec,
                )
            print(f"  [{i+1}/{total}] Embedded: {row['name']}")
        except Exception as e:
            print(f"  [{i+1}/{total}] FAILED:   {row['name']} — {e}")
            failed += 1

    print(f"\nEmbedding complete. {total - failed}/{total} succeeded.")
    if failed:
        print(f"  {failed} failed — re-run script to retry.")


async def print_stats(driver):
    async with driver.session(database=NEO4J_DATABASE) as session:
        r = await session.run("""
            MATCH (e:Entity)
            RETURN count(e) AS total,
                   count(CASE WHEN e.embedding IS NOT NULL THEN 1 END) AS withEmbedding
        """)
        s = (await r.data())[0]
        print(f"\nEntity stats: {s['withEmbedding']}/{s['total']} have embeddings")

        r2 = await session.run("MATCH (t:Template) RETURN count(t) AS templates")
        print(f"Templates:    {(await r2.data())[0]['templates']}")

        r3 = await session.run("MATCH (p:Pattern) RETURN count(p) AS total")
        print(f"Patterns:     {(await r3.data())[0]['total']}")

        r4 = await session.run("MATCH (r:Rule) RETURN count(r) AS total")
        print(f"Rules:        {(await r4.data())[0]['total']}")


async def main():
    print(f"Connecting to Neo4j at {NEO4J_URI} (db: {NEO4J_DATABASE}) ...")
    driver = AsyncGraphDatabase.driver(
        NEO4J_URI, auth=(NEO4J_USER, NEO4J_PASSWORD)
    )
    try:
        await print_stats(driver)
        await ensure_vector_index(driver)
        await embed_all_entities(driver)
        await print_stats(driver)
        print("\nDone. Vector index updates in the background — "
              "wait ~10s before running the pipeline.")
    finally:
        await driver.close()


if __name__ == "__main__":
    asyncio.run(main())
