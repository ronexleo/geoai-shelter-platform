"""Append-only audit logging for administrative and verification actions."""
from __future__ import annotations

from typing import Any

from app.database import db


async def record_audit(
    *,
    actor: dict[str, Any] | None,
    action: str,
    entity_type: str,
    entity_id: str | int | None,
    before_state: dict[str, Any] | None = None,
    after_state: dict[str, Any] | None = None,
    ip_address: str | None = None,
    conn=None,
) -> None:
    sql = """
        INSERT INTO audit_log (actor_id, actor_email, action, entity_type, entity_id, before_state, after_state, ip_address)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
    """
    params = (
        actor["user_id"] if actor else None,
        actor["email"] if actor else None,
        action,
        entity_type,
        str(entity_id) if entity_id is not None else None,
        before_state,
        after_state,
        ip_address,
    )
    if conn is not None:
        await conn.execute(sql, *params)
    else:
        await db.execute(sql, *params)
