"""
app/services/llm/ollama_llm.py

Wraps Ollama chat completions for structured JSON output.
Model: llama3.1:8b (runs on GPU via Ollama)
"""
import json
import httpx
from tenacity import retry, stop_after_attempt, wait_exponential
from app.core.config import get_settings
import structlog

log = structlog.get_logger()


class OllamaLLM:
    def __init__(self):
        s = get_settings()
        self.base_url = s.ollama_base_url
        self.model = s.ollama_llm_model

    @retry(stop=stop_after_attempt(3), wait=wait_exponential(min=2, max=10))
    async def generate(self, system: str, user: str) -> str:
        """Raw text generation."""
        async with httpx.AsyncClient(timeout=120.0) as client:
            resp = await client.post(
                f"{self.base_url}/api/chat",
                json={
                    "model": self.model,
                    "stream": False,
                    "messages": [
                        {"role": "system", "content": system},
                        {"role": "user",   "content": user},
                    ],
                    "options": {"temperature": 0.1},   # low temp for structured output
                },
            )
            resp.raise_for_status()
            text = resp.json()["message"]["content"]
            log.debug("llm.generated", model=self.model, chars=len(text))
            return text

    async def generate_json(self, system: str, user: str) -> dict:
        """
        Generate and parse JSON. The system prompt must instruct the model
        to reply ONLY with valid JSON — no markdown, no preamble.
        """
        raw = await self.generate(system, user)

        # Strip ```json fences if model added them despite instructions
        cleaned = raw.strip()
        if cleaned.startswith("```"):
            cleaned = cleaned.split("```")[1]
            if cleaned.startswith("json"):
                cleaned = cleaned[4:]
        cleaned = cleaned.strip().rstrip("```").strip()

        try:
            return json.loads(cleaned)
        except json.JSONDecodeError as e:
            log.error("llm.json_parse_failed", raw=raw[:300], error=str(e))
            raise ValueError(f"LLM did not return valid JSON: {e}") from e


_llm: OllamaLLM | None = None


def get_llm() -> OllamaLLM:
    global _llm
    if _llm is None:
        _llm = OllamaLLM()
    return _llm
