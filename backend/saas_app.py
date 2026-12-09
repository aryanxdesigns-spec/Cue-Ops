from __future__ import annotations
from pathlib import Path
from dotenv import load_dotenv
from fastapi import Body, Depends, FastAPI, HTTPException, status

load_dotenv(Path(__file__).resolve().parent / ".env.saas")
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
import os

from fastapi import Depends, FastAPI, HTTPException, status
from fastapi.middleware.cors import CORSMiddleware

from saas_core.auth_service import authenticate_club_user, authenticate_super_admin
from saas_core.config import SaaSSettings
from saas_core.database import (
    close_database,
    get_platform_db,
    get_client,
    initialize_database,
)
from saas_core.provisioning import create_club, ensure_platform_indexes
from saas_core.schemas import (
    ClubLoginRequest,
    CreateClubRequest,
    ExtendTrialRequest,
    SuperAdminLoginRequest,
    ClubStatusUpdate,
    UpdateClubRequest,
)
from saas_core.security import bind_tenant_database, require_platform_admin, hash_password

# Import the existing club API only in isolated SaaS mode. main.py then uses
# TenantDatabaseProxy and cannot create a connection to the legacy production DB.
os.environ["CUEOPS_SAAS_MODE"] = "1"
import main as legacy_club_api


@asynccontextmanager
async def lifespan(app: FastAPI):
    settings = SaaSSettings.from_env()
    initialize_database(settings)
    try:
        await ensure_platform_indexes()
        app.state.saas_settings = settings
        await legacy_club_api.start_saas_background_workers()
        yield
    finally:
        await legacy_club_api.stop_saas_background_workers()
        await close_database()


app = FastAPI(
    title="CueOps SaaS API",
    version="0.1.0",
    description="New multi-tenant CueOps platform API. Independent from the legacy production deployment.",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        origin.strip().rstrip("/")
        for origin in os.getenv("SAAS_ALLOWED_ORIGINS", "").split(",")
        if origin.strip()
    ],
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)


@app.middleware("http")
async def add_security_headers(request, call_next):
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    response.headers.setdefault("X-Frame-Options", "DENY")
    return response


@app.get("/health")
async def health():
    try:
        await get_client().admin.command("ping")
    except Exception as exc:
        raise HTTPException(status_code=503, detail="SaaS database is unavailable") from exc
    return {"ok": True, "service": "cueops-saas-api", "database": "connected"}


@app.post("/api/auth/club-login")
async def club_login(body: ClubLoginRequest):
    settings = app.state.saas_settings
    return await authenticate_club_user(
        email=str(body.email),
        password=body.password,
        club_code=body.club_code,
        settings=settings,
    )


@app.post("/api/auth/super-admin/login")
async def super_admin_login(body: SuperAdminLoginRequest):
    return await authenticate_super_admin(
        email=str(body.email),
        password=body.password,
        settings=app.state.saas_settings,
    )


@app.post("/api/super-admin/clubs", status_code=status.HTTP_201_CREATED)
async def super_admin_create_club(
    body: CreateClubRequest,
    admin=Depends(require_platform_admin),
):
    try:
        result = await create_club(body)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    return result


@app.get("/api/super-admin/clubs")
async def super_admin_list_clubs(admin=Depends(require_platform_admin)):
    platform = get_platform_db()
    clubs = await platform.clubs.find(
        {},
        {
            "_id": 1,
            "name": 1,
            "slug": 1,
            "status": 1,
            "subscription_status": 1,
            "owner_name": 1,
            "owner_email": 1,
            "created_at": 1,
            "database_name": 1,
        },
    ).sort("created_at", -1).to_list(1000)

    subscriptions = await platform.subscriptions.find(
        {}, {"_id": 0, "club_id": 1, "plan": 1, "status": 1, "starts_at": 1, "ends_at": 1}
    ).to_list(2000)
    subscription_by_club = {item["club_id"]: item for item in subscriptions}

    result = []
    for club in clubs:
        club_id = club.pop("_id")
        subscription = subscription_by_club.get(club_id, {})
        result.append({
            "club_id": club_id,
            "club_name": club.get("name"),
            "club_code": club.get("slug"),
            "status": club.get("status"),
            "subscription_status": club.get("subscription_status"),
            "owner_name": club.get("owner_name"),
            "owner_email": club.get("owner_email"),
            "created_at": club.get("created_at"),
            "plan": subscription.get("plan"),
            "trial_starts_at": subscription.get("starts_at"),
            "trial_ends_at": subscription.get("ends_at"),
        })
    return result


