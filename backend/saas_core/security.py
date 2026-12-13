from __future__ import annotations

import re

from datetime import datetime, timedelta, timezone
from typing import Any

import bcrypt
import jwt
from fastapi import Depends, HTTPException, Request, status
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
    session_id: str | None = None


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
    session_id: str | None = None,
) -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "sub": user_id,
        "club_id": club_id,
        "role": role,
        "scope": "club",
        "type": "access",
        "session_id": session_id,
        "iat": now,
        "exp": now + timedelta(minutes=settings.access_token_minutes),
    }
    return jwt.encode(payload, settings.jwt_secret, algorithm=settings.jwt_algorithm)


async def bind_tenant_database(
    request: Request,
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

    session_id = payload.get("session_id")
    if session_id is not None:
        session = await get_platform_db().device_sessions.find_one(
            {"session_id": session_id, "club_id": club_id, "user_id": user_id, "status": "active"},
            {"_id": 0, "session_id": 1},
        )
        if not session:
            raise HTTPException(status_code=401, detail="This device session has been signed out. Please log in again.")

    try:
        tenant_db = await get_database_for_club(club_id)
    except LookupError:
        raise HTTPException(status_code=401, detail="Club account not found")
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc))

    club_record = await get_platform_db().clubs.find_one(
        {"_id": club_id},
        {
            "_id": 0,
            "timezone": 1,
            "bookings_enabled": 1,
            "memberships_enabled": 1,
            "credit_management_enabled": 1,
        },
    ) or {}

    # Missing flags mean enabled for backward compatibility with existing clubs.
    module_access = {
        "bookings": club_record.get("bookings_enabled", True) is not False,
        "memberships": club_record.get("memberships_enabled", True) is not False,
        "credit_management": club_record.get("credit_management_enabled", True) is not False,
    }
    path = request.url.path.rstrip("/") or "/"

    def require_module(module_key: str) -> None:
        if not module_access[module_key]:
            label = {
                "bookings": "Bookings",
                "memberships": "Memberships",
                "credit_management": "Credit Management",
            }[module_key]
            raise HTTPException(
                status_code=403,
                detail=f"{label} module is disabled for this club.",
            )

    # Explicit route groups only. Shared session routes remain available.
    if path in {"/api/booking-games", "/api/bookings"} or path.startswith("/api/bookings/") or path == "/api/ps5-bookings" or path.startswith("/api/ps5-bookings/"):
        require_module("bookings")
    elif path == "/api/memberships" or path.startswith("/api/membership-admin/"):
        require_module("memberships")
    elif path == "/api/credit" or path.startswith("/api/credit/") or path.endswith("/end-to-credit"):
        require_module("credit_management")
    elif path.endswith("/continue-normal"):
        require_module("memberships")

    # Session detail/actions are shared routes. If a specific session is
    # tied to a disabled module, deny access to that session without blocking
    # ordinary sessions in the same club.
    if path.startswith("/api/sessions/"):
        session_match = re.fullmatch(r"/api/sessions/([^/]+)(?:/.*)?", path)
        if session_match:
            linked_session_id = session_match.group(1)
            linked_session = await tenant_db.sessions.find_one(
                {"id": linked_session_id},
                {"_id": 0, "billing_type": 1, "membership_id": 1, "booking_id": 1, "ps5_booking_id": 1},
            )
            if linked_session:
                if (
                    not module_access["memberships"]
                    and (
                        linked_session.get("billing_type") == "membership"
                        or linked_session.get("membership_id")
                    )
                ):
                    require_module("memberships")
                if (
                    not module_access["bookings"]
                    and (
                        linked_session.get("booking_id")
                        or linked_session.get("ps5_booking_id")
                    )
                ):
                    require_module("bookings")

    # Session actions can optionally invoke a module without being module-only
    # routes. Inspect JSON bodies and enforce only when that module is used.
    if (
        path.startswith("/api/sessions/")
        or path == "/api/sessions/start"
        or (path.startswith("/api/food-orders/") and path.endswith("/start-table"))
    ):
        content_type = request.headers.get("content-type", "")
        if "application/json" in content_type:
            try:
                payload_body = await request.json()
            except Exception:
                payload_body = {}
            if isinstance(payload_body, dict):
                billing_type = str(payload_body.get("billing_type") or payload_body.get("payment_type") or "").lower()
                if (
                    payload_body.get("membership_id")
                    or payload_body.get("membershipId")
                    or billing_type == "membership"
                    or payload_body.get("use_membership") is True
                ):
                    require_module("memberships")
                if (
                    payload_body.get("booking_id")
                    or payload_body.get("ps5_booking_id")
                    or payload_body.get("reservation_id")
                    or payload_body.get("linked_booking_id")
                ):
                    require_module("bookings")
                if (
                    payload_body.get("credit_customer_id")
                    or payload_body.get("customer_credit_id")
                    or str(payload_body.get("billing_method") or "").lower() == "credit"
                ):
                    require_module("credit_management")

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
            session_id=session_id,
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
