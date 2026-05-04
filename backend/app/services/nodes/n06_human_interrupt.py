"""
app/services/nodes/n06_human_interrupt.py

Node 6 — Awaiting Validation (formerly Human Interrupt)
--------------------------------------------------------
The graph pauses here after pattern_application + validation complete.

This node does ZERO computation. It exists so LangGraph's
`interrupt_before=["human_interrupt"]` config has somewhere to pause.

When the user finalizes via /sessions/{id}/finalize, the API resumes
the graph past this interrupt; the next edges run:
  → write_to_graph → template_builder → END
"""
import structlog
from app.services.state import PatternState

log = structlog.get_logger()


async def human_interrupt_node(state: PatternState) -> dict:
    """
    Reached AFTER user has called /finalize and the graph is resumed.
    By this point rule_actions and entity_approvals are populated.
    Just logs and passes through — write_to_graph + template_builder
    will read state and act accordingly.
    """
    log.info("node.awaiting_validation.resumed",
             session_id=state["session_id"],
             rule_actions_count=sum(len(v) for v in state.get("rule_actions", {}).values()),
             approved_entities=[e for e, s in state.get("entity_approvals", {}).items()
                                if s == "approved"])
    return {"status": "running"}