@app.patch("/api/super-admin/clubs/{club_id}")
async def super_admin_update_club(
    club_id: str,
    body: UpdateClubRequest,
    admin=Depends(require_platform_admin),
):
    platform = get_platform_db()
    club = await platform.clubs.find_one({"_id": club_id})
    if not club:
        raise HTTPException(status_code=404, detail="Club not found")

    database_name = club.get("database_name")
    if not database_name:
        raise HTTPException(status_code=500, detail="Club database is not configured")

    owner_identity = await platform.login_identities.find_one(
        {"club_id": club_id, "role": "club_admin"},
        {"_id": 0, "user_id": 1},
    )
    if not owner_identity:
        raise HTTPException(status_code=404, detail="Club owner login identity was not found")

    user_id = owner_identity["user_id"]
    normalized_email = str(body.owner_email).strip().lower()
    duplicate_email = await platform.login_identities.find_one(
        {
            "club_id": club_id,
            "email_normalized": normalized_email,
            "user_id": {"$ne": user_id},
        },
        {"_id": 1},
    )
    if duplicate_email:
        raise HTTPException(status_code=409, detail="This email is already used by another user in this club")

    tenant_db = get_client()[database_name]
    owner_user = await tenant_db.users.find_one({"id": user_id}, {"_id": 0, "id": 1})
    if not owner_user:
        raise HTTPException(status_code=404, detail="Club owner account was not found")

    now = datetime.now(timezone.utc)
    user_updates = {"name": body.owner_name, "email": normalized_email}
    if body.owner_password:
        user_updates["password_hash"] = hash_password(body.owner_password)

    await tenant_db.users.update_one({"id": user_id}, {"$set": user_updates})
    await platform.login_identities.update_one(
        {"club_id": club_id, "user_id": user_id},
        {"$set": {"email_normalized": normalized_email, "updated_at": now}},
    )
    await platform.clubs.update_one(
        {"_id": club_id},
        {"$set": {
            "name": body.club_name,
            "owner_name": body.owner_name,
            "owner_email": normalized_email,
            "updated_at": now,
        }},
    )
    await tenant_db.settings.update_one(
        {"key": "saas_club_metadata", "club_id": club_id},
        {"$set": {"club_name": body.club_name, "updated_at": now.isoformat()}},
    )

    return {
        "ok": True,
        "club_id": club_id,
        "club_name": body.club_name,
        "owner_name": body.owner_name,
        "owner_email": normalized_email,
        "password_updated": bool(body.owner_password),
    }


@app.patch("/api/super-admin/clubs/{club_id}/status")
async def super_admin_update_club_status(
    club_id: str,
    body: ClubStatusUpdate,
    admin=Depends(require_platform_admin),
):
    platform = get_platform_db()
    result = await platform.clubs.update_one(
        {"_id": club_id},
        {"$set": {"status": body.status, "updated_at": datetime.now(timezone.utc)}},
    )
    if result.matched_count == 0:
        raise HTTPException(status_code=404, detail="Club not found")
    return {"ok": True, "club_id": club_id, "status": body.status}


@app.post("/api/super-admin/clubs/{club_id}/extend-trial")
async def super_admin_extend_trial(
    club_id: str,
    body: ExtendTrialRequest,
    admin=Depends(require_platform_admin),
):
    platform = get_platform_db()
    subscription = await platform.subscriptions.find_one({"club_id": club_id})
    if not subscription:
        raise HTTPException(status_code=404, detail="Subscription not found")

    now = datetime.now(timezone.utc)
    current_end = subscription.get("ends_at")
    if current_end and current_end > now:
        new_end = current_end + timedelta(days=body.additional_days)
    else:
        new_end = now + timedelta(days=body.additional_days)

    await platform.subscriptions.update_one(
        {"club_id": club_id},
        {"$set": {
            "status": "trial",
            "plan": "trial",
            "ends_at": new_end,
            "updated_at": now,
        }},
    )
    await platform.clubs.update_one(
        {"_id": club_id},
        {"$set": {
            "status": "active",
            "subscription_status": "trial",
            "updated_at": now,
        }},
    )
    return {"ok": True, "club_id": club_id, "trial_ends_at": new_end}


