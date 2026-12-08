from __future__ import annotations

import re
import uuid
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pymongo.errors import DuplicateKeyError

from .database import get_client, get_platform_db
from .schemas import CreateClubRequest
from .security import hash_password

SLUG_RE = re.compile(r"[^a-z0-9]+")


def make_club_id() -> str:
    return f"club_{uuid.uuid4().hex}"


def make_database_name() -> str:
    # Never derive a database name from user input.
    return f"cueops_club_{uuid.uuid4().hex}"


def make_slug(name: str) -> str:
    slug = SLUG_RE.sub("-", name.lower()).strip("-")
    return slug[:48] or f"club-{uuid.uuid4().hex[:8]}"


async def ensure_platform_indexes() -> None:
    platform = get_platform_db()
    await platform.clubs.create_index("slug", unique=True, name="uq_club_slug")
    await platform.clubs.create_index("database_name", unique=True, name="uq_club_database")
    await platform.login_identities.create_index(
        [("club_id", 1), ("email_normalized", 1)],
        unique=True,
        name="uq_login_email_per_club",
    )
    await platform.login_identities.create_index(
        [("email_normalized", 1)],
        name="idx_login_email_lookup",
    )
    await platform.login_identities.create_index(
        [("club_id", 1), ("user_id", 1)],
        unique=True,
        name="uq_login_identity_user",
    )
    await platform.subscriptions.create_index("club_id", unique=True, name="uq_subscription_club")


async def create_club(request: CreateClubRequest) -> dict:
    """Provision one isolated club database and its first club administrator.

    Email addresses are unique within a club, not globally. If an email is
    registered at multiple clubs, login must request a club code to disambiguate.
    """
    try:
        ZoneInfo(request.timezone)
    except ZoneInfoNotFoundError:
        raise ValueError("Unknown IANA timezone")

    platform = get_platform_db()
    club_id = make_club_id()
    database_name = make_database_name()
    slug = make_slug(request.club_name)
    now = datetime.now(timezone.utc)
    trial_ends_at = now + timedelta(days=request.trial_days)

    # Reserve a unique slug; append a short ID suffix if a name is already used.
    existing_slug = await platform.clubs.find_one({"slug": slug}, {"_id": 1})
    if existing_slug:
        slug = f"{slug}-{club_id[-8:]}"

    club_record = {
        "_id": club_id,
        "name": request.club_name,
        "slug": slug,
        "database_name": database_name,
        "status": "active",
        "subscription_status": "trial",
        "timezone": request.timezone,
        "owner_name": request.owner_name,
        "owner_email": str(request.owner_email).lower(),
        "created_at": now,
        "updated_at": now,
    }

    user_id = str(uuid.uuid4())
    owner_email = str(request.owner_email).strip().lower()
    tenant_db = get_client()[database_name]
    tenant_user = {
        "id": user_id,
        "name": request.owner_name,
        "email": owner_email,
        "password_hash": hash_password(request.owner_password),
        # Keep the legacy app's club-level admin role during the migration.
        "role": "admin",
        "permissions": {},
        "status": "active",
        "created_at": now.isoformat(),
    }

    try:
        await platform.clubs.insert_one(club_record)
        await tenant_db.users.insert_one(tenant_user)
        # Reuse the existing app's idempotent index/default setup, but run it
        # against this newly provisioned tenant database only.
        from main import initialize_saas_tenant_database
        await initialize_saas_tenant_database(tenant_db)
        await tenant_db.settings.update_one(
            {"key": "saas_club_metadata"},
            {"$set": {
                "key": "saas_club_metadata",
                "club_id": club_id,
                "club_name": request.club_name,
                "timezone": request.timezone,
                "created_at": now.isoformat(),
            }},
            upsert=True,
        )
        await platform.login_identities.insert_one({
            "club_id": club_id,
            "database_name": database_name,
            "user_id": user_id,
            "email_normalized": owner_email,
            "role": "club_admin",
            "status": "active",
            "created_at": now,
        })
        await platform.subscriptions.insert_one({
            "club_id": club_id,
            "plan": "trial",
            "status": "trial",
            "starts_at": now,
            "ends_at": trial_ends_at,
            "trial_days": request.trial_days,
            "created_at": now,
            "updated_at": now,
        })
    except Exception:
        # Best-effort rollback: never leave a half-created trial silently active.
        await platform.login_identities.delete_many({"club_id": club_id})
        await platform.subscriptions.delete_many({"club_id": club_id})
        await platform.clubs.delete_one({"_id": club_id})
        await get_client().drop_database(database_name)
        raise

    return {
        "club_id": club_id,
        "club_name": request.club_name,
        "club_code": slug,
        "database_name": database_name,
        "owner_email": owner_email,
        "role": "club_admin",
        "status": "active",
        "subscription_status": "trial",
        "trial_starts_at": now,
        "trial_ends_at": trial_ends_at,
    }
