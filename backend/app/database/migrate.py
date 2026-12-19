"""Minimal, transparent SQL migration runner.

Usage:  python -m app.database.migrate          # apply pending migrations
        python -m app.database.migrate --status # list applied / pending

Migrations are plain .sql files in ./migrations applied in lexical order, each inside a
transaction, and recorded in schema_migrations with a checksum so edited files are detected.
The same files can be applied to Cloud SQL, Supabase or a local PostGIS container.
"""
from __future__ import annotations

import asyncio
import hashlib
import sys
from pathlib import Path

from app.database.db import connect_raw

MIGRATIONS_DIR = Path(__file__).parent / "migrations"


async def migrate(status_only: bool = False) -> list[str]:
    conn = await connect_raw()
    applied_now: list[str] = []
    try:
        await conn.execute("""CREATE TABLE IF NOT EXISTS schema_migrations (
            version TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())""")
        rows = {r["version"]: r["checksum"] for r in await conn.fetch("SELECT version, checksum FROM schema_migrations")}
        for f in sorted(MIGRATIONS_DIR.glob("*.sql")):
            sql = f.read_text(encoding="utf-8")
            checksum = hashlib.sha256(sql.encode()).hexdigest()
            if f.name in rows:
                if rows[f.name] != checksum:
                    print(f"WARNING {f.name} changed after being applied (checksum mismatch)")
                elif status_only:
                    print(f"applied  {f.name}")
                continue
            if status_only:
                print(f"pending  {f.name}")
                continue
            async with conn.transaction():
                await conn.execute(sql)
                await conn.execute("INSERT INTO schema_migrations(version, checksum) VALUES ($1, $2)", f.name, checksum)
            print(f"applied  {f.name}")
            applied_now.append(f.name)
    finally:
        await conn.close()
    return applied_now


if __name__ == "__main__":
    asyncio.run(migrate(status_only="--status" in sys.argv))
