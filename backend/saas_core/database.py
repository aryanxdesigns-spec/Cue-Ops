from __future__ import annotations

import re
from datetime import datetime, timezone
from contextvars import ContextVar, Token
from typing import Optional

from motor.motor_asyncio import AsyncIOMotorClient, AsyncIOMotorDatabase

from .config import SaaSSettings

CLUB_DATABASE_PREFIX = "club_"
_CLUB_DATABASE_RE = re.compile(r"^club_[a-f0-9]{32}$")

_client: Optional[AsyncIOMotorClient] = None
_platform_db: Optional[AsyncIOMotorDatabase] = None
_tenant_db_var: ContextVar[Optional[AsyncIOMotorDatabase]] = ContextVar(
    "cueops_tenant_database", default=None
)


def initialize_database(settings: SaaSSettings) -> None:
    """Initialize the NEW SaaS cluster connection, never the legacy cluster."""
    global _client, _platform_db
    if _client is not None:
        raise RuntimeError("SaaS database has already been initialized")
    _client = AsyncIOMotorClient(
        settings.mongo_url,
        serverSelectionTimeoutMS=10000,
        tz_aware=True,
        appname="CueOps-SaaS",
    )
    _platform_db = _client[settings.platform_db_name]


def get_platform_db() -> AsyncIOMotorDatabase:
    if _platform_db is None:
        raise RuntimeError("SaaS database is not initialized")
    return _platform_db


def get_client() -> AsyncIOMotorClient:
    if _client is None:
        raise RuntimeError("SaaS database is not initialized")
    return _client


def set_tenant_database(database: AsyncIOMotorDatabase) -> Token:
    return _tenant_db_var.set(database)


def reset_tenant_database(token: Token) -> None:
    _tenant_db_var.reset(token)


def get_current_tenant_database() -> AsyncIOMotorDatabase:
    database = _tenant_db_var.get()
    if database is None:
        raise RuntimeError("No tenant database is bound to this request/task")
    return database


class TenantMongoClientProxy:
    """Lazy proxy to the new SaaS Mongo client for session/transaction APIs."""

    def __getattr__(self, name: str):
        return getattr(get_client(), name)


class TenantDatabaseProxy:
    """Compatibility proxy for migrating legacy `db.collection` calls safely.

    The request dependency must bind a verified tenant database before a route
    or helper accesses this proxy. It intentionally has no default database.
    """

    def __getattr__(self, collection_name: str):
        return getattr(get_current_tenant_database(), collection_name)


async def get_database_for_club(club_id: str) -> AsyncIOMotorDatabase:
    """Resolve a tenant DB from the trusted platform registry, not client input."""
    platform_db = get_platform_db()
    club = await platform_db.clubs.find_one(
        {"_id": club_id},
        {"_id": 1, "database_name": 1, "status": 1, "subscription_status": 1},
    )
    if not club:
        raise LookupError("Club account was not found")

    database_name = club.get("database_name", "")
    if not _CLUB_DATABASE_RE.fullmatch(database_name):
        raise RuntimeError("Club registry contains an invalid database name")

    if club.get("status") != "active":
        raise PermissionError("Club account is not active")

    subscription = await platform_db.subscriptions.find_one(
        {"club_id": club_id},
        {"_id": 0, "status": 1, "plan": 1, "ends_at": 1},
    )
    if not subscription:
        raise PermissionError("Club subscription does not permit application access")

    is_lifetime = subscription.get("status") == "lifetime" or subscription.get("plan") == "lifetime"
    if not is_lifetime and subscription.get("status") not in {"trial", "active", "grace"}:
        raise PermissionError("Club subscription does not permit application access")

    ends_at = subscription.get("ends_at")
    if ends_at is not None and isinstance(ends_at, datetime) and ends_at.tzinfo is None:
        # MongoDB commonly returns naive UTC datetimes unless tz_aware is enabled.
        ends_at = ends_at.replace(tzinfo=timezone.utc)
    elif ends_at is not None and isinstance(ends_at, datetime):
        ends_at = ends_at.astimezone(timezone.utc)

    now = datetime.now(timezone.utc)
    if not is_lifetime and (not ends_at or ends_at <= now):
        await platform_db.subscriptions.update_one(
            {"club_id": club_id},
            {"$set": {"status": "expired"}},
        )
        await platform_db.clubs.update_one(
            {"_id": club_id},
            {"$set": {"subscription_status": "expired"}},
        )
        raise PermissionError("Club subscription has expired")

    return get_client()[database_name]


async def get_active_tenant_databases():
    """Return active, non-expired tenant DBs for SaaS background workers."""
    platform = get_platform_db()
    now = datetime.now(timezone.utc)
    clubs = await platform.clubs.find(
        {"status": "active"},
        {"_id": 1, "database_name": 1, "timezone": 1},
    ).to_list(5000)
    subscriptions = await platform.subscriptions.find(
        {
            "$or": [
                {"status": {"$in": ["trial", "active", "grace"]}, "ends_at": {"$gt": now}},
                {"status": "lifetime"},
                {"plan": "lifetime"},
            ]
        },
        {"_id": 0, "club_id": 1},
    ).to_list(5000)
    eligible_club_ids = {item.get("club_id") for item in subscriptions}
    tenants = []
    for club in clubs:
        club_id = club.get("_id")
        database_name = club.get("database_name", "")
        if (
            isinstance(club_id, str)
            and club_id in eligible_club_ids
            and _CLUB_DATABASE_RE.fullmatch(database_name)
        ):
            tenants.append((
                club_id,
                get_client()[database_name],
                club.get("timezone") or "Asia/Kolkata",
            ))
    return tenants


async def close_database() -> None:
    global _client, _platform_db
    if _client is not None:
        _client.close()
    _client = None
    _platform_db = None
