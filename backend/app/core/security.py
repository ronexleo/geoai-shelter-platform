"""Authentication, JWT session handling, optional Firebase ID token verification, and RBAC."""
from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone
from typing import Any

import bcrypt
import jwt
from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.core.config import get_settings
from app.database import db

log = logging.getLogger(__name__)
bearer_scheme = HTTPBearer(auto_error=False)

ROLE_HIERARCHY = {
    "public": 0,
    "field_operator": 1,
    "verifier": 2,
    "admin": 3,
}


def hash_password(plain: str) -> str:
    return bcrypt.hashpw(plain.encode("utf-8"), bcrypt.gensalt(rounds=12)).decode("utf-8")


def verify_password(plain: str, hashed: str) -> bool:
    try:
        return bcrypt.checkpw(plain.encode("utf-8"), hashed.encode("utf-8"))
    except Exception:
        return False


def create_access_token(user_id: int, email: str, role: str, name: str) -> str:
    s = get_settings()
    secret = s.jwt_secret.get_secret_value()
    if not secret:
        raise RuntimeError("JWT_SECRET is not configured")
    now = datetime.now(timezone.utc)
    payload = {
        "sub": str(user_id),
        "email": email,
        "role": role,
        "name": name,
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(minutes=s.jwt_ttl_minutes)).timestamp()),
    }
    return jwt.encode(payload, secret, algorithm="HS256")


def decode_access_token(token: str) -> dict[str, Any]:
    s = get_settings()
    try:
        return jwt.decode(token, s.jwt_secret.get_secret_value(), algorithms=["HS256"])
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Token expired")
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token")


async def verify_firebase_id_token(id_token: str) -> dict[str, Any]:
    """Verify a Firebase Authentication ID token using Google's public certs via google-auth."""
    s = get_settings()
    if not s.firebase_project_id:
        raise HTTPException(status_code=status.HTTP_501_NOT_IMPLEMENTED, detail="Firebase authentication is not configured")
    try:
        from google.auth.transport import requests as google_requests
        from google.oauth2 import id_token as google_id_token

        claims = google_id_token.verify_firebase_token(
            id_token,
            google_requests.Request(),
            audience=s.firebase_project_id,
        )
        if not claims or not claims.get("sub"):
            raise ValueError("Missing subject claim")
        return claims
    except Exception as exc:
        log.warning("Firebase token verification failed: %s", type(exc).__name__)
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid Firebase ID token")


async def get_optional_user(
    creds: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
) -> dict[str, Any] | None:
    if creds is None:
        return None
    payload = decode_access_token(creds.credentials)
    user_id = int(payload["sub"])
    row = await db.fetchrow(
        "SELECT user_id, name, email, role, is_active FROM users WHERE user_id = $1",
        user_id,
    )
    if not row or not row["is_active"]:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User account inactive or missing")
    return dict(row)


async def get_current_user(user: dict[str, Any] | None = Depends(get_optional_user)) -> dict[str, Any]:
    if user is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required")
    return user


def require_role(min_role: str):
    min_level = ROLE_HIERARCHY[min_role]

    async def _dep(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
        if ROLE_HIERARCHY.get(user["role"], -1) < min_level:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Requires role '{min_role}' or higher",
            )
        return user

    return _dep


def validate_jwt_secret_strength() -> None:
    """Validate JWT_SECRET at startup so misconfigurations fail fast instead of at first login."""
    s = get_settings()
    secret = s.jwt_secret.get_secret_value()
    if len(secret) < 32:
        msg = "JWT_SECRET must be at least 32 characters long."
        if s.environment == "production":
            raise RuntimeError(msg)
        log.warning("Startup security check: %s (allowed in %s mode)", msg, s.environment)


def client_ip(request: Request) -> str:
    """Extract client IP safely without trusting arbitrary client-spoofed X-Forwarded-For headers."""
    host = (request.client.host if request.client else "unknown")[:64]
    # On Vercel edge/serverless, x-vercel-forwarded-for is overwritten by the platform edge
    vercel_ip = request.headers.get("x-vercel-forwarded-for")
    if vercel_ip:
        return vercel_ip.split(",")[0].strip()[:64]
    # Only trust X-Forwarded-For when the immediate peer is a local/private reverse proxy
    is_trusted_proxy = (
        host in ("127.0.0.1", "::1", "localhost")
        or host.startswith("10.")
        or host.startswith("192.168.")
        or host.startswith("172.")
    )
    if is_trusted_proxy:
        fwd = request.headers.get("x-forwarded-for")
        if fwd:
            return fwd.split(",")[0].strip()[:64]
    return host
