// ============================================================
//  graph_db/cypher/00_setup.cypher
//  Run once to initialise the schema.
//  Safe to re-run — uses IF NOT EXISTS everywhere.
//  Execute via:
//    docker exec mlpg_neo4j cypher-shell -u neo4j -p password123 -f /cypher/00_setup.cypher
// ============================================================

// ── Constraints ──────────────────────────────────────────────────────────────
CREATE CONSTRAINT entity_id  IF NOT EXISTS FOR (e:Entity)  REQUIRE e._id IS UNIQUE;
CREATE CONSTRAINT pattern_id IF NOT EXISTS FOR (p:Pattern) REQUIRE p._id IS UNIQUE;
CREATE CONSTRAINT rule_id    IF NOT EXISTS FOR (r:Rule)    REQUIRE r._id IS UNIQUE;

// ── Regular indexes (for fast lookup by name) ─────────────────────────────────
CREATE INDEX entity_name  IF NOT EXISTS FOR (e:Entity)  ON (e.name);
CREATE INDEX entity_type  IF NOT EXISTS FOR (e:Entity)  ON (e.entityType, e.dataType);
CREATE INDEX pattern_type IF NOT EXISTS FOR (p:Pattern) ON (p.type);
CREATE INDEX rule_type    IF NOT EXISTS FOR (r:Rule)    ON (r.ruleType);

// ── Vector index (Neo4j 5.11+) ────────────────────────────────────────────────
// Dimensions must match your embed model: nomic-embed-text = 768
CREATE VECTOR INDEX entity_embeddings IF NOT EXISTS
FOR (e:Entity)
ON e.embedding
OPTIONS {
  indexConfig: {
    `vector.dimensions`: 768,
    `vector.similarity_function`: 'cosine'
  }
};

RETURN "Schema initialised" AS status;
