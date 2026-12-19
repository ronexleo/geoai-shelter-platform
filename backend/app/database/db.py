"""asyncpg connection pool. All queries in the codebase use bind parameters ($1, $2 ...),
never string interpolation of user input, which protects against SQL injection."""
from __future__ import annotations

import json
import logging
import os
import ssl
from contextlib import asynccontextmanager
from typing import Any, AsyncIterator

import asyncpg

from app.core.config import get_settings

log = logging.getLogger(__name__)
_pool: asyncpg.Pool | None = None


def ssl_context():
    s = get_settings()
    if s.db_ssl == "disable":
        return False
    ctx = ssl.create_default_context(cafile=s.db_ssl_root_cert) if s.db_ssl_root_cert else ssl.create_default_context()
    if s.db_ssl == "require":
        # Encrypted transport without CA pinning (libpq sslmode=require semantics).
        ctx.check_hostname = False
        ctx.verify_mode = ssl.CERT_NONE
    return ctx


async def _init_conn(conn: asyncpg.Connection) -> None:
    s = get_settings()
    await conn.set_type_codec("jsonb", encoder=json.dumps, decoder=json.loads, schema="pg_catalog")
    await conn.set_type_codec("json", encoder=json.dumps, decoder=json.loads, schema="pg_catalog")
    # Schema name comes from trusted config, validated to be an identifier.
    if not s.db_schema.isidentifier():
        raise RuntimeError("DB_SCHEMA must be a plain identifier")
    await conn.execute(f"SET search_path TO {s.db_schema}, extensions, public")


def _effective_dsn(raw_dsn: str) -> str:
    # Behind Supabase Supavisor on serverless (Vercel), Session Mode (:5432) caps at ~15 clients globally.
    # Automatically use Transaction Mode (:6543) with statement_cache_size=0 to prevent EMAXCONNSESSION.
    if os.environ.get("VERCEL") and "pooler.supabase.com:5432/" in raw_dsn:
        return raw_dsn.replace("pooler.supabase.com:5432/", "pooler.supabase.com:6543/")
    return raw_dsn


async def connect_raw() -> asyncpg.Connection:
    s = get_settings()
    conn = await asyncpg.connect(_effective_dsn(s.database_url.get_secret_value()), ssl=ssl_context(), timeout=20,
                                 statement_cache_size=0)
    await _init_conn(conn)
    return conn


async def init_pool() -> asyncpg.Pool:
    global _pool
    if _pool is None:
        s = get_settings()
        dsn = _effective_dsn(s.database_url.get_secret_value())
        if not dsn:
            raise RuntimeError("DATABASE_URL is not configured")
        is_serverless = bool(os.environ.get("VERCEL"))
        min_size = 0 if is_serverless else s.db_pool_min
        max_size = min(s.db_pool_max, 2) if is_serverless else s.db_pool_max
        _pool = await asyncpg.create_pool(
            dsn, min_size=min_size, max_size=max_size,
            ssl=ssl_context(), init=_init_conn, command_timeout=30, timeout=20,
            max_inactive_connection_lifetime=30.0 if is_serverless else 300.0,
            statement_cache_size=0,  # required behind PgBouncer/Supavisor transaction poolers
        )
        log.info("database pool ready (serverless=%s, min=%d, max=%d)", is_serverless, min_size, max_size)
    return _pool


async def close_pool() -> None:
    global _pool
    if _pool is not None:
        await _pool.close()
        _pool = None


def pool() -> asyncpg.Pool:
    if _pool is None:
        raise RuntimeError("database pool not initialised")
    return _pool


async def ensure_pool() -> asyncpg.Pool:
    if _pool is None:
        return await init_pool()
    return _pool


@asynccontextmanager
async def transaction() -> AsyncIterator[asyncpg.Connection]:
    p = await ensure_pool()
    async with p.acquire() as conn:
        async with conn.transaction():
            yield conn


async def fetch(sql: str, *args: Any) -> list[asyncpg.Record]:
    p = await ensure_pool()
    async with p.acquire() as conn:
        return await conn.fetch(sql, *args)


async def fetchrow(sql: str, *args: Any) -> asyncpg.Record | None:
    p = await ensure_pool()
    async with p.acquire() as conn:
        return await conn.fetchrow(sql, *args)


async def fetchval(sql: str, *args: Any) -> Any:
    p = await ensure_pool()
    async with p.acquire() as conn:
        return await conn.fetchval(sql, *args)


async def execute(sql: str, *args: Any) -> str:
    p = await ensure_pool()
    async with p.acquire() as conn:
        return await conn.execute(sql, *args)
