from __future__ import annotations
from pathlib import Path
from dotenv import load_dotenv
from fastapi import Body, Depends, FastAPI, HTTPException, status, Request

load_dotenv(Path(__file__).resolve().parent / ".env.saas")
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
import os
import re
import json
import hashlib
import secrets

from fastapi import Depends, FastAPI, HTTPException, status, Request
from fastapi.responses import JSONResponse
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
    ClubModuleAccessUpdate,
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


def _maintenance_is_active(record: dict | None, now: datetime) -> bool:
    if not record or record.get("enabled") is not True:
        return False
    ends_at = record.get("ends_at")
    if ends_at:
        try:
            end = ends_at if isinstance(ends_at, datetime) else datetime.fromisoformat(str(ends_at).replace("Z", "+00:00"))
            if end.tzinfo is None:
                end = end.replace(tzinfo=timezone.utc)
            if end <= now:
                return False
        except (TypeError, ValueError):
            pass
    return True


async def _maintenance_audit(platform, scope: str, scope_id: str, enabled: bool, message: str, ends_at, admin):
    await platform.maintenance_audit_logs.insert_one({
        "scope": scope,
        "scope_id": scope_id,
        "enabled": enabled,
        "message": message,
        "ends_at": ends_at,
        "admin_id": str((admin or {}).get("id") or (admin or {}).get("sub") or "platform-admin"),
        "created_at": datetime.now(timezone.utc),
    })


