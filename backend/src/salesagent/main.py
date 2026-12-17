"""Composition root: builds the application. The only place that wires modules together."""

from __future__ import annotations

from fastapi import FastAPI

from salesagent.api import health
from salesagent.config import Settings, get_settings


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or get_settings()
    app = FastAPI(title="AI Sales Agent", version="0.1.0")
    app.state.settings = settings
    app.include_router(health.router)
    return app
