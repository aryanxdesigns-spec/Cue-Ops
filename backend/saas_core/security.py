from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

import bcrypt
import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel

from .config import SaaSSettings
from .database import get_database_for_club, get_platform_db, set_tenant_database, reset_tenant_database
from .tenant_context import set_current_timezone, reset_current_timezone

bearer = HTTPBearer(auto_error=False)


class AuthenticatedTenant(BaseModel):
    user_id: str
    club_id: str
    role: str
    database_name: str


def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")


def verify_password(password: str, password_hash: str) -> bool:
    try:
        return bcrypt.checkpw(password.encode("utf-8"), password_hash.encode("utf-8"))
    except (ValueError, TypeError):
        return False


def create_access_token(
    *,
    user_id: str,
    club_id: str,
    role: str,
    settings: SaaSSettings,
) -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "sub": user_id,
        "club_id": club_id,
        "role": role,
        "scope": "club",
        "type": "access",
        "iat": now,
        "exp": now + timedelta(minutes=settings.access_token_minutes),
    }
    return jwt.encode(payload, settings.jwt_secret, algorithm=settings.jwt_algorithm)


async def bind_tenant_database(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer),
):
    """Yield the tenant database for the full request dependency lifetime."""
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise HTTPException(status_code=401, detail="Authentication required")

    settings = SaaSSettings.from_env()
    try:
        payload = jwt.decode(
            credentials.credentials,
            settings.jwt_secret,
            algorithms=[settings.jwt_algorithm],
        )
    except jwt.PyJWTError:
        raise HTTPException(status_code=401, detail="Invalid or expired token")

    if payload.get("type") != "access" or payload.get("scope") != "club":
        raise HTTPException(status_code=403, detail="Club access token required")

    club_id, user_id = payload.get("club_id"), payload.get("sub")
    if not isinstance(club_id, str) or not isinstance(user_id, str):
        raise HTTPException(status_code=401, detail="Invalid token claims")

    try:
        tenant_db = await get_database_for_club(club_id)
    except LookupError:
        raise HTTPException(status_code=401, detail="Club account not found")
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc))

    club_record = await get_platform_db().clubs.find_one(
        {"_id": club_id}, {"_id": 0, "timezone": 1}
    )
    user = await tenant_db.users.find_one(
        {"id": user_id},
        {"_id": 0, "id": 1, "role": 1, "status": 1},
    )
    if not user or user.get("status", "active") != "active":
        raise HTTPException(status_code=401, detail="User account is inactive")

    timezone_token = set_current_timezone((club_record or {}).get("timezone") or "Asia/Kolkata")
    token = set_tenant_database(tenant_db)
    try:
        yield AuthenticatedTenant(
            user_id=user_id,
            club_id=club_id,
            role=user.get("role", "staff"),
            database_name=tenant_db.name,
        )
    finally:
        reset_tenant_database(token)
        reset_current_timezone(timezone_token)



async def require_platform_admin(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer),
):
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise HTTPException(status_code=401, detail="Platform authentication required")

    settings = SaaSSettings.from_env()
    try:
        payload = jwt.decode(
            credentials.credentials,
            settings.jwt_secret,
            algorithms=[settings.jwt_algorithm],
        )
    except jwt.PyJWTError:
        raise HTTPException(status_code=401, detail="Invalid or expired token")

    if payload.get("type") != "access" or payload.get("scope") != "platform":
        raise HTTPException(status_code=403, detail="Super Admin access required")

    admin_id = payload.get("sub")
    admin = await get_platform_db().super_admins.find_one(
        {"id": admin_id, "status": "active"},
        {"_id": 0, "id": 1, "email": 1, "name": 1},
    )
    if not admin:
        raise HTTPException(status_code=401, detail="Super Admin account is inactive")
    return admin
