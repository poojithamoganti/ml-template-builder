"""
app/core/neo4j_client.py
Single async Neo4j driver shared across the app.
"""
from neo4j import AsyncGraphDatabase, AsyncDriver
from app.core.config import get_settings
import structlog

log = structlog.get_logger()
_driver: AsyncDriver | None = None


async def get_driver() -> AsyncDriver:
    global _driver
    if _driver is None:
        s = get_settings()
        _driver = AsyncGraphDatabase.driver(
            s.neo4j_uri,
            auth=(s.neo4j_user, s.neo4j_password),
        )
        log.info("neo4j.connected", uri=s.neo4j_uri)
    return _driver


async def close_driver():
    global _driver
    if _driver:
        await _driver.close()
        _driver = None


async def run_query(query: str, **params) -> list[dict]:
    """Execute a Cypher query, return list of record dicts."""
    driver = await get_driver()
    async with driver.session() as session:
        result = await session.run(query, **params)
        records = await result.data()
        return records
