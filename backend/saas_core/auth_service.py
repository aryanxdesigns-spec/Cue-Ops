from __future__ import annotations

from datetime import datetime, timedelta, timezone

import jwt
import uuid
from fastapi import HTTPException, status

from .config import SaaSSettings
from .database import get_database_for_club, get_platform_db
from .security import create_access_token, verify_password


async def authenticate_club_user(
    *,
    email: str,
    password: str,
    club_code: str | None,
    settings: SaaSSettings,
    device_id: str | None = None,
    device_name: str | None = None,
    user_agent: str | None = None,
) -> dict:
    """Authenticate a club user without trusting a browser-supplied DB name."""
    normalized_email = email.strip().lower()
    platform = get_platform_db()

    identities = await platform.login_identities.find(
        {"email_normalized": normalized_email, "status": "active"},
        {"_id": 0, "club_id": 1, "user_id": 1, "database_name": 1},
    ).to_list(20)

    if not identities:
        raise HTTPException(status_code=401, detail="Invalid email or password")

    if club_code:
        club = await platform.clubs.find_one(
            {"slug": club_code.strip().lower()},
            {"_id": 1, "database_name": 1},
        )
        if not club:
            raise HTTPException(status_code=401, detail="Invalid email, password or club code")
        identities = [item for item in identities if item["club_id"] == club["_id"]]
        if not identities:
            raise HTTPException(status_code=401, detail="Invalid email, password or club code")
    elif len(identities) > 1:
        raise HTTPException(
            status_code=409,
            detail="This email belongs to multiple clubs. Enter your club code to continue.",
        )

    identity = identities[0]
    try:
        tenant_db = await get_database_for_club(identity["club_id"])
    except LookupError:
        raise HTTPException(status_code=401, detail="Invalid email or password")
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc))

    user = await tenant_db.users.find_one(
        {"id": identity["user_id"], "email": normalized_email},
        {"_id": 0},
    )
    if (
        not user
        or user.get("status", "active") != "active"
        or not verify_password(password, user.get("password_hash", ""))
    ):
        raise HTTPException(status_code=401, detail="Invalid email or password")

    role = "club_admin" if user.get("role") == "admin" else "staff"
    club_record = await platform.clubs.find_one(
        {"_id": identity["club_id"]},
        {
            "_id": 0,
            "slug": 1,
            "name": 1,
            "bookings_enabled": 1,
            "memberships_enabled": 1,
            "credit_management_enabled": 1,
        },
    ) or {}

    # Module access is controlled by the platform-level club configuration.
    # Keep missing flags enabled for compatibility with older club records.
    module_access = {
        "bookings": club_record.get("bookings_enabled", True) is not False,
        "memberships": club_record.get("memberships_enabled", True) is not False,
        "credit_management": club_record.get("credit_management_enabled", True) is not False,
    }

    now = datetime.now(timezone.utc)
    session_id = uuid.uuid4().hex
    token_expires_at = now + timedelta(minutes=settings.access_token_minutes)
    await platform.device_sessions.insert_one({
        "session_id": session_id,
        "device_id": device_id or uuid.uuid4().hex,
        "club_id": identity["club_id"],
        "user_id": user["id"],
        "user_email": normalized_email,
        "device_name": (device_name or "Unknown device")[:160],
        "user_agent": (user_agent or "")[:500],
        "status": "active",
        "created_at": now,
        "last_seen_at": now,
        "last_activity_at": now,
        "expires_at": token_expires_at,
        "logged_out_at": None,
    })
    token = create_access_token(
        user_id=user["id"],
        club_id=identity["club_id"],
        role=role,
        settings=settings,
        session_id=session_id,
    )

    return {
        "access_token": token,
        "token_type": "bearer",
        "session_id": session_id,
        "user": {
            "id": user["id"],
            "name": user.get("name", ""),
            "email": user.get("email", normalized_email),
            # Retain legacy role naming in the club UI during migration.
            "role": user.get("role", "staff"),
            "permissions": user.get("permissions") or {},
            "module_access": module_access,
            "club_id": identity["club_id"],
            "club_code": club_record.get("slug"),
            "club": {"name": club_record.get("name"), "slug": club_record.get("slug")},
        },
    }


def create_platform_access_token(
    *,
    admin_id: str,
    email: str,
    settings: SaaSSettings,
) -> str:
    now = datetime.now(timezone.utc)
    return jwt.encode(
        {
            "sub": admin_id,
            "email": email,
            "role": "super_admin",
            "scope": "platform",
            "type": "access",
            "iat": now,
            "exp": now + timedelta(minutes=settings.access_token_minutes),
        },
        settings.jwt_secret,
        algorithm=settings.jwt_algorithm,
    )


async def authenticate_super_admin(
    *,
    email: str,
    password: str,
    settings: SaaSSettings,
) -> dict:
    platform = get_platform_db()
    admin = await platform.super_admins.find_one(
        {"email": email.strip().lower(), "status": "active"},
        {"_id": 0},
    )
    if not admin or not verify_password(password, admin.get("password_hash", "")):
        raise HTTPException(status_code=401, detail="Invalid email or password")

    return {
        "access_token": create_platform_access_token(
            admin_id=admin["id"],
            email=admin["email"],
            settings=settings,
        ),
        "token_type": "bearer",
        "user": {
            "id": admin["id"],
            "email": admin["email"],
            "name": admin.get("name", ""),
            "role": "super_admin",
        },
    }
