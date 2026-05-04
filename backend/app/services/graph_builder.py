"""
app/services/graph_builder.py

Assembles the LangGraph StateGraph.
Each node is an async function that receives PatternState and returns a partial update.
The checkpointer (SqliteSaver) persists state between HTTP calls, enabling
  - human-in-the-loop interrupts
  - resume after pause
  - full audit trail per session_id (used as thread_id)

Graph topology:
  ingest
    → graph_retrieval
      → [conditional] create_patterns | pattern_application
          ↓
        pattern_application
          → validation
            → rule_llm_screen  (LLM checks top rules vs extraction)
              → human_interrupt
              → (interrupt) … user validates rules in UI … finalize
              → human_interrupt → write_to_graph → template_builder → END
"""
from langgraph.graph import StateGraph, END
from langgraph.checkpoint.sqlite.aio import AsyncSqliteSaver

from app.services.state import PatternState
from app.services.nodes.n01_ingest            import ingest_node
from app.services.nodes.n02_graph_retrieval   import graph_retrieval_node
from app.services.nodes.n03_create_patterns   import create_patterns_node
from app.services.nodes.n04_pattern_application import pattern_application_node
from app.services.nodes.n05_validation        import validation_node, route_after_retrieval
from app.services.nodes.n09_rule_llm_screen    import rule_llm_screen_node
from app.services.nodes.n06_human_interrupt   import human_interrupt_node
from app.services.nodes.n07_write_to_graph    import write_to_graph_node
from app.services.nodes.n08_template_builder  import template_builder_node

import structlog

log = structlog.get_logger()

# Sqlite DB path for checkpointing (persists across container restarts if volume mounted)
CHECKPOINT_DB = "/app/uploads/checkpoints.db"


async def build_graph():
    """
    Build and compile the LangGraph StateGraph.
    Returns a compiled graph with SqliteSaver checkpointing.

    The graph is compiled with:
      interrupt_before=["human_interrupt"]
    which causes LangGraph to pause BEFORE entering human_interrupt_node.
    The API endpoint detects status="awaiting_human" and waits for resume.
    """
    builder = StateGraph(PatternState)

    # ── Register nodes ────────────────────────────────────────────────────────
    builder.add_node("ingest",               ingest_node)
    builder.add_node("graph_retrieval",      graph_retrieval_node)
    builder.add_node("create_patterns",      create_patterns_node)
    builder.add_node("pattern_application",  pattern_application_node)
    builder.add_node("validation",           validation_node)
    builder.add_node("rule_llm_screen",      rule_llm_screen_node)
    builder.add_node("human_interrupt",      human_interrupt_node)
    builder.add_node("write_to_graph",       write_to_graph_node)
    builder.add_node("template_builder",     template_builder_node)

    # ── Entry point ───────────────────────────────────────────────────────────
    builder.set_entry_point("ingest")

    # ── Linear edges ──────────────────────────────────────────────────────────
    builder.add_edge("ingest",           "graph_retrieval")
    builder.add_edge("create_patterns",  "pattern_application")
    builder.add_edge("pattern_application", "validation")
    builder.add_edge("validation",         "rule_llm_screen")
    builder.add_edge("rule_llm_screen",    "human_interrupt")
    # After human approval, persist to Neo4j then build the single template (no extra pattern pass)
    builder.add_edge("human_interrupt",  "write_to_graph")
    builder.add_edge("write_to_graph",   "template_builder")
    builder.add_edge("template_builder", END)

    # ── Conditional: after retrieval → create_patterns OR pattern_application ─
    builder.add_conditional_edges(
        "graph_retrieval",
        route_after_retrieval,
        {
            "create_patterns":     "create_patterns",
            "pattern_application": "pattern_application",
        },
    )

    # ── Compile with checkpointer + interrupt ─────────────────────────────────
    checkpointer = AsyncSqliteSaver.from_conn_string(CHECKPOINT_DB)

    graph = builder.compile(
        checkpointer=checkpointer,
        interrupt_before=["human_interrupt"],   # pause here for human review
    )

    log.info("graph.compiled", checkpoint_db=CHECKPOINT_DB)
    return graph


# Module-level singleton — built once at startup
_graph = None


async def get_graph():
    global _graph
    if _graph is None:
        _graph = await build_graph()
    return _graph
