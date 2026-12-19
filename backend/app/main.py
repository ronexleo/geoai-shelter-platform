"""FastAPI application entrypoint with lifespan, CORS, rate limiting, security headers, and WebSockets."""
from __future__ import annotations

import asyncio
import logging
import os
from contextlib import asynccontextmanager
from pathlib import Path

import asyncpg
from fastapi import FastAPI, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from slowapi import Limiter, _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded
from slowapi.util import get_remote_address

from app.api.admin import router as admin_router
from app.api.auth import router as auth_router
from app.api.resilience import router as resilience_router
from app.api.routes import router as public_router
from app.core.config import get_settings
from app.core.security import validate_jwt_secret_strength
from app.data_ingestion.manager import ingestion_loop
from app.database import db
from app.realtime.hub import hub
from app.recommendation.service import recalculate_all_scores

settings = get_settings()
logging.basicConfig(level=getattr(logging, settings.log_level.upper(), logging.INFO))
log = logging.getLogger(__name__)

limiter = Limiter(key_func=get_remote_address, default_limits=[f"{settings.rate_limit_per_minute}/minute"])


@asynccontextmanager
async def lifespan(_app: FastAPI):
    validate_jwt_secret_strength()
    await db.init_pool()
    bg_task: asyncio.Task | None = None

    async def _on_ingest(results):
        await recalculate_all_scores(trigger="scheduled_ingestion")
        await hub.broadcast("feeds_refreshed", {"results": results})

    if settings.ingestion_scheduler_enabled and settings.environment != "test" and not os.environ.get("VERCEL"):
        bg_task = asyncio.create_task(ingestion_loop(settings.ingestion_interval_minutes, on_complete=_on_ingest))

    try:
        yield
    finally:
        if bg_task:
            bg_task.cancel()
            try:
                await bg_task
            except asyncio.CancelledError:
                pass
        await db.close_pool()


app = FastAPI(
    title=settings.app_name,
    version="1.0.0",
    description="GeoAI Disaster Intelligence & Shelter Recommendation Platform API",
    lifespan=lifespan,
)

app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)


@app.exception_handler(asyncpg.PostgresError)
async def postgres_error_handler(_request: Request, exc: asyncpg.PostgresError):
    log.error("Database query failure: %s", type(exc).__name__)
    return JSONResponse(
        status_code=503,
        content={"detail": "Database temporarily unavailable. Please retry in a moment."},
    )


@app.exception_handler(OSError)
async def db_connection_error_handler(_request: Request, exc: OSError):
    log.error("Backend I/O or database connection error: %s", type(exc).__name__)
    return JSONResponse(
        status_code=503,
        content={"detail": "Service temporarily unable to reach database or upstream dependency."},
    )

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)


@app.middleware("http")
async def security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    return response


app.include_router(public_router)
app.include_router(resilience_router)
app.include_router(auth_router)
app.include_router(admin_router)


@app.websocket("/ws/updates")
async def ws_updates(ws: WebSocket):
    await hub.connect(ws)
    try:
        while True:
            # Keep-alive / optional client ping
            await ws.receive_text()
    except WebSocketDisconnect:
        hub.disconnect(ws)
    except Exception:
        hub.disconnect(ws)


# Optional static frontend serving for single-container production deployment
dist_dir = Path(settings.frontend_dist)
if dist_dir.exists() and (dist_dir / "index.html").exists():
    assets_dir = dist_dir / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=assets_dir), name="assets")

    @app.get("/{full_path:path}", include_in_schema=False)
    async def spa_fallback(full_path: str):
        if full_path.startswith("api/") or full_path.startswith("ws/"):
            return JSONResponse({"detail": "Not found"}, status_code=404)
        candidate = dist_dir / full_path
        if candidate.is_file():
            return FileResponse(candidate)
        return FileResponse(dist_dir / "index.html")
