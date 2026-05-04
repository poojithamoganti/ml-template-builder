"""
app/services/embeddings/ollama_embedder.py

Wraps Ollama's /api/embeddings endpoint.
Model: nomic-embed-text  (768-dim, runs on GPU via Ollama)

Usage:
    embedder = OllamaEmbedder()
    vec = await embedder.embed("invoice date")
    vecs = await embedder.embed_batch(["invoice date", "bill date"])
"""
import httpx
import numpy as np
from typing import List
from tenacity import retry, stop_after_attempt, wait_exponential
from app.core.config import get_settings
import structlog

log = structlog.get_logger()


class OllamaEmbedder:
    def __init__(self):
        s = get_settings()
        self.base_url = s.ollama_base_url
        self.model = s.ollama_embed_model
        self.dimension = s.embed_dimension

    @retry(stop=stop_after_attempt(3), wait=wait_exponential(min=1, max=8))
    async def embed(self, text: str) -> List[float]:
        """Embed a single string. Returns list[float] of length embed_dimension."""
        async with httpx.AsyncClient(timeout=60.0) as client:
            resp = await client.post(
                f"{self.base_url}/api/embeddings",
                json={"model": self.model, "prompt": text},
            )
            resp.raise_for_status()
            vec = resp.json()["embedding"]
            log.debug("embed.ok", model=self.model, dim=len(vec))
            return vec

    async def embed_batch(self, texts: List[str]) -> List[List[float]]:
        """Embed multiple texts sequentially (Ollama has no batch endpoint)."""
        results = []
        for text in texts:
            vec = await self.embed(text)
            results.append(vec)
        return results

    def cosine_similarity(self, a: List[float], b: List[float]) -> float:
        va = np.array(a)
        vb = np.array(b)
        return float(np.dot(va, vb) / (np.linalg.norm(va) * np.linalg.norm(vb) + 1e-9))


# Module-level singleton
_embedder: OllamaEmbedder | None = None


def get_embedder() -> OllamaEmbedder:
    global _embedder
    if _embedder is None:
        _embedder = OllamaEmbedder()
    return _embedder
