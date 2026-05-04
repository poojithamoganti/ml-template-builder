"""
app/core/config.py
All settings come from environment variables (set in docker-compose).
"""
from pydantic_settings import BaseSettings
from functools import lru_cache


class Settings(BaseSettings):
    # Neo4j
    neo4j_uri: str = "bolt://localhost:7687"
    neo4j_user: str = "neo4j"
    neo4j_password: str = "password123"

    # Ollama
    ollama_base_url: str = "http://localhost:11434"
    ollama_llm_model: str = "llama3.1:8b"
    ollama_embed_model: str = "nomic-embed-text"
    embed_dimension: int = 768

    # LangGraph validation thresholds
    max_retries: int = 3
    validation_pass_threshold: float = 0.90
    validation_human_threshold: float = 0.60

    # Pre-screen top matched rules with LLM before showing human validation UI
    rule_llm_screen_enabled: bool = True
    rule_llm_screen_top_n: int = 5

    # Upload storage
    upload_dir: str = "/app/uploads"

    class Config:
        env_file = ".env"
        env_file_encoding = "utf-8"


@lru_cache
def get_settings() -> Settings:
    return Settings()
