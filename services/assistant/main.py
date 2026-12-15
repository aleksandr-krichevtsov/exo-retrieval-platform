"""Entry point of the assistant service: builds the knowledge base, the model router, the tools and the HTTP app, then serves it.

Startup order: secrets from files -> logging and tracing -> configuration -> knowledge base (the corpus snapshot is indexed on the first
start and when it changes) -> HTTP. /health/ready is 200 once the knowledge base has passages. Without GEMINI_API_KEY the service
runs and answers with passages only (marked `degraded: llm_not_configured`); it never pretends to be a model.
"""
import asyncio
import os

import uvicorn

from api import create_app
from config import Config
from llm import GeminiClient, ModelRouter
from metrics import MetricsHooks
from observability import log, setup_logging, setup_tracing
from orchestrator import Orchestrator
from retrieval import GeminiEmbedder, KnowledgeBase, LocalEmbedder, VectorStore
from secret_env import load_secret_env
from sessions import SessionStore
from tools import PlatformClient


PURGE_INTERVAL_S = 6 * 3600


async def purge_loop(sessions, retention_days: int, interval_s: float = PURGE_INTERVAL_S):
    """Deletes conversations older than the retention period every few hours, so that a container that runs for weeks keeps its promise."""
    while True:
        await asyncio.sleep(interval_s)
        try:
            n = sessions.purge_older_than(retention_days)
            log("info", "old sessions purged", sessionsPurged=n)
        except Exception as exc:  # the loop must survive one failed purge
            log("error", "purge failed", error=type(exc).__name__)


def build_app(cfg: Config = None):
    if cfg is None:
        load_secret_env()
        setup_logging()
        setup_tracing()
        cfg = Config.from_env()
    if not cfg.jwt_secret:
        raise SystemExit("JWT_SECRET is not set: the assistant cannot check tokens")
    os.makedirs(cfg.data_dir, exist_ok=True)
    client = GeminiClient(cfg.gemini_api_key, cfg.gemini_base_url, cfg.llm_timeout_s, thinking_level=cfg.thinking_level) if cfg.llm_enabled else None
    router = ModelRouter(client, cfg, MetricsHooks(cfg.prices)) if client else None
    if cfg.embedding_backend == "gemini":
        if client is None:
            raise SystemExit("EMBEDDING_BACKEND=gemini needs GEMINI_API_KEY")
        embedder = GeminiEmbedder(client, cfg.embedding_model, cfg.embedding_dim, os.path.join(cfg.data_dir, "embedding-cache.sqlite"))
    else:
        embedder = LocalEmbedder()
    store = VectorStore(path=None if cfg.qdrant_url else os.path.join(cfg.data_dir, "qdrant"), url=cfg.qdrant_url)
    kb = KnowledgeBase(os.path.join(cfg.data_dir, "knowledge.sqlite"), store, embedder, cfg.min_relevance)
    sessions = SessionStore(os.path.join(cfg.data_dir, "assistant.sqlite"))
    platform = PlatformClient(cfg.platform_api_url, cfg.tool_timeout_s)
    orchestrator = Orchestrator(cfg, kb, sessions, router, platform)

    background = []

    async def startup():
        result = await kb.load_corpus(cfg.corpus_path)
        purged = sessions.purge_older_than(cfg.retention_days)
        stats = kb.stats()
        log("info", "knowledge base ready", loaded=result["loaded"], unchanged=result["unchanged"], documents=stats["documents"], chunks=stats["chunks"],
            pages=stats["pages"], embedder=stats["embedder"], model="configured" if router else "not configured", sessionsPurged=purged)
        background.append(asyncio.create_task(purge_loop(sessions, cfg.retention_days)))

    async def shutdown():
        for task in background:
            task.cancel()
        await orchestrator.drain()
        await platform.aclose()
        if client:
            await client.aclose()
        kb.close()
        sessions.close()

    return create_app(cfg, orchestrator, kb, sessions, router, startup, shutdown)


def main():
    load_secret_env()
    setup_logging()
    setup_tracing()
    cfg = Config.from_env()
    app = build_app(cfg)
    log("info", f"assistant service listening on port {cfg.port}")
    uvicorn.run(app, host="0.0.0.0", port=cfg.port, log_config=None, access_log=False, timeout_graceful_shutdown=15)


if __name__ == "__main__":
    main()
