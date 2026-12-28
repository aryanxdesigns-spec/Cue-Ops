from __future__ import annotations
from pathlib import Path
from dotenv import load_dotenv
from fastapi import Body, Depends, FastAPI, HTTPException, status, Request, Header

load_dotenv(Path(__file__).resolve().parent / ".env.saas")
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
import os
import re
import json
import hashlib
import math
import secrets
import io
import uuid
import time
from collections import defaultdict, deque
import jwt

from fastapi import Depends, FastAPI, HTTPException, status, Request
from fastapi.responses import JSONResponse, HTMLResponse, Response
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field, EmailStr, field_validator

from saas_core.auth_service import authenticate_club_user, authenticate_super_admin
from saas_core.config import SaaSSettings
from saas_core.database import (
    close_database,
    get_platform_db,
    get_client,
    initialize_database,
    get_database_for_club,
    set_tenant_database,
    reset_tenant_database,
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
from saas_core.tenant_context import set_current_timezone, reset_current_timezone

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


def _as_aware_utc(value):
    if value is None:
        return None
    if not isinstance(value, datetime):
        try:
            value = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        except (TypeError, ValueError):
            return None
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def _build_subscription_summary(subscription: dict | None, club: dict | None, now: datetime):
    subscription = subscription or {}
    club = club or {}
    raw_status = str(subscription.get("status") or club.get("subscription_status") or "unknown").lower()
    plan = str(subscription.get("plan") or raw_status).lower()
    starts_at = _as_aware_utc(subscription.get("starts_at"))
    ends_at = _as_aware_utc(subscription.get("ends_at"))
    is_lifetime = raw_status == "lifetime" or plan == "lifetime"

    if is_lifetime:
        status_label, headline, detail, access_active = "Lifetime", "Lifetime access", "No expiry", True
        remaining_days = None
    elif raw_status in {"trial", "active", "grace"} and ends_at and ends_at > now:
        access_active = True
        remaining_days = max(0, int((ends_at - now).total_seconds() // 86400) + (1 if (ends_at - now).total_seconds() % 86400 else 0))
        if raw_status == "trial":
            status_label = "Trial"
            headline = "1 day remaining" if remaining_days == 1 else f"{remaining_days} days remaining"
        else:
            status_label = "Active"
            headline = f"{plan.replace('_', ' ')} plan" if plan not in {"active", "grace"} else "Subscription active"
        detail_prefix = "Trial ends" if raw_status == "trial" else "Access ends"
        detail = f"{detail_prefix} {ends_at.astimezone(_club_timezone(club)).strftime('%d %b %Y, %I:%M %p')}"
    else:
        status_label, headline, access_active, remaining_days = "Expired", "Access expired", False, 0
        detail = f"Expired {ends_at.astimezone(_club_timezone(club)).strftime('%d %b %Y, %I:%M %p')}" if ends_at else "Subscription expiry unavailable"

    tz = _club_timezone(club)
    return {
        "status": "lifetime" if is_lifetime else ("expired" if not access_active else raw_status),
        "status_label": status_label,
        "plan": plan,
        "headline": headline,
        "detail": detail,
        "starts_at": starts_at,
        "ends_at": ends_at,
        "starts_at_display": starts_at.astimezone(tz).strftime("%d %b %Y, %I:%M %p") if starts_at else None,
        "ends_at_display": ends_at.astimezone(tz).strftime("%d %b %Y, %I:%M %p") if ends_at else None,
        "remaining_days": remaining_days,
        "access_active": access_active,
        "server_time": now,
        "timezone": str(tz),
    }


def _club_timezone(club: dict):
    timezone_name = str((club or {}).get("timezone") or "Asia/Kolkata")
    try:
        return ZoneInfo(timezone_name)
    except (ZoneInfoNotFoundError, ValueError):
        return ZoneInfo("Asia/Kolkata")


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




_PUBLIC_REGISTRATION_ATTEMPTS = defaultdict(deque)

def _check_public_registration_rate_limit(request: Request, email: str) -> None:
    now = time.monotonic()
    ip = request.client.host if request.client else "unknown"
    keys_limits = ((f"ip:{ip}", 5, 900), (f"email:{email.strip().lower()}", 3, 3600))
    for key, limit, window in keys_limits:
        attempts = _PUBLIC_REGISTRATION_ATTEMPTS[key]
        while attempts and now - attempts[0] > window:
            attempts.popleft()
        if len(attempts) >= limit:
            raise HTTPException(status_code=429, detail="Too many registration attempts. Please try again later.")
    for key, _, _ in keys_limits:
        _PUBLIC_REGISTRATION_ATTEMPTS[key].append(now)


class PublicClubRegistration(BaseModel):
    club_name: str = Field(min_length=2, max_length=120)
    owner_name: str = Field(min_length=2, max_length=80)
    owner_email: EmailStr
    password: str | None = Field(default=None, min_length=8, max_length=128)
    google_id_token: str | None = Field(default=None, min_length=20, max_length=10000)
    timezone: str = Field(default="Asia/Kolkata", min_length=3, max_length=64)

    @field_validator("club_name", "owner_name")
    @classmethod
    def clean_registration_text(cls, value):
        value = " ".join(str(value).split())
        if not value:
            raise ValueError("This field is required")
        return value


class RegistrationOtpRequest(BaseModel):
    first_name: str = Field(min_length=1, max_length=60)
    last_name: str = Field(min_length=1, max_length=60)
    owner_email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    @field_validator("first_name", "last_name")
    @classmethod
    def clean_registration_name(cls, value):
        value = " ".join(str(value).split())
        if not value:
            raise ValueError("This field is required")
        return value


class VerifyRegistrationOtpRequest(BaseModel):
    owner_email: EmailStr
    otp: str = Field(min_length=6, max_length=6, pattern=r"^\d{6}$")


class GoogleRegistrationVerifyRequest(BaseModel):
    id_token: str = Field(min_length=20, max_length=10000)


class GoogleClubLoginRequest(BaseModel):
    id_token: str = Field(min_length=20, max_length=10000)
    club_code: str | None = Field(default=None, max_length=64)
    device_id: str | None = Field(default=None, min_length=8, max_length=128)
    device_name: str | None = Field(default=None, max_length=160)


def _verified_google_claims(raw_token: str) -> dict:
    client_id = os.getenv("GOOGLE_CLIENT_ID", "").strip()
    if not client_id:
        raise HTTPException(status_code=503, detail="Google sign-in is not configured yet.")
    try:
        from google.auth.transport.requests import Request as GoogleRequest
        from google.oauth2 import id_token as google_id_token
        claims = google_id_token.verify_oauth2_token(raw_token, GoogleRequest(), client_id)
    except ImportError as exc:
        raise HTTPException(status_code=503, detail="Google sign-in dependency is not installed.") from exc
    except Exception as exc:
        raise HTTPException(status_code=401, detail="Google sign-in token is invalid or expired.") from exc
    if claims.get("email_verified") is not True or not claims.get("email") or not claims.get("sub"):
        raise HTTPException(status_code=401, detail="Google account email could not be verified.")
    return claims


@app.get("/api/auth/google-config")
async def google_auth_config():
    return {"enabled": bool(os.getenv("GOOGLE_CLIENT_ID", "").strip()), "client_id": os.getenv("GOOGLE_CLIENT_ID", "").strip() or None}


@app.post("/api/auth/google-login")
async def google_club_login(body: GoogleClubLoginRequest, request: Request):
    claims = _verified_google_claims(body.id_token)
    email = str(claims["email"]).strip().lower()
    platform = get_platform_db()
    identities = await platform.login_identities.find(
        {"email_normalized": email, "status": "active"},
        {"_id": 0, "club_id": 1, "user_id": 1, "google_sub": 1},
    ).to_list(20)
    if body.club_code:
        club = await platform.clubs.find_one(
            {"slug": body.club_code.strip().lower()}, {"_id": 1}
        )
        if not club:
            raise HTTPException(status_code=401, detail="Invalid club code.")
        identities = [item for item in identities if item.get("club_id") == club["_id"]]
    elif len(identities) > 1:
        raise HTTPException(status_code=409, detail="This email belongs to multiple clubs. Enter your club code.")
    if len(identities) != 1:
        raise HTTPException(status_code=401, detail="No active CueOps account is linked to this Google email.")
    identity = identities[0]
    if identity.get("google_sub") and identity["google_sub"] != str(claims["sub"]):
        raise HTTPException(status_code=401, detail="This Google account is not linked to the CueOps account.")
    try:
        tenant_db = await get_database_for_club(identity["club_id"])
    except (LookupError, PermissionError) as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    user = await tenant_db.users.find_one(
        {"id": identity["user_id"], "email": email, "status": {"$ne": "inactive"}},
        {"_id": 0},
    )
    if not user:
        raise HTTPException(status_code=401, detail="CueOps account is inactive.")
    if not identity.get("google_sub"):
        await platform.login_identities.update_one(
            {"club_id": identity["club_id"], "user_id": identity["user_id"]},
            {"$set": {"google_sub": str(claims["sub"]), "updated_at": datetime.now(timezone.utc)}},
        )
    club = await platform.clubs.find_one(
        {"_id": identity["club_id"]},
        {"_id": 0, "slug": 1, "name": 1, "bookings_enabled": 1, "memberships_enabled": 1, "credit_management_enabled": 1},
    ) or {}
    now = datetime.now(timezone.utc)
    session_id = uuid.uuid4().hex
    expires_at = now + timedelta(minutes=app.state.saas_settings.access_token_minutes)
    await platform.device_sessions.insert_one({
        "session_id": session_id,
        "device_id": body.device_id or uuid.uuid4().hex,
        "club_id": identity["club_id"],
        "user_id": user["id"],
        "user_email": email,
        "device_name": (body.device_name or "Google sign-in device")[:160],
        "user_agent": (request.headers.get("user-agent") or "")[:500],
        "status": "active",
        "created_at": now,
        "last_seen_at": now,
        "last_activity_at": now,
        "expires_at": expires_at,
        "logged_out_at": None,
    })
    role = "club_admin" if user.get("role") == "admin" else "staff"
    from saas_core.security import create_access_token
    token = create_access_token(
        user_id=user["id"], club_id=identity["club_id"], role=role,
        settings=app.state.saas_settings, session_id=session_id,
    )
    return {
        "access_token": token,
        "token_type": "bearer",
        "session_id": session_id,
        "user": {
            "id": user["id"], "name": user.get("name", ""), "email": email,
            "role": user.get("role", "staff"), "permissions": user.get("permissions") or {},
            "module_access": {
                "bookings": club.get("bookings_enabled", True) is not False,
                "memberships": club.get("memberships_enabled", True) is not False,
                "credit_management": club.get("credit_management_enabled", True) is not False,
            },
            "club_id": identity["club_id"], "club_code": club.get("slug"),
            "club": {"name": club.get("name"), "slug": club.get("slug")},
        },
    }


def _registration_otp_hash(code: str, salt: str) -> str:
    return hashlib.sha256(f"{salt}:{code}".encode("utf-8")).hexdigest()


async def _send_registration_otp_email(to_email: str, code: str) -> None:
    api_key = os.getenv("MAILJET_API_KEY")
    secret_key = os.getenv("MAILJET_SECRET_KEY")
    sender_email = os.getenv("MAILJET_SENDER_EMAIL")
    if not api_key or not secret_key or not sender_email:
        raise HTTPException(status_code=503, detail="Email verification is temporarily unavailable. Please contact CueOps support.")

    payload = {"Messages": [{
        "From": {"Email": sender_email, "Name": "CueOps"},
        "To": [{"Email": to_email}],
        "Subject": "Verify your CueOps account",
        "TextPart": f"Your CueOps verification code is {code}. It expires in 10 minutes. If you did not request this, ignore this email.",
        "HTMLPart": (
            '<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;color:#222;line-height:1.6">'
            '<h2 style="color:#15803d">CueOps</h2><h3>Verify your email</h3>'
            '<p>Enter this code to verify your CueOps account:</p>'
            f'<div style="font-size:30px;letter-spacing:8px;font-weight:700;padding:16px;background:#f3f4f6;border-radius:8px;text-align:center">{code}</div>'
            '<p>This code expires in 10 minutes and can only be used up to 5 times.</p>'
            '<p>If you did not request this, you can ignore this email.</p></div>'
        ),
    }]}

    def _send():
        response = legacy_club_api.requests.post(
            "https://api.mailjet.com/v3.1/send", auth=(api_key, secret_key), json=payload, timeout=20
        )
        response.raise_for_status()
        messages = (response.json() or {}).get("Messages") or []
        if not messages or messages[0].get("Status") != "success":
            raise RuntimeError("Mailjet did not accept the registration verification email")

    try:
        await legacy_club_api.asyncio.to_thread(_send)
    except HTTPException:
        raise
    except Exception as exc:
        legacy_club_api.logger.exception("CueOps registration OTP email failed")
        raise HTTPException(status_code=502, detail="Could not send the verification email. Please try again.") from exc


@app.post("/api/auth/registration/send-otp")
async def send_registration_otp(body: RegistrationOtpRequest, request: Request):
    email = str(body.owner_email).strip().lower()
    _check_public_registration_rate_limit(request, email)
    password = body.password or ""
    password_checks = (
        len(password) >= 8,
        re.search(r"[A-Z]", password),
        re.search(r"[a-z]", password),
        re.search(r"[0-9]", password),
        re.search(r"[^A-Za-z0-9]", password),
    )
    if not all(password_checks):
        raise HTTPException(
            status_code=400,
            detail="Password must be at least 8 characters and include uppercase, lowercase, number and symbol.",
        )
    platform = get_platform_db()
    now = datetime.now(timezone.utc)
    existing = await platform.email_verifications.find_one({"_id": email})
    if existing and existing.get("resend_available_at") and existing["resend_available_at"] > now:
        wait_seconds = max(1, int((existing["resend_available_at"] - now).total_seconds()))
        raise HTTPException(status_code=429, detail=f"Please wait {wait_seconds} seconds before requesting another code.")

    code = f"{secrets.randbelow(1_000_000):06d}"
    salt = secrets.token_hex(16)
    expires_at = now + timedelta(minutes=10)
    await platform.email_verifications.replace_one(
        {"_id": email},
        {
            "_id": email,
            "first_name": body.first_name,
            "last_name": body.last_name,
            "password_hash": hash_password(body.password),
            "otp_salt": salt,
            "otp_hash": _registration_otp_hash(code, salt),
            "attempts": 0,
            "verified": False,
            "created_at": now,
            "expires_at": expires_at,
            "resend_available_at": now + timedelta(seconds=60),
        },
        upsert=True,
    )
    await _send_registration_otp_email(email, code)
    return {"ok": True, "message": "Verification code sent. Check your inbox.", "expires_in_seconds": 600, "resend_after_seconds": 60}


async def _complete_registration_email_verification(email: str, pending: dict):
    platform = get_platform_db()
    raw_token = secrets.token_urlsafe(40)
    token_hash = hashlib.sha256(raw_token.encode("utf-8")).hexdigest()
    now = datetime.now(timezone.utc)
    await platform.email_verifications.update_one(
        {"_id": email},
        {"$set": {
            "verified": True,
            "verified_at": now,
            "registration_token_hash": token_hash,
            "registration_token_expires_at": now + timedelta(minutes=30),
            "expires_at": now + timedelta(minutes=30),
        }, "$unset": {"otp_hash": "", "otp_salt": ""}},
    )
    return {
        "ok": True,
        "verified": True,
        "first_name": pending.get("first_name", ""),
        "last_name": pending.get("last_name", ""),
        "email": email,
        "registration_token": raw_token,
        "message": "Email verified successfully. Continue to the next step.",
    }


@app.post("/api/auth/registration/verify-otp")
async def verify_registration_otp(body: VerifyRegistrationOtpRequest):
    email = str(body.owner_email).strip().lower()
    platform = get_platform_db()
    pending = await platform.email_verifications.find_one({"_id": email})
    now = datetime.now(timezone.utc)
    if not pending or pending.get("expires_at") <= now:
        raise HTTPException(status_code=400, detail="Verification code expired. Request a new code.")
    if pending.get("verified") is True:
        raise HTTPException(status_code=400, detail="This email has already been verified. Continue to the next step.")
    if int(pending.get("attempts", 0)) >= 5:
        raise HTTPException(status_code=429, detail="Too many incorrect codes. Request a new verification code.")

    expected = pending.get("otp_hash", "")
    actual = _registration_otp_hash(body.otp, pending.get("otp_salt", ""))
    if not secrets.compare_digest(expected, actual):
        await platform.email_verifications.update_one({"_id": email}, {"$inc": {"attempts": 1}})
        remaining = max(0, 4 - int(pending.get("attempts", 0)))
        raise HTTPException(status_code=400, detail=f"Incorrect verification code. {remaining} attempts remaining.")
    return await _complete_registration_email_verification(email, pending)


@app.post("/api/auth/registration/google-verify")
async def verify_google_registration(body: GoogleRegistrationVerifyRequest):
    claims = _verified_google_claims(body.id_token)
    email = str(claims["email"]).strip().lower()
    platform = get_platform_db()
    pending = {
        "first_name": str(claims.get("given_name") or claims.get("name") or "").strip(),
        "last_name": str(claims.get("family_name") or "").strip(),
        "google_sub": str(claims["sub"]),
        "google_verified": True,
    }
    if not pending["first_name"]:
        pending["first_name"] = email.split("@", 1)[0]
    await platform.email_verifications.replace_one(
        {"_id": email},
        {**pending, "verified": True, "verified_at": datetime.now(timezone.utc),
         "expires_at": datetime.now(timezone.utc) + timedelta(minutes=30)},
        upsert=True,
    )
    return await _complete_registration_email_verification(email, pending)


@app.post("/api/auth/register-club", status_code=status.HTTP_201_CREATED)
async def public_register_club(body: PublicClubRegistration, request: Request):
    """Public owner signup. Public registration can only create a trial club."""
    _check_public_registration_rate_limit(request, str(body.owner_email))
    if not body.google_id_token:
        raise HTTPException(
            status_code=403,
            detail="Email registration requires OTP verification. Use the registration verification flow.",
        )
    google_claims = _verified_google_claims(body.google_id_token)
    owner_email = str(body.owner_email).strip().lower()
    if google_claims and str(google_claims.get("email", "")).strip().lower() != owner_email:
        raise HTTPException(status_code=400, detail="Google email must match the owner email.")
    if not google_claims and not body.password:
        raise HTTPException(status_code=400, detail="Password is required when Google sign-in is not used.")
    password = body.password or secrets.token_urlsafe(36) + "A1!"
    request_body = CreateClubRequest(
        club_name=body.club_name,
        owner_name=body.owner_name,
        owner_email=owner_email,
        owner_password=password,
        access_type="trial",
        trial_days=14,
        timezone=body.timezone,
    )
    platform = get_platform_db()
    # Prevent duplicate public owner registrations for the same club identity.
    try:
        result = await create_club(request_body)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if google_claims:
        await platform.login_identities.update_one(
            {"club_id": result["club_id"], "user_id": {"$exists": True}},
            {"$set": {"google_sub": str(google_claims["sub"]), "updated_at": datetime.now(timezone.utc)}},
        )
    return {
        "ok": True,
        "message": "Club registered successfully. You can now sign in.",
        "club_name": result["club_name"],
        "club_code": result["club_code"],
        "owner_email": result["owner_email"],
        "trial_ends_at": result["trial_ends_at"],
    }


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
            "timezone": 1,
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
        trial_starts_at = _as_aware_utc(subscription.get("starts_at") or club.get("created_at"))
        trial_ends_at = _as_aware_utc(subscription.get("ends_at"))
        is_lifetime = subscription.get("plan") == "lifetime" or subscription.get("status") == "lifetime"
        if is_lifetime:
            trial_days_remaining = None
            trial_total_days = None
            trial_days_used = None
            trial_progress_percent = 100
        elif trial_ends_at:
            seconds_left = (trial_ends_at - now).total_seconds()
            trial_days_remaining = -1 if seconds_left <= 0 else int(seconds_left // 86400) + (1 if seconds_left % 86400 else 0)
            trial_total_days = max(1, math.ceil((trial_ends_at - trial_starts_at).total_seconds() / 86400) if trial_starts_at else 1)
            trial_days_used = max(0, trial_total_days - max(0, trial_days_remaining))
            trial_progress_percent = max(0, min(100, (trial_days_used / trial_total_days) * 100))
        else:
            trial_days_remaining = -1
            trial_total_days = None
            trial_days_used = None
            trial_progress_percent = 0
        club_timezone = _club_timezone(club)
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
            "timezone": club.get("timezone") or "Asia/Kolkata",
            "plan": subscription.get("plan"),
            "trial_starts_at": trial_starts_at,
            "trial_ends_at": trial_ends_at,
            "trial_starts_at_display": trial_starts_at.astimezone(club_timezone).strftime("%d %b %Y") if trial_starts_at else None,
            "trial_ends_at_display": trial_ends_at.astimezone(club_timezone).strftime("%d %b %Y") if trial_ends_at else None,
            "trial_days_remaining": trial_days_remaining,
            "trial_total_days": trial_total_days,
            "trial_days_used": trial_days_used,
            "trial_progress_percent": trial_progress_percent,
            "subscription_status_label": "Suspended" if club.get("status") == "suspended" else "Lifetime" if is_lifetime else "Expired" if trial_days_remaining == -1 and subscription.get("status") == "trial" else "Active / Trial" if subscription.get("status") == "trial" else str(subscription.get("status") or club.get("subscription_status") or "Unknown").title(),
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


@app.get("/api/club/subscription")
async def club_subscription_summary(request: Request):
    authorization = request.headers.get("authorization", "")
    if not authorization.lower().startswith("bearer "):
        raise HTTPException(status_code=401, detail="Authentication required")
    token = authorization.split(" ", 1)[1].strip()
    try:
        claims = legacy_club_api.jwt.decode(
            token,
            legacy_club_api.JWT_SECRET,
            algorithms=[legacy_club_api.JWT_ALG],
        )
    except legacy_club_api.jwt.PyJWTError:
        raise HTTPException(status_code=401, detail="Invalid or expired token")

    if claims.get("type") != "access" or claims.get("scope") != "club":
        raise HTTPException(status_code=403, detail="Club access token required")
    club_id, user_id = claims.get("club_id"), claims.get("sub")
    if not isinstance(club_id, str) or not isinstance(user_id, str):
        raise HTTPException(status_code=401, detail="Invalid token claims")

    platform = get_platform_db()
    session_id = claims.get("session_id")
    if session_id:
        session = await platform.device_sessions.find_one(
            {"session_id": session_id, "club_id": club_id, "user_id": user_id, "status": "active"},
            {"_id": 1},
        )
        if not session:
            raise HTTPException(status_code=401, detail="Device session is no longer active")

    club = await platform.clubs.find_one(
        {"_id": club_id},
        {"_id": 0, "database_name": 1, "timezone": 1, "status": 1, "subscription_status": 1},
    )
    if not club:
        raise HTTPException(status_code=401, detail="Club account not found")
    database_name = str(club.get("database_name") or "")
    if not re.fullmatch(r"club_[a-f0-9]{32}", database_name):
        raise HTTPException(status_code=401, detail="Club account not found")
    tenant_db = get_client()[database_name]
    user = await tenant_db.users.find_one(
        {"id": user_id, "status": "active"},
        {"_id": 1},
    )
    if not user:
        raise HTTPException(status_code=401, detail="User account is inactive")

    subscription = await platform.subscriptions.find_one(
        {"club_id": club_id},
        {"_id": 0, "status": 1, "plan": 1, "starts_at": 1, "ends_at": 1},
    )
    now = datetime.now(timezone.utc)
    summary = _build_subscription_summary(subscription, club, now)
    if club.get("status") != "active":
        summary.update({"status": "suspended", "status_label": "Suspended", "headline": "Club access suspended", "access_active": False})
    elif subscription and not summary["access_active"] and summary["status"] != "lifetime":
        # Persist expiry on the server; the browser never decides or writes subscription state.
        await platform.subscriptions.update_one(
            {"club_id": club_id},
            {"$set": {"status": "expired", "updated_at": now}},
        )
        await platform.clubs.update_one(
            {"_id": club_id},
            {"$set": {"subscription_status": "expired", "updated_at": now}},
        )
    return summary


@app.get("/api/club/me")
async def club_me(context=Depends(bind_tenant_database)):
    platform = get_platform_db()
    club = await platform.clubs.find_one(
        {"_id": context.club_id},
        {
            "_id": 0,
            "name": 1,
            "slug": 1,
            "address": 1,
            "city": 1,
            "state": 1,
            "postal_code": 1,
            "country": 1,
            "logo_data_url": 1,
            "timezone": 1,
            "status": 1,
            "subscription_status": 1,
            "bookings_enabled": 1,
            "memberships_enabled": 1,
            "credit_management_enabled": 1,
        },
    )
    subscription = await platform.subscriptions.find_one(
        {"club_id": context.club_id},
        {"_id": 0, "status": 1, "plan": 1, "starts_at": 1, "ends_at": 1},
    )
    tenant_db = legacy_club_api.db
    user = await tenant_db.users.find_one(
        {"id": context.user_id},
        {"_id": 0, "id": 1, "name": 1, "email": 1, "role": 1, "permissions": 1},
    )
    if not user:
        raise HTTPException(status_code=401, detail="User account is inactive")
    now = datetime.now(timezone.utc)
    return {
        **user,
        "user_id": context.user_id,
        "club_id": context.club_id,
        "role": user.get("role", "staff"),
        "permissions": user.get("permissions") or {},
        "club": club,
        "club_name": (club or {}).get("name"),
        "subscription": _build_subscription_summary(subscription, club, now),
        "module_access": {
            "bookings": (club or {}).get("bookings_enabled", True) is not False,
            "memberships": (club or {}).get("memberships_enabled", True) is not False,
            "credit_management": (club or {}).get("credit_management_enabled", True) is not False,
        },
    }


class ClubProfileUpdate(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    address: str = Field(default="", max_length=240)
    city: str = Field(default="", max_length=100)
    state: str = Field(default="", max_length=100)
    postal_code: str = Field(default="", max_length=20)
    country: str = Field(default="India", max_length=80)
    logo_data_url: str | None = Field(default=None, max_length=1_500_000)


@app.patch("/api/club/me")
async def update_club_profile(body: ClubProfileUpdate, context=Depends(bind_tenant_database)):
    if context.role not in {"club_admin", "admin"}:
        raise HTTPException(status_code=403, detail="Only the club administrator can update club details.")

    name = " ".join(body.name.split())
    if not name:
        raise HTTPException(status_code=400, detail="Club name is required.")

    logo = body.logo_data_url
    if logo is not None and logo != "":
        if not logo.startswith("data:image/") or ";base64," not in logo:
            raise HTTPException(status_code=400, detail="Upload a valid image file.")
        if len(logo) > 1_500_000:
            raise HTTPException(status_code=413, detail="Club logo must be smaller than 1 MB.")
    else:
        logo = None

    updates = {
        "name": name,
        "address": " ".join(body.address.split()),
        "city": " ".join(body.city.split()),
        "state": " ".join(body.state.split()),
        "postal_code": body.postal_code.strip(),
        "country": " ".join(body.country.split()),
        "updated_at": datetime.now(timezone.utc),
    }
    if logo is not None:
        updates["logo_data_url"] = logo

    platform = get_platform_db()
    result = await platform.clubs.update_one({"_id": context.club_id}, {"$set": updates})
    if not result.matched_count:
        raise HTTPException(status_code=404, detail="Club not found.")

    await legacy_club_api.db.settings.update_one(
        {"key": "saas_club_metadata"},
        {"$set": {"key": "saas_club_metadata", "club_id": context.club_id, "club_name": name}},
        upsert=True,
    )
    return {
        "name": name,
        "address": updates["address"],
        "city": updates["city"],
        "state": updates["state"],
        "postal_code": updates["postal_code"],
        "country": updates["country"],
        "logo_data_url": logo,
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



@app.get("/live-tv/display/{token}", response_class=HTMLResponse)
async def live_tv_display_page(token: str):
    if not token or len(token) > 200:
        raise HTTPException(status_code=404, detail="Live TV screen not found")
    # Static shell only; all display data comes from the allow-listed public API.
    html = """<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#090b0a"><title>CueOps Live TV</title>
<style>
:root{color-scheme:dark;--bg:#090b0a;--panel:#121513;--panel2:#171b18;--line:#292f2b;--text:#f4f7f4;--muted:#9aa49d;--green:#20a45b;--green2:#4ade80;--amber:#f4b942;--red:#f87171}*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font-family:Inter,ui-sans-serif,system-ui,-apple-system,Segoe UI,Arial,sans-serif;min-height:100vh}header{height:88px;padding:0 clamp(20px,4vw,64px);display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid var(--line);background:#0d100e;position:sticky;top:0;z-index:2}.brand{font-size:clamp(23px,2.7vw,38px);font-weight:800;letter-spacing:-.045em}.sub{margin-top:4px;color:var(--muted);font-size:13px}.live{display:flex;align-items:center;gap:9px;color:var(--green2);font-weight:800;font-size:13px;letter-spacing:.12em}.live:before{content:"";width:9px;height:9px;border-radius:50%;background:var(--green2);box-shadow:0 0 0 5px #4ade801c}main{max-width:1800px;margin:auto;padding:clamp(22px,3vw,42px) clamp(20px,4vw,64px) 36px}.topline{display:flex;justify-content:space-between;align-items:end;gap:16px;margin-bottom:28px}.eyebrow{color:var(--green2);font-size:11px;font-weight:800;letter-spacing:.15em;text-transform:uppercase}.section{margin-top:30px}.section:first-child{margin-top:0}h2{font-size:clamp(20px,2vw,28px);letter-spacing:-.025em;margin:0 0 16px}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,310px),1fr));gap:14px}.card{background:linear-gradient(145deg,#171c19,#111512);border:1px solid var(--line);border-radius:17px;padding:20px;min-height:148px;box-shadow:0 8px 24px #00000018}.card-head{display:flex;justify-content:space-between;align-items:flex-start;gap:12px}.card h3{font-size:clamp(19px,1.8vw,26px);letter-spacing:-.025em;margin:0 0 8px}.muted{color:var(--muted);font-size:14px;line-height:1.55}.status{display:inline-flex;align-items:center;border-radius:999px;padding:6px 10px;font-size:11px;font-weight:800;letter-spacing:.055em;text-transform:uppercase;white-space:nowrap}.available{color:var(--green2);background:#123b27;border:1px solid #1e6941}.in_use{color:var(--amber);background:#3b2b12;border:1px solid #6d4c19}.unavailable{color:#fca5a5;background:#3b2020;border:1px solid #713434}.timer-label{margin-top:14px;color:var(--muted);font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.14em}.live-timer{font-variant-numeric:tabular-nums;font-size:clamp(25px,2.4vw,34px);font-weight:850;letter-spacing:.025em;color:var(--amber);margin-top:3px}.pill{display:inline-flex;border:1px solid var(--line);background:#0d110e;border-radius:9px;padding:6px 9px;color:#c4cdc6;font-size:11px;margin:12px 5px 0 0}.price{font-size:22px;font-weight:800;color:var(--green2);margin-top:8px}.empty{border:1px dashed #343c36;border-radius:14px;color:var(--muted);padding:22px;text-align:center}.footer{display:flex;justify-content:flex-end;color:#78847b;font-size:11px;margin-top:25px}.hidden{display:none!important}@media(max-width:640px){header{height:76px;padding:0 18px}main{padding:22px 16px 28px}.card{padding:17px;min-height:130px}.topline{align-items:flex-start;flex-direction:column}.live{font-size:11px}}
</style></head><body>
<header><div><div id="club" class="brand">CueOps</div><div id="tv" class="sub">Live club status</div></div><div class="live">LIVE</div></header>
<main><div class="topline"><div><div class="eyebrow">Club activity</div><div class="sub">Live table availability and current offers</div></div><div id="screen-status" class="pill">Connecting…</div></div>
<section id="tables-section" class="section"><h2>Table status</h2><div id="tables" class="grid"><div class="empty">Connecting to club display…</div></div></section>
<section id="sessions-section" class="section"><h2>Running sessions</h2><div id="sessions" class="grid"></div></section>
<section id="pricing-section" class="section hidden"><h2>Game pricing</h2><div id="pricing" class="grid"></div></section>
<section id="snacks-section" class="section hidden"><h2>Snacks & menu</h2><div id="snacks" class="grid"></div></section>
<section id="memberships-section" class="section hidden"><h2>Membership packages</h2><div id="memberships" class="grid"></div></section>
<section id="offers-section" class="section hidden"><h2>Happy Hours & offers</h2><div id="offers" class="grid"></div></section>
<div id="updated" class="footer"></div></main>
<script>
const token=__TOKEN__;const apiPath="/api/public/live-tv/"+encodeURIComponent(token);const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));const gameName=v=>String(v||"").replaceAll("_"," ").replace(/\\b\\w/g,c=>c.toUpperCase());const timers=new Map();const fmt=n=>{n=Math.max(0,Math.floor(Number(n)||0));return [Math.floor(n/3600),Math.floor(n%3600/60),n%60].map(x=>String(x).padStart(2,"0")).join(":")};function syncTimers(rows){timers.clear();(rows||[]).forEach(s=>{if(s.duration_seconds!=null)timers.set(String(s.table_id),{elapsed:Number(s.duration_seconds)||0,at:Date.now(),paused:!!s.is_paused})});tick()}function tick(){document.querySelectorAll("[data-timer]").forEach(el=>{const t=timers.get(el.dataset.timer);if(t)el.textContent=fmt(t.elapsed+(t.paused?0:Math.floor((Date.now()-t.at)/1000)))})}const show=(id,yes)=>document.getElementById(id).classList.toggle("hidden",!yes);function timerMarkup(s){return s.duration_seconds==null?"":`<div class="timer-label">${s.is_paused?"Paused duration":"Live duration"}</div><div class="live-timer" data-timer="${esc(s.table_id)}">${fmt(s.duration_seconds)}</div>`}
async function refresh(){try{const r=await fetch(apiPath,{cache:"no-store"});if(!r.ok)throw Error("This display link is invalid or has been revoked.");const d=await r.json();document.getElementById("club").textContent=d.club_name||"CueOps";document.getElementById("tv").textContent=(d.tv_number||"")+" · "+(d.tv_name||"Live TV");document.getElementById("screen-status").textContent="Updated live";const sessions=d.running_sessions||[];const sm=new Map(sessions.map(s=>[s.table_id,s]));syncTimers(sessions);const tables=d.tables||[];document.getElementById("tables").innerHTML=tables.length?tables.map(t=>{const s=sm.get(t.id),st=t.status||"available";return `<article class="card"><div class="card-head"><div><h3>${esc(t.table_name||("Table "+t.table_number))}</h3><div class="muted">#${esc(t.table_number)} · ${esc((t.game_types||[]).map(gameName).join(" / "))}</div></div><span class="status ${esc(st)}">${st==="in_use"?"Running":st==="available"?"Available":"Unavailable"}</span></div>${s?timerMarkup(s):""}${s?.customer_name?`<div class="muted">Customer: ${esc(s.customer_name)}</div>`:""}${s?.session_amount!=null?`<div class="muted">Session amount: ₹${esc(s.session_amount)}</div>`:""}</article>`}).join(""):'<div class="empty">No selected tables to display.</div>';show("sessions-section",sessions.length>0);document.getElementById("sessions").innerHTML=sessions.map(s=>`<article class="card"><h3>${esc(s.table_name||"Running session")}</h3><div class="muted">${esc(gameName(s.game_type))}</div>${timerMarkup(s)}${s.customer_name?`<div class="muted">Customer: ${esc(s.customer_name)}</div>`:""}${s.session_amount!=null?`<div class="muted">Amount: ₹${esc(s.session_amount)}</div>`:""}</article>`).join("");const p=d.game_pricing||{},pr=Object.entries(p);show("pricing-section",pr.length>0);document.getElementById("pricing").innerHTML=pr.map(([g,c])=>{const vals=[];if(c.players)Object.entries(c.players).forEach(([n,v])=>vals.push(`${n} player(s): ₹${esc(v)}`));if(c.package_30!=null)vals.push(`30 min: ₹${esc(c.package_30)}`);if(c.package_60!=null)vals.push(`60 min: ₹${esc(c.package_60)}`);if(c.hourly_rate!=null)vals.push(`Hourly: ₹${esc(c.hourly_rate)}`);return `<article class="card"><h3>${esc(gameName(g))}</h3><div class="muted">${vals.join("<br>")||"Pricing not configured"}</div></article>`}).join("");const snacks=d.snacks||[];show("snacks-section",snacks.length>0);document.getElementById("snacks").innerHTML=snacks.map(s=>`<article class="card"><h3>${esc(s.name)}</h3><div class="muted">${esc(s.category||"")}</div><div class="price">₹${esc(s.price)}</div></article>`).join("");const mem=d.membership_packages||[];show("memberships-section",mem.length>0);document.getElementById("memberships").innerHTML=mem.map(m=>`<article class="card"><h3>${esc(m.name)}</h3><div class="price">₹${esc(m.price)}</div><div class="muted">${esc(m.description||"")}</div><div class="muted">${esc(m.validity_days||"")} days validity</div></article>`).join("");const offers=d.happy_hours||[];show("offers-section",offers.length>0);document.getElementById("offers").innerHTML=offers.map(o=>`<article class="card"><h3>${esc(o.name)}</h3><div class="price">${o.discount_type==="percent"?esc(o.discount_value)+"% off":"₹"+esc(o.discount_value)+" off"}</div><div class="muted">${esc((o.games||[]).join(", "))}</div><span class="pill">${esc(o.start_time)} – ${esc(o.end_time)}</span></article>`).join("");document.getElementById("updated").textContent="Last updated "+new Date(d.updated_at).toLocaleTimeString()}catch(e){document.getElementById("screen-status").textContent="Connection issue";document.getElementById("tables").innerHTML=`<div class="empty">${esc(e.message||"Unable to load this display.")}</div>`}}
refresh();setInterval(refresh,5000);setInterval(tick,1000);
</script></body></html>"""
    return HTMLResponse(content=html.replace("__TOKEN__", json.dumps(token)))


@app.get("/api/public/live-tv/{token}")
async def public_live_tv_snapshot(token: str):
    """Unauthenticated, read-only display endpoint using a high-entropy revocable token."""
    if not token or len(token) > 200:
        raise HTTPException(status_code=404, detail="Live TV screen not found")
    token_hash = hashlib.sha256(token.encode("utf-8")).hexdigest()
    platform = get_platform_db()
    token_record = await platform.live_tv_tokens.find_one(
        {"token_hash": token_hash, "status": "active"},
        {"_id": 0, "club_id": 1, "tv_id": 1},
    )
    if not token_record:
        raise HTTPException(status_code=404, detail="Live TV screen not found")
    try:
        tenant_db = await legacy_club_api.get_database_for_club(token_record["club_id"])
    except (LookupError, PermissionError):
        raise HTTPException(status_code=404, detail="Live TV screen not found")
    tv = await tenant_db.live_tvs.find_one(
        {"id": token_record["tv_id"], "status": "active"},
        {"_id": 0, "id": 1, "tv_number": 1, "name": 1, "games": 1,
         "table_ids": 1, "display": 1, "session_fields": 1},
    )
    if not tv:
        raise HTTPException(status_code=404, detail="Live TV screen not found")
    club = await platform.clubs.find_one(
        {"_id": token_record["club_id"]},
        {"_id": 0, "name": 1},
    ) or {}
    return await legacy_club_api.build_live_tv_public_snapshot(
        tenant_db, tv, club.get("name") or "CueOps"
    )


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

# The legacy router excludes this route from normal tenant HTTP mounting.
# Its WebSocket handler performs its own SaaS token, tenant, permission and
# maintenance checks, so mount it separately without the HTTP tenant dependency.
app.add_api_websocket_route(
    "/api/ws/alerts",
    legacy_club_api.staff_alerts_websocket,
    name="saas_staff_alerts_websocket",
)


def _table_qr_token_hash(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


async def _resolve_public_table_qr(raw_token: str):
    if not raw_token or len(raw_token) > 128:
        raise HTTPException(status_code=404, detail="Table QR not found")
    platform = get_platform_db()
    record = await platform.table_qr_tokens.find_one(
        {"token_hash": _table_qr_token_hash(raw_token), "status": "active"},
        {"_id": 0, "club_id": 1, "table_id": 1},
    )
    if not record:
        raise HTTPException(status_code=404, detail="Table QR is invalid or disabled")
    try:
        tenant_db = await get_database_for_club(record["club_id"])
    except (LookupError, PermissionError):
        raise HTTPException(status_code=404, detail="Table QR is unavailable")
    return record, tenant_db


@app.get("/api/public/table-qr/{raw_token}")
async def public_table_qr_status(raw_token: str):
    record, tenant_db = await _resolve_public_table_qr(raw_token)
    table = await tenant_db.tables.find_one(
        {"id": record["table_id"]},
        {"_id": 0, "id": 1, "table_number": 1, "table_name": 1, "status": 1, "qr_enabled": 1},
    )
    if not table or table.get("qr_enabled") is False:
        raise HTTPException(status_code=404, detail="This table QR is disabled")
    session = await tenant_db.sessions.find_one(
        {"table_id": table["id"], "status": "active"},
        {"_id": 0, "id": 1, "start_time": 1, "duration_minutes": 1,
         "game_timer_enabled": 1, "game_billing_segments": 1,
         "test_time_multiplier": 1, "timer_mode": 1,
         "timer_remaining_seconds": 1, "timer_started_at": 1,
         "is_paused": 1, "paused_seconds": 1, "pause_started_at": 1},
        sort=[("start_time", -1)],
    )
    now = datetime.now(timezone.utc)
    payload = {
        "table_number": table.get("table_number"),
        "table_name": table.get("table_name") or f"Table {table.get('table_number', '')}",
        "status": ("paused" if session and session.get("is_paused") else "running") if session else ("maintenance" if table.get("status") == "maintenance" else "available"),
        "session_duration_seconds": None,
        "time_left_seconds": None,
        "timer_rate": 1,
    }
    if session:
        try:
            started = datetime.fromisoformat(str(session.get("start_time")).replace("Z", "+00:00"))
            if started.tzinfo is None:
                started = started.replace(tzinfo=timezone.utc)
            if session.get("game_timer_enabled"):
                # The QR timer must use the same authoritative billing segments
                # as the staff session screen. These fields are explicitly
                # included in the Mongo projection above.
                elapsed = int(
                    legacy_club_api._game_timer_segment_summary(session, now).get("duration_seconds") or 0
                )
                timer_rate = float(session.get("test_time_multiplier") or 1)
                if not math.isfinite(timer_rate) or timer_rate <= 0:
                    timer_rate = 1
                payload["timer_rate"] = timer_rate
            else:
                elapsed = max(0, int((now - started).total_seconds()))
            if not session.get("game_timer_enabled") and session.get("is_paused") and session.get("pause_started_at"):
                paused_at = datetime.fromisoformat(str(session["pause_started_at"]).replace("Z", "+00:00"))
                if paused_at.tzinfo is None:
                    paused_at = paused_at.replace(tzinfo=timezone.utc)
                elapsed -= max(0, int((now - paused_at).total_seconds()))
            if not session.get("game_timer_enabled"):
                elapsed = max(0, elapsed - int(session.get("paused_seconds") or 0))
            payload["session_duration_seconds"] = elapsed
            if session.get("game_timer_enabled") and session.get("timer_mode") == "countdown":
                remaining = max(0, int(session.get("timer_remaining_seconds") or 0))
                if session.get("timer_started_at") and not session.get("is_paused"):
                    timer_started = datetime.fromisoformat(str(session["timer_started_at"]).replace("Z", "+00:00"))
                    if timer_started.tzinfo is None:
                        timer_started = timer_started.replace(tzinfo=timezone.utc)
                    remaining_elapsed = (now - timer_started).total_seconds() * float(payload.get("timer_rate") or 1)
                    remaining = max(0, remaining - int(remaining_elapsed))
                payload["time_left_seconds"] = remaining
            elif int(session.get("duration_minutes") or 0) > 0:
                payload["time_left_seconds"] = max(0, int(session["duration_minutes"]) * 60 - elapsed)
        except (TypeError, ValueError):
            pass
    return payload


@app.post("/api/public/table-qr/{raw_token}/verify")
async def verify_public_table_qr_pin(raw_token: str, body: dict = Body(...)):
    pin = str(body.get("pin") or "").strip()
    if not re.fullmatch(r"\d{4}", pin):
        raise HTTPException(status_code=400, detail="Enter the four-digit PIN")
    record, tenant_db = await _resolve_public_table_qr(raw_token)
    table = await tenant_db.tables.find_one(
        {"id": record["table_id"], "qr_enabled": {"$ne": False}},
        {"_id": 0, "id": 1},
    )
    if not table:
        raise HTTPException(status_code=404, detail="Table QR is unavailable")
    session = await tenant_db.sessions.find_one(
        {"table_id": table["id"], "status": "active"},
        {"_id": 0, "id": 1, "qr_pin_hash": 1, "qr_pin_attempts": 1, "qr_pin_locked_until": 1},
        sort=[("start_time", -1)],
    )
    if not session or not session.get("qr_pin_hash"):
        raise HTTPException(status_code=409, detail="There is no active session for this table")
    now = datetime.now(timezone.utc)
    locked_until = session.get("qr_pin_locked_until")
    if isinstance(locked_until, datetime) and locked_until.tzinfo is None:
        locked_until = locked_until.replace(tzinfo=timezone.utc)
    if locked_until and locked_until > now:
        raise HTTPException(status_code=429, detail="Too many attempts. Please try again later.")
    candidate = hashlib.sha256(f"{session['id']}:{pin}".encode("utf-8")).hexdigest()
    if not secrets.compare_digest(candidate, session["qr_pin_hash"]):
        attempts = int(session.get("qr_pin_attempts") or 0) + 1
        update = {"qr_pin_attempts": attempts}
        if attempts >= 5:
            update["qr_pin_locked_until"] = now + timedelta(minutes=10)
            update["qr_pin_attempts"] = 0
        await tenant_db.sessions.update_one(
            {"id": session["id"], "status": "active"},
            {"$set": update},
        )
        raise HTTPException(status_code=401, detail="Incorrect PIN")
    await tenant_db.sessions.update_one(
        {"id": session["id"], "status": "active"},
        {"$set": {"qr_pin_attempts": 0, "qr_pin_locked_until": None}},
    )
    settings = SaaSSettings.from_env()
    customer_token = jwt.encode({
        "sub": session["id"], "club_id": record["club_id"],
        "table_id": table["id"], "qr_token_hash": _table_qr_token_hash(raw_token),
        "scope": "table_customer", "type": "access",
        "iat": now, "exp": now + timedelta(hours=8),
    }, settings.jwt_secret, algorithm=settings.jwt_algorithm)
    return {"access_token": customer_token, "token_type": "bearer", "session_id": session["id"]}


async def _resolve_table_customer_token(authorization: str | None):
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(status_code=401, detail="Verify the table PIN first")
    token = authorization.split(" ", 1)[1].strip()
    settings = SaaSSettings.from_env()
    try:
        claims = jwt.decode(token, settings.jwt_secret, algorithms=[settings.jwt_algorithm])
    except jwt.PyJWTError:
        raise HTTPException(status_code=401, detail="Customer access expired. Scan the table QR and enter the PIN again.")
    if claims.get("scope") != "table_customer" or claims.get("type") != "access":
        raise HTTPException(status_code=403, detail="Table customer access required")
    try:
        tenant_db = await get_database_for_club(str(claims.get("club_id") or ""))
    except (LookupError, PermissionError):
        raise HTTPException(status_code=403, detail="Club access is unavailable")
    session = await tenant_db.sessions.find_one(
        {"id": claims.get("sub"), "table_id": claims.get("table_id"), "status": "active"},
        {"_id": 0},
    )
    if not session:
        raise HTTPException(status_code=410, detail="This session has ended")
    table = await tenant_db.tables.find_one(
        {"id": claims.get("table_id"), "qr_enabled": {"$ne": False}},
        {"_id": 0, "id": 1, "table_number": 1, "table_name": 1},
    )
    if not table:
        raise HTTPException(status_code=410, detail="Table QR access is disabled")
    return claims, tenant_db, session, table


@app.get("/api/public/table-customer/me")
async def table_customer_session(authorization: str | None = Header(default=None)):
    claims, tenant_db, session, table = await _resolve_table_customer_token(authorization)
    timezone_token = set_current_timezone("Asia/Kolkata")
    tenant_token = set_tenant_database(tenant_db)
    try:
        preview = await legacy_club_api.finalize_preview(
            session["id"], user={"id": "table-customer", "name": "Table Customer"}
        )
    finally:
        reset_tenant_database(tenant_token)
        reset_current_timezone(timezone_token)
    snapshot = preview.get("freeze_snapshot") or {}
    table_amount = float(snapshot.get("table_amount") or 0)
    if not session.get("game_timer_enabled"):
        table_amount += float(snapshot.get("rd_amount") or 0)
    snacks_amount = float(snapshot.get("snacks_amount") or 0)
    current_total = float(snapshot.get("grand_total_exact") or 0)
    return {
        "table_number": table.get("table_number"),
        "table_name": table.get("table_name"),
        "session_id": session["id"],
        "status": "running",
        "customer_name": session.get("customer_name") or "",
        "player_names": session.get("player_names") or [],
        "player_count": int(session.get("player_count") or len(session.get("player_names") or []) or 0),
        "table_amount": round(table_amount, 2),
        "snacks_amount": round(snacks_amount, 2),
        "current_subtotal": round(current_total, 2),
        "snacks": [
            {"line_id": x.get("line_id"), "name": x.get("name"), "quantity": x.get("quantity"),
             "subtotal": x.get("subtotal"), "approval_status": x.get("approval_status"),
             "prep_status": x.get("prep_status")}
            for x in session.get("snacks", [])
        ],
    }


@app.get("/api/public/table-customer/menu")
async def table_customer_menu(authorization: str | None = Header(default=None)):
    claims, tenant_db, session, table = await _resolve_table_customer_token(authorization)
    items = await tenant_db.snacks.find(
        {"status": {"$ne": "inactive"}},
        {"_id": 0, "id": 1, "name": 1, "price": 1, "category": 1,
         "stock_quantity": 1, "fulfillment_type": 1, "preparation_station": 1},
    ).sort("name", 1).to_list(500)
    return [x for x in items if int(x.get("stock_quantity", 0) or 0) > 0]


@app.post("/api/public/table-customer/snacks")
async def table_customer_add_snack(body: dict = Body(...), authorization: str | None = Header(default=None)):
    claims, tenant_db, session, table = await _resolve_table_customer_token(authorization)
    requested_items = body.get("items")
    if requested_items is None:
        requested_items = [{"snack_id": body.get("snack_id"), "quantity": body.get("quantity", 1)}]
    if not isinstance(requested_items, list) or not requested_items or len(requested_items) > 30:
        raise HTTPException(status_code=400, detail="Choose between 1 and 30 food items")

    normalized = []
    seen_ids = set()
    for row in requested_items:
        if not isinstance(row, dict):
            raise HTTPException(status_code=400, detail="Invalid food item")
        snack_id = str(row.get("snack_id") or "").strip()
        try:
            quantity = int(row.get("quantity", 1))
        except (TypeError, ValueError):
            raise HTTPException(status_code=400, detail="Invalid quantity")
        if not snack_id or quantity < 1 or quantity > 20:
            raise HTTPException(status_code=400, detail="Choose a valid item and quantity")
        if snack_id in seen_ids:
            raise HTTPException(status_code=400, detail="Each food item should appear only once")
        seen_ids.add(snack_id)
        snack = await tenant_db.snacks.find_one(
            {"id": snack_id, "status": {"$ne": "inactive"}},
            {"_id": 0, "id": 1, "name": 1, "stock_quantity": 1},
        )
        if not snack:
            raise HTTPException(status_code=404, detail=f"Food item not found: {snack_id}")
        if int(snack.get("stock_quantity", 0) or 0) < quantity:
            raise HTTPException(status_code=409, detail=f"Insufficient stock for {snack.get('name', 'selected item')}")
        normalized.append({"snack_id": snack_id, "quantity": quantity})

    timezone_token = set_current_timezone("Asia/Kolkata")
    tenant_token = set_tenant_database(tenant_db)
    submitted = []
    try:
        # Each selected item is recorded as its own pending session line so the
        # existing stock reservation and approval lifecycle remain in force.
        for row in normalized:
            result = await legacy_club_api.add_snack_to_session(
                session["id"],
                legacy_club_api.SnackOrderItem(snack_id=row["snack_id"], quantity=row["quantity"]),
                user={"id": "table-customer", "name": "Table Customer"},
            )
            submitted.append(row["snack_id"])
    except Exception:
        # Do not silently claim success if any line could not be added. Already
        # submitted lines remain pending and visible for staff/customer review.
        raise
    finally:
        reset_tenant_database(tenant_token)
        reset_current_timezone(timezone_token)
    return {"ok": True, "approval_status": "pending_approval", "submitted_items": len(submitted), "message": "Order sent to staff for approval."}


@app.get("/api/public/table-qr/{raw_token}/qr.svg")
async def public_table_qr_svg(raw_token: str, request: Request):
    # Validate the token before generating a printable QR image.
    await _resolve_public_table_qr(raw_token)
    try:
        import qrcode
        from qrcode.image.svg import SvgPathImage
    except ImportError:
        raise HTTPException(status_code=503, detail="QR generation dependency is not installed")
    allowed_origins = [x.strip().rstrip("/") for x in os.getenv("SAAS_ALLOWED_ORIGINS", "").split(",") if x.strip()]
    frontend_url = os.getenv("SAAS_FRONTEND_URL", "").strip().rstrip("/")
    referer = request.headers.get("referer", "")
    if referer:
        from urllib.parse import urlparse
        parsed = urlparse(referer)
        referer_origin = f"{parsed.scheme}://{parsed.netloc}".rstrip("/")
        if referer_origin in allowed_origins:
            frontend_url = referer_origin
    if not frontend_url:
        if not allowed_origins:
            raise HTTPException(status_code=500, detail="SAAS_FRONTEND_URL or SAAS_ALLOWED_ORIGINS must be configured")
        frontend_url = allowed_origins[0]
    qr = qrcode.QRCode(box_size=8, border=4)
    qr.add_data(f"{frontend_url}/table/{raw_token}")
    qr.make(fit=True)
    image = qr.make_image(image_factory=SvgPathImage)
    output = io.BytesIO()
    image.save(output)
    return Response(content=output.getvalue(), media_type="image/svg+xml")


# WebSocket authentication is handled inside the tenant-aware endpoint itself.
# Keep it separate from the HTTP router-level dependency so the browser can
# authenticate with its first WebSocket message.
app.add_api_websocket_route(
    "/api/ws/alerts",
    legacy_club_api.staff_alerts_websocket,
)
