"""Authentication endpoints (local JWT + optional Firebase ID token exchange)."""
from __future__ import annotations

import time
from collections import defaultdict

from fastapi import APIRouter, Depends, HTTPException, Request, status

from app.core.config import get_settings
from app.core.security import (
    client_ip,
    create_access_token,
    get_current_user,
    hash_password,
    verify_firebase_id_token,
    verify_password,
)
from app.database import db
from app.schemas.api import FirebaseLoginRequest, LoginRequest, RegisterRequest, TokenResponse, UserOut

router = APIRouter(prefix="/api/auth", tags=["auth"])

# Per-IP sliding-window brute-force guard (5 attempts / 60s) for login & registration
_AUTH_ATTEMPTS: dict[str, list[float]] = defaultdict(list)
_AUTH_LIMIT = 5
_AUTH_WINDOW_SEC = 60.0


def _enforce_auth_rate_limit(request: Request, action: str) -> None:
    if get_settings().environment == "test":
        return
    key = f"{action}:{client_ip(request)}"
    now = time.monotonic()
    recent = [t for t in _AUTH_ATTEMPTS[key] if now - t < _AUTH_WINDOW_SEC]
    if len(recent) >= _AUTH_LIMIT:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many authentication attempts. Please wait 1 minute and try again.",
        )
    recent.append(now)
    _AUTH_ATTEMPTS[key] = recent


@router.post("/register", response_model=TokenResponse, status_code=status.HTTP_201_CREATED)
async def register(body: RegisterRequest, request: Request):
    _enforce_auth_rate_limit(request, "register")
    if not get_settings().allow_local_signup:
        raise HTTPException(status_code=403, detail="Public registration is disabled")

    existing = await db.fetchval("SELECT 1 FROM users WHERE lower(email) = lower($1)", body.email)
    if existing:
        raise HTTPException(status_code=409, detail="Email is already registered")

    row = await db.fetchrow(
        """
        INSERT INTO users (name, email, authentication_id, password_hash, role)
        VALUES ($1, $2, $3, $4, 'public')
        RETURNING user_id, name, email, role, created_at
        """,
        body.name.strip(),
        body.email.lower(),
        f"local:{body.email.lower()}",
        hash_password(body.password),
    )
    token = create_access_token(row["user_id"], row["email"], row["role"], row["name"])
    return TokenResponse(access_token=token, user=UserOut(**dict(row)))


@router.post("/login", response_model=TokenResponse)
async def login(body: LoginRequest, request: Request):
    _enforce_auth_rate_limit(request, "login")
    row = await db.fetchrow(
        "SELECT user_id, name, email, role, password_hash, is_active, created_at FROM users WHERE lower(email) = lower($1)",
        body.email,
    )
    if not row or not row["is_active"] or not row["password_hash"] or not verify_password(body.password, row["password_hash"]):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid email or password")

    token = create_access_token(row["user_id"], row["email"], row["role"], row["name"])
    return TokenResponse(
        access_token=token,
        user=UserOut(
            user_id=row["user_id"],
            name=row["name"],
            email=row["email"],
            role=row["role"],
            created_at=row["created_at"],
        ),
    )


@router.post("/firebase", response_model=TokenResponse)
async def firebase_login(body: FirebaseLoginRequest):
    claims = await verify_firebase_id_token(body.id_token)
    uid = claims["sub"]
    email = (claims.get("email") or f"{uid}@firebase.local").lower()
    name = claims.get("name") or email.split("@")[0]

    row = await db.fetchrow(
        "SELECT user_id, name, email, role, is_active, created_at FROM users WHERE authentication_id = $1 OR lower(email) = $2",
        uid,
        email,
    )
    if not row:
        row = await db.fetchrow(
            """
            INSERT INTO users (name, email, authentication_id, role)
            VALUES ($1, $2, $3, 'public')
            RETURNING user_id, name, email, role, is_active, created_at
            """,
            name, email, uid,
        )
    if not row["is_active"]:
        raise HTTPException(status_code=403, detail="Account disabled")

    token = create_access_token(row["user_id"], row["email"], row["role"], row["name"])
    return TokenResponse(
        access_token=token,
        user=UserOut(
            user_id=row["user_id"],
            name=row["name"],
            email=row["email"],
            role=row["role"],
            created_at=row["created_at"],
        ),
    )


@router.get("/me", response_model=UserOut)
async def me(user=Depends(get_current_user)):
    return UserOut(**user)