@app.post("/api/super-admin/clubs/{club_id}/reduce-trial")
async def super_admin_reduce_trial(
    club_id: str,
    body: dict = Body(...),
    admin=Depends(require_platform_admin),
):
    days = body.get("days")

    if isinstance(days, bool) or not isinstance(days, int) or days < 1 or days > 365:
        raise HTTPException(
            status_code=400,
            detail="Days must be a whole number between 1 and 365",
        )

    platform = get_platform_db()

    subscription = await platform.subscriptions.find_one({
        "club_id": club_id
    })

    if not subscription:
        raise HTTPException(
            status_code=404,
            detail="Subscription not found",
        )

    if subscription.get("status") != "trial":
        raise HTTPException(
            status_code=400,
            detail="Only trial subscriptions can be reduced",
        )

    now = datetime.now(timezone.utc)
    current_end = subscription.get("ends_at")

    if not current_end:
        raise HTTPException(
            status_code=400,
            detail="Trial end date not found",
        )

    # MongoDB may return a naive UTC datetime.
    if current_end.tzinfo is None:
        current_end = current_end.replace(tzinfo=timezone.utc)

    new_end = current_end - timedelta(days=days)

    if new_end <= now:
        raise HTTPException(
            status_code=400,
            detail="Cannot reduce the trial beyond its remaining time",
        )

    await platform.subscriptions.update_one(
        {"club_id": club_id},
        {
            "$set": {
                "ends_at": new_end,
                "updated_at": now,
            }
        },
    )

    return {
        "ok": True,
        "club_id": club_id,
        "days_reduced": days,
        "trial_ends_at": new_end,
    }


@app.get("/api/club/me")
async def club_me(context=Depends(bind_tenant_database)):
    platform = get_platform_db()
    club = await platform.clubs.find_one(
        {"_id": context.club_id},
        {"_id": 0, "name": 1, "slug": 1, "timezone": 1, "status": 1, "subscription_status": 1},
    )
    tenant_db = legacy_club_api.db
    user = await tenant_db.users.find_one(
        {"id": context.user_id},
        {"_id": 0, "id": 1, "name": 1, "email": 1, "role": 1, "permissions": 1},
    )
    if not user:
        raise HTTPException(status_code=401, detail="User account is inactive")
    return {
        **user,
        "user_id": context.user_id,
        "club_id": context.club_id,
        "role": user.get("role", "staff"),
        "permissions": user.get("permissions") or {},
        "database_name": context.database_name,
        "club": club,
        "club_name": (club or {}).get("name"),
    }

# Reuse the existing club-management business routes while forcing every
# mounted route through verified tenant authentication. Public legacy login,
# password-reset, WebSocket, and global club-info routes are deliberately
# excluded until they receive SaaS-specific implementations.
_SAAS_EXCLUDED_LEGACY_PATHS = {
    "/api/auth/login",
    "/api/auth/forgot-password",
    "/api/auth/reset-password",
    "/api/ws/alerts",
    "/api/club",
    "/api/",
}
legacy_club_api.api.routes = [
    route
    for route in legacy_club_api.api.routes
    if getattr(route, "path", None) not in _SAAS_EXCLUDED_LEGACY_PATHS
]
app.include_router(
    legacy_club_api.api,
    dependencies=[Depends(bind_tenant_database)],
)



# WebSocket authentication is handled inside the tenant-aware endpoint itself.
# Keep it separate from the HTTP router-level dependency so the browser can
# authenticate with its first WebSocket message.
app.add_api_websocket_route(
    "/api/ws/alerts",
    legacy_club_api.staff_alerts_websocket,
)