@app.middleware("http")
async def enforce_maintenance_mode(request: Request, call_next):
    path = request.url.path
    if request.method == "OPTIONS" or path in {"/health", "/api/maintenance/status", "/api/auth/super-admin/login", "/api/auth/club-login"} or path.startswith("/api/super-admin/"):
        return await call_next(request)

    try:
        platform = get_platform_db()
        now = datetime.now(timezone.utc)
        global_state = await platform.platform_settings.find_one({"_id": "global_maintenance"}, {"_id": 0})
        active_state = global_state if _maintenance_is_active(global_state, now) else None
        if active_state:
            return JSONResponse(status_code=503, content={
                "detail": active_state.get("message") or "CueOps is temporarily under maintenance.",
                "maintenance": True,
                "scope": "global",
                "ends_at": active_state.get("ends_at").isoformat() if isinstance(active_state.get("ends_at"), datetime) else active_state.get("ends_at"),
            })

        club_id = None
        authorization = request.headers.get("authorization", "")
        if authorization.lower().startswith("bearer "):
            try:
                payload = legacy_club_api.jwt.decode(
                    authorization.split(" ", 1)[1],
                    legacy_club_api.JWT_SECRET,
                    algorithms=[legacy_club_api.JWT_ALG],
                )
                if payload.get("scope") == "club" and isinstance(payload.get("club_id"), str):
                    club_id = payload["club_id"]
            except Exception:
                pass

        if path == "/api/auth/club-login" and request.method == "POST":
            try:
                raw_body = await request.body()
                login_body = json.loads(raw_body.decode("utf-8")) if raw_body else {}
                async def replay_body():
                    return {"type": "http.request", "body": raw_body, "more_body": False}
                request._receive = replay_body
                club_code = str((login_body or {}).get("club_code") or "").strip()
                if club_code:
                    club_match = await platform.clubs.find_one({"slug": club_code}, {"_id": 1})
                    club_id = (club_match or {}).get("_id")
            except Exception:
                pass

        if club_id:
            club = await platform.clubs.find_one(
                {"_id": club_id},
                {"_id": 0, "maintenance_enabled": 1, "maintenance_message": 1, "maintenance_ends_at": 1},
            )
            club_state = {
                "enabled": (club or {}).get("maintenance_enabled") is True,
                "message": (club or {}).get("maintenance_message"),
                "ends_at": (club or {}).get("maintenance_ends_at"),
            }
            if _maintenance_is_active(club_state, now):
                end_value = club_state.get("ends_at")
                return JSONResponse(status_code=503, content={
                    "detail": club_state.get("message") or "This club is temporarily under maintenance.",
                    "maintenance": True,
                    "scope": "club",
                    "ends_at": end_value.isoformat() if isinstance(end_value, datetime) else end_value,
                })
    except Exception:
        # Maintenance lookup failures must not take the entire platform offline.
        # The normal endpoint still performs its own database/auth checks.
        pass

    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    response.headers.setdefault("X-Frame-Options", "DENY")
    return response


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
async def club_login(body: ClubLoginRequest, request: Request):
    settings = app.state.saas_settings
    return await authenticate_club_user(
        email=str(body.email),
        password=body.password,
        club_code=body.club_code,
        settings=settings,
        device_id=body.device_id,
        device_name=body.device_name,
        user_agent=request.headers.get("user-agent"),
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
            "developer_mode_enabled": 1,
            "bookings_enabled": 1,
            "memberships_enabled": 1,
            "credit_management_enabled": 1,
            "maintenance_enabled": 1,
            "maintenance_message": 1,
            "maintenance_ends_at": 1,
        },
    ).sort("created_at", -1).to_list(1000)

    subscriptions = await platform.subscriptions.find(
        {}, {"_id": 0, "club_id": 1, "plan": 1, "status": 1, "starts_at": 1, "ends_at": 1}
    ).to_list(2000)
    subscription_by_club = {item["club_id"]: item for item in subscriptions}
    now = datetime.now(timezone.utc)
    active_sessions = await platform.device_sessions.find(
        {"status": "active", "expires_at": {"$gt": now}},
        {"_id": 0, "club_id": 1, "last_activity_at": 1},
    ).to_list(20000)
    session_counts = {}
    active_cutoff = now - timedelta(minutes=2)
    for session in active_sessions:
        counts = session_counts.setdefault(session.get("club_id"), {"logged_in_devices": 0, "currently_using_devices": 0})
        counts["logged_in_devices"] += 1
        last_activity = session.get("last_activity_at")
        if last_activity and last_activity.tzinfo is None:
            last_activity = last_activity.replace(tzinfo=timezone.utc)
        if last_activity and last_activity >= active_cutoff:
            counts["currently_using_devices"] += 1

    result = []
    for club in clubs:
        club_id = club.pop("_id")
        subscription = subscription_by_club.get(club_id, {})
        device_counts = session_counts.get(club_id, {"logged_in_devices": 0, "currently_using_devices": 0})
        result.append({
            "club_id": club_id,
            **device_counts,
            "developer_mode_enabled": bool(club.get("developer_mode_enabled", False)),
            "bookings_enabled": club.get("bookings_enabled", True) is not False,
            "memberships_enabled": club.get("memberships_enabled", True) is not False,
            "credit_management_enabled": club.get("credit_management_enabled", True) is not False,
            "maintenance_enabled": _maintenance_is_active({
                "enabled": club.get("maintenance_enabled") is True,
                "ends_at": club.get("maintenance_ends_at"),
            }, datetime.now(timezone.utc)),
            "maintenance_message": club.get("maintenance_message", ""),
            "maintenance_ends_at": club.get("maintenance_ends_at"),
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
            "access_type": subscription.get("plan") or subscription.get("status"),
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




@app.patch("/api/super-admin/clubs/{club_id}/modules")
async def super_admin_update_club_modules(
    club_id: str,
    body: ClubModuleAccessUpdate,
    admin=Depends(require_platform_admin),
):
    updates = body.provided_updates()
    allowed = {
        "bookings_enabled",
        "memberships_enabled",
        "credit_management_enabled",
    }
    if not updates or any(key not in allowed for key in updates):
        raise HTTPException(status_code=400, detail="Provide at least one valid module access setting.")

    platform = get_platform_db()
    club = await platform.clubs.find_one({"_id": club_id}, {"_id": 1})
    if not club:
        raise HTTPException(status_code=404, detail="Club not found")

    updates["updated_at"] = datetime.now(timezone.utc)
    await platform.clubs.update_one({"_id": club_id}, {"$set": updates})

    current = await platform.clubs.find_one(
        {"_id": club_id},
        {
            "_id": 0,
            "bookings_enabled": 1,
            "memberships_enabled": 1,
            "credit_management_enabled": 1,
        },
    ) or {}
    return {
        "ok": True,
        "club_id": club_id,
        "modules": {
            "bookings": current.get("bookings_enabled", True) is not False,
            "memberships": current.get("memberships_enabled", True) is not False,
            "credit_management": current.get("credit_management_enabled", True) is not False,
        },
    }


@app.patch("/api/super-admin/clubs/{club_id}/developer-mode")
async def super_admin_update_developer_mode(
    club_id: str,
    body: dict = Body(...),
    admin=Depends(require_platform_admin),
):
    enabled = body.get("enabled")
    if not isinstance(enabled, bool):
        raise HTTPException(status_code=400, detail="enabled must be true or false")

    platform = get_platform_db()
    club = await platform.clubs.find_one(
        {"_id": club_id},
        {"_id": 0, "database_name": 1},
    )
    if not club:
        raise HTTPException(status_code=404, detail="Club not found")

    now = datetime.now(timezone.utc)
    await platform.clubs.update_one(
        {"_id": club_id},
        {"$set": {"developer_mode_enabled": enabled, "updated_at": now}},
    )

    # Existing sessions retain their snapshotted multiplier so disabling access
    # cannot retroactively change elapsed billing. New sessions are forced to 1x.

    return {
        "ok": True,
        "club_id": club_id,
        "developer_mode_enabled": enabled,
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


@app.post("/api/super-admin/clubs/{club_id}/convert-to-lifetime")
async def super_admin_convert_club_to_lifetime(
    club_id: str,
    admin=Depends(require_platform_admin),
):
    platform = get_platform_db()
    club = await platform.clubs.find_one({"_id": club_id}, {"_id": 1, "status": 1})
    if not club:
        raise HTTPException(status_code=404, detail="Club not found")
    subscription = await platform.subscriptions.find_one({"club_id": club_id})
    if not subscription:
        raise HTTPException(status_code=404, detail="Subscription not found")

    now = datetime.now(timezone.utc)
    await platform.subscriptions.update_one(
        {"club_id": club_id},
        {"$set": {
            "plan": "lifetime",
            "status": "lifetime",
            "ends_at": None,
            "converted_to_lifetime_at": now,
            "updated_at": now,
        }},
    )
    await platform.clubs.update_one(
        {"_id": club_id},
        {"$set": {"status": "active", "subscription_status": "lifetime", "updated_at": now}},
    )
    return {"ok": True, "club_id": club_id, "subscription_status": "lifetime", "access_type": "lifetime"}


@app.delete("/api/super-admin/clubs/{club_id}")
async def super_admin_delete_club(
    club_id: str,
    admin=Depends(require_platform_admin),
):
    platform = get_platform_db()
    club = await platform.clubs.find_one({"_id": club_id})
    if not club:
        raise HTTPException(status_code=404, detail="Club not found")

    database_name = club.get("database_name")
    # Only drop databases created under the platform's generated tenant naming rule.
    if not isinstance(database_name, str) or not re.fullmatch(r"club_[a-f0-9]{32}", database_name):
        raise HTTPException(status_code=500, detail="Club registry contains an invalid database name; database was not deleted")

    now = datetime.now(timezone.utc)
    # Disable tenant access first. If dropping the database fails, the registry
    # remains in a non-active state and this endpoint can safely be retried.
    await platform.clubs.update_one(
        {"_id": club_id},
        {"$set": {"status": "deleting", "updated_at": now}},
    )
    try:
        await get_client().drop_database(database_name)
    except Exception as exc:
        import traceback

        print("\n========== CLUB DATABASE DELETE ERROR ==========")
        print(f"Club ID: {club_id}")
        print(f"Database: {database_name}")
        print(f"Error Type: {type(exc).__name__}")
        print(f"Error: {str(exc)}")
        traceback.print_exc()
        print("=================================================\n")

        raise HTTPException(
            status_code=500,
            detail=f"Database deletion failed: {type(exc).__name__}: {str(exc)}"
        ) from exc

    await platform.login_identities.delete_many({"club_id": club_id})
    await platform.subscriptions.delete_many({"club_id": club_id})
    await platform.clubs.delete_one({"_id": club_id})
    return {"ok": True, "club_id": club_id, "deleted": True}


@app.get("/api/maintenance/status")
async def public_maintenance_status(request: Request):
    platform = get_platform_db()
    now = datetime.now(timezone.utc)
    global_state = await platform.platform_settings.find_one({"_id": "global_maintenance"}, {"_id": 0})
    if _maintenance_is_active(global_state, now):
        return {
            "maintenance": True,
            "scope": "global",
            "message": global_state.get("message") or "CueOps is temporarily under maintenance.",
            "ends_at": global_state.get("ends_at"),
        }

    club_id = None
    authorization = request.headers.get("authorization", "")
    if authorization.lower().startswith("bearer "):
        try:
            payload = legacy_club_api.jwt.decode(authorization.split(" ", 1)[1], legacy_club_api.JWT_SECRET, algorithms=[legacy_club_api.JWT_ALG])
            if payload.get("scope") == "club":
                club_id = payload.get("club_id")
        except Exception:
            pass
    if not club_id:
        club_code = str(request.query_params.get("club_code") or "").strip()
        if club_code:
            club = await platform.clubs.find_one({"slug": club_code}, {"_id": 1})
            club_id = (club or {}).get("_id")
    if club_id:
        club = await platform.clubs.find_one({"_id": club_id}, {"_id": 0, "maintenance_enabled": 1, "maintenance_message": 1, "maintenance_ends_at": 1})
        state = {"enabled": (club or {}).get("maintenance_enabled") is True, "ends_at": (club or {}).get("maintenance_ends_at")}
        if _maintenance_is_active(state, now):
            return {"maintenance": True, "scope": "club", "message": (club or {}).get("maintenance_message") or "This club is temporarily under maintenance.", "ends_at": state.get("ends_at")}
    return {"maintenance": False, "scope": None, "message": None, "ends_at": None}


@app.get("/api/super-admin/maintenance")
async def super_admin_get_maintenance(admin=Depends(require_platform_admin)):
    platform = get_platform_db()
    state = await platform.platform_settings.find_one({"_id": "global_maintenance"}, {"_id": 0})
    now = datetime.now(timezone.utc)
    if not state:
        state = {"enabled": False, "message": "CueOps is temporarily under maintenance.", "ends_at": None}
    state["enabled"] = _maintenance_is_active(state, now)
    return state


@app.get("/api/super-admin/maintenance/audit")
async def super_admin_maintenance_audit(admin=Depends(require_platform_admin)):
    platform = get_platform_db()
    entries = await platform.maintenance_audit_logs.find({}, {"_id": 0}).sort("created_at", -1).to_list(100)
    return entries


@app.patch("/api/super-admin/maintenance/global")
async def super_admin_set_global_maintenance(body: dict = Body(...), admin=Depends(require_platform_admin)):
    enabled = body.get("enabled")
    if not isinstance(enabled, bool):
        raise HTTPException(status_code=400, detail="enabled must be true or false")
    message = str(body.get("message") or "CueOps is temporarily under maintenance.").strip()[:500]
    ends_at = body.get("ends_at")
    parsed_end = None
    if enabled:
        if ends_at:
            try:
                parsed_end = datetime.fromisoformat(str(ends_at).replace("Z", "+00:00"))
                if parsed_end.tzinfo is None:
                    parsed_end = parsed_end.replace(tzinfo=timezone.utc)
                parsed_end = parsed_end.astimezone(timezone.utc)
            except ValueError:
                raise HTTPException(status_code=400, detail="ends_at must be a valid ISO-8601 timestamp")
            if parsed_end <= datetime.now(timezone.utc):
                raise HTTPException(status_code=400, detail="ends_at must be in the future")
    now = datetime.now(timezone.utc)
    platform = get_platform_db()
    await platform.platform_settings.update_one(
        {"_id": "global_maintenance"},
        {"$set": {"enabled": enabled, "message": message, "ends_at": parsed_end, "updated_at": now, "started_at": now if enabled else None}},
        upsert=True,
    )
    await _maintenance_audit(platform, "global", "global", enabled, message, parsed_end, admin)
    return {"ok": True, "enabled": enabled, "message": message, "ends_at": parsed_end}


@app.patch("/api/super-admin/clubs/{club_id}/maintenance")
async def super_admin_set_club_maintenance(club_id: str, body: dict = Body(...), admin=Depends(require_platform_admin)):
    enabled = body.get("enabled")
    if not isinstance(enabled, bool):
        raise HTTPException(status_code=400, detail="enabled must be true or false")
    message = str(body.get("message") or "This club is temporarily under maintenance.").strip()[:500]
    ends_at = body.get("ends_at")
    parsed_end = None
    if enabled and ends_at:
        try:
            parsed_end = datetime.fromisoformat(str(ends_at).replace("Z", "+00:00"))
            if parsed_end.tzinfo is None:
                parsed_end = parsed_end.replace(tzinfo=timezone.utc)
            parsed_end = parsed_end.astimezone(timezone.utc)
        except ValueError:
            raise HTTPException(status_code=400, detail="ends_at must be a valid ISO-8601 timestamp")
        if parsed_end <= datetime.now(timezone.utc):
            raise HTTPException(status_code=400, detail="ends_at must be in the future")
    now = datetime.now(timezone.utc)
    platform = get_platform_db()
    result = await platform.clubs.update_one({"_id": club_id}, {"$set": {
        "maintenance_enabled": enabled,
        "maintenance_message": message,
        "maintenance_ends_at": parsed_end,
        "maintenance_updated_at": now,
    }})
    if result.matched_count == 0:
        raise HTTPException(status_code=404, detail="Club not found")
    await _maintenance_audit(platform, "club", club_id, enabled, message, parsed_end, admin)
    return {"ok": True, "club_id": club_id, "enabled": enabled, "message": message, "ends_at": parsed_end}


@app.post("/api/device-session/heartbeat")
async def device_session_heartbeat(body: dict = Body(default={}), context=Depends(bind_tenant_database)):
    if not context.session_id:
        return {"ok": True, "tracked": False}
    platform = get_platform_db()
    now = datetime.now(timezone.utc)
    is_active = body.get("active") is True
    update = {"last_seen_at": now}
    if is_active:
        update["last_activity_at"] = now
    result = await platform.device_sessions.update_one(
        {"session_id": context.session_id, "club_id": context.club_id, "user_id": context.user_id, "status": "active"},
        {"$set": update},
    )
    if result.matched_count == 0:
        raise HTTPException(status_code=401, detail="Device session is no longer active")
    return {"ok": True, "tracked": True, "server_time": now}


@app.post("/api/device-session/logout")
async def device_session_logout(context=Depends(bind_tenant_database)):
    if context.session_id:
        now = datetime.now(timezone.utc)
        await get_platform_db().device_sessions.update_one(
            {"session_id": context.session_id, "club_id": context.club_id, "user_id": context.user_id, "status": "active"},
            {"$set": {"status": "revoked", "logged_out_at": now, "last_seen_at": now}},
        )
    return {"ok": True}


@app.get("/api/club/me")
async def club_me(context=Depends(bind_tenant_database)):
    platform = get_platform_db()
    club = await platform.clubs.find_one(
        {"_id": context.club_id},
        {
            "_id": 0,
            "name": 1,
            "slug": 1,
            "timezone": 1,
            "status": 1,
            "subscription_status": 1,
            "bookings_enabled": 1,
            "memberships_enabled": 1,
            "credit_management_enabled": 1,
        },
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
        "module_access": {
            "bookings": (club or {}).get("bookings_enabled", True) is not False,
            "memberships": (club or {}).get("memberships_enabled", True) is not False,
            "credit_management": (club or {}).get("credit_management_enabled", True) is not False,
        },
    }


# SaaS password recovery is tenant-scoped. A club code disambiguates users
# when the same email address is registered with more than one club.
@app.post("/api/auth/forgot-password")
async def saas_forgot_password(body: legacy_club_api.ForgotPasswordReq, request: Request):
    email = str(body.email).strip().lower()
    club_code = str(body.club_code or "").strip().lower()
    ip = request.client.host if request.client else "unknown"
    legacy_club_api.check_password_reset_rate_limit(ip, email)

    generic_response = {
        "message": "If an account exists with this email, a password reset link will be sent."
    }
    platform = get_platform_db()

    if club_code:
        club = await platform.clubs.find_one(
            {"slug": club_code},
            {"_id": 1, "name": 1, "database_name": 1},
        )
        if not club:
            return generic_response
        identities = await platform.login_identities.find(
            {"club_id": club["_id"], "email_normalized": email},
            {"_id": 0, "user_id": 1},
        ).limit(2).to_list(2)
    else:
        identities = await platform.login_identities.find(
            {"email_normalized": email},
            {"_id": 0, "club_id": 1, "user_id": 1},
        ).limit(2).to_list(2)
        if len(identities) != 1:
            return generic_response
        club = await platform.clubs.find_one(
            {"_id": identities[0]["club_id"]},
            {"_id": 1, "name": 1, "slug": 1, "database_name": 1},
        )

    if not club or len(identities) != 1 or not club.get("database_name"):
        return generic_response

    user_id = identities[0]["user_id"]
    tenant_db = get_client()[club["database_name"]]
    user = await tenant_db.users.find_one(
        {"id": user_id},
        {"_id": 0, "id": 1, "email": 1},
    )
    if not user:
        return generic_response

    frontend_url = (os.getenv("FRONTEND_URL") or "").strip().rstrip("/")
    if not frontend_url or not frontend_url.startswith("https://"):
        legacy_club_api.logger.error("SaaS password reset unavailable: FRONTEND_URL must be a valid HTTPS URL")
        return generic_response

    raw_token = secrets.token_urlsafe(32)
    token_hash = hashlib.sha256(raw_token.encode("utf-8")).hexdigest()
    created_at = legacy_club_api.now_utc()
    expires_at = created_at + timedelta(minutes=30)
    await tenant_db.password_reset_tokens.replace_one(
        {"_id": user_id},
        {
            "_id": user_id,
            "user_id": user_id,
            "token_hash": token_hash,
            "created_at": created_at,
            "expires_at": expires_at,
            "used": False,
        },
        upsert=True,
    )

    reset_link = f"{frontend_url}/reset-password?token={raw_token}&club_code={club.get('slug', club_code)}"
    try:
        await legacy_club_api.send_password_reset_email(
            email, reset_link, brand_name=club.get("name") or "CueOps"
        )
    except Exception:
        legacy_club_api.logger.exception("SaaS Mailjet password reset email failed")
    return generic_response


@app.post("/api/auth/reset-password")
async def saas_reset_password(body: legacy_club_api.ResetPasswordReq):
    legacy_club_api.validate_password_strength(body.password)
    club_code = str(body.club_code or "").strip().lower()
    if not body.token or len(body.token) > 500 or not club_code:
        raise HTTPException(status_code=400, detail="Reset link is invalid or expired.")

    platform = get_platform_db()
    club = await platform.clubs.find_one(
        {"slug": club_code},
        {"_id": 0, "database_name": 1},
    )
    if not club or not club.get("database_name"):
        raise HTTPException(status_code=400, detail="Reset link is invalid, expired, or already used.")

    tenant_db = get_client()[club["database_name"]]
    token_hash = hashlib.sha256(body.token.encode("utf-8")).hexdigest()
    current_time = legacy_club_api.now_utc()
    reset_record = await tenant_db.password_reset_tokens.find_one_and_update(
        {
            "token_hash": token_hash,
            "used": False,
            "expires_at": {"$gt": current_time},
        },
        {"$set": {"used": True, "used_at": current_time}},
        return_document=legacy_club_api.ReturnDocument.BEFORE,
    )
    if not reset_record:
        raise HTTPException(status_code=400, detail="Reset link is invalid, expired, or already used.")

    result = await tenant_db.users.update_one(
        {"id": reset_record["user_id"]},
        {"$set": {"password_hash": legacy_club_api.hash_password(body.password)}},
    )
    if result.matched_count == 0:
        await tenant_db.password_reset_tokens.delete_one({"_id": reset_record["_id"]})
        raise HTTPException(status_code=400, detail="Unable to reset password.")

    await tenant_db.password_reset_tokens.delete_one({"_id": reset_record["_id"]})
    legacy_club_api.USER_CACHE.pop(reset_record["user_id"], None)
    return {"message": "Password updated successfully."}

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
