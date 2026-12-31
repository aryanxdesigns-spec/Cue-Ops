import asyncio
import time
import hashlib
import re
import requests
import secrets
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError
from dotenv import load_dotenv
from pathlib import Path
from collections import defaultdict, deque
from typing import Literal
ROOT_DIR = Path(__file__).parent
load_dotenv(ROOT_DIR / '.env')

import os
import html
import uuid
import logging
import math
import secrets
from datetime import date, datetime, timezone, timedelta
from zoneinfo import ZoneInfo
import calendar
import io
from typing import List, Optional, Dict

import bcrypt
import jwt
from cryptography.fernet import Fernet, InvalidToken
from fastapi import FastAPI, APIRouter, HTTPException, Depends, Request, Query, WebSocket, WebSocketDisconnect, Body
from fastapi.responses import Response
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from starlette.middleware.cors import CORSMiddleware
from motor.motor_asyncio import AsyncIOMotorClient
from pydantic import BaseModel, Field, EmailStr, field_validator
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Font, PatternFill, Alignment

# ---- DB ----
# The SaaS entrypoint imports this module only as a legacy route collection.
# In SaaS mode it must never read MONGO_URL/DB_NAME or create a legacy client.
SAAS_MODE = os.getenv("CUEOPS_SAAS_MODE") == "1"
if SAAS_MODE:
    from saas_core.config import SaaSSettings
    from saas_core.database import (
        TenantDatabaseProxy, TenantMongoClientProxy, get_active_tenant_databases,
        get_database_for_club, set_tenant_database, reset_tenant_database,
        get_platform_db, initialize_database, close_database,
    )
    from saas_core.provisioning import ensure_platform_indexes
    from saas_core.tenant_context import (
        get_current_timezone, set_current_timezone, reset_current_timezone,
    )

    client = TenantMongoClientProxy()
    db = TenantDatabaseProxy()
    JWT_SECRET = os.getenv("SAAS_JWT_SECRET", "")
    JWT_ALG = os.getenv("SAAS_JWT_ALGORITHM", "HS256")
else:
    mongo_url = os.environ["MONGO_URL"]
    client = AsyncIOMotorClient(mongo_url)
    db = client[os.environ["DB_NAME"]]
    JWT_SECRET = os.environ["JWT_SECRET"]
    JWT_ALG = "HS256"
CLUB_NAME = os.environ.get('CLUB_NAME', 'CueOps')
try:
    CLUB_TIMEZONE = ZoneInfo(os.environ.get('CLUB_TIMEZONE', 'Asia/Kolkata'))
except Exception:
    CLUB_TIMEZONE = ZoneInfo('Asia/Kolkata')


def get_club_timezone():
    if SAAS_MODE:
        return get_current_timezone() or ZoneInfo("Asia/Kolkata")
    return CLUB_TIMEZONE


app = FastAPI(title="CueOps API")
api = APIRouter(prefix="/api")


def _qr_pin_cipher():
    key = os.getenv("CUEOPS_QR_PIN_ENCRYPTION_KEY", "").strip()
    if not key:
        raise HTTPException(status_code=503, detail="QR PIN encryption is not configured. Set CUEOPS_QR_PIN_ENCRYPTION_KEY.")
    try:
        return Fernet(key.encode("ascii"))
    except Exception:
        raise HTTPException(status_code=503, detail="CUEOPS_QR_PIN_ENCRYPTION_KEY is invalid. Use a Fernet-generated key.")


def _encrypt_qr_pin(pin: str) -> str:
    return _qr_pin_cipher().encrypt(pin.encode("utf-8")).decode("ascii")


def _decrypt_qr_pin(value: str | None) -> str | None:
    if not value:
        return None
    try:
        return _qr_pin_cipher().decrypt(value.encode("ascii")).decode("utf-8")
    except (InvalidToken, ValueError, UnicodeError):
        logging.error("Unable to decrypt stored QR PIN")
        return None
security = HTTPBearer(auto_error=False)

import logging
import time

logger = logging.getLogger("api_timing")

async def ensure_performance_indexes():
    await db.sessions.create_index(
        [("status", 1), ("start_time", 1)],
        name="idx_sessions_status_start_time",
    )

@app.middleware("http")
async def log_request_duration(request, call_next):
    start = time.perf_counter()

    response = await call_next(request)

    elapsed_ms = (time.perf_counter() - start) * 1000

    logger.info(
        "API_TIMING method=%s path=%s status=%s duration_ms=%.2f",
        request.method,
        request.url.path,
        response.status_code,
        elapsed_ms,
    )

    return response




# ---- Helpers ----
def hash_password(p: str) -> str:
    return bcrypt.hashpw(p.encode(), bcrypt.gensalt()).decode()

def verify_password(p: str, h: str) -> bool:
    try:
        return bcrypt.checkpw(p.encode(), h.encode())
    except Exception:
        return False


def validate_password_strength(password: str):
    if len(password) < 8:
        raise HTTPException(status_code=400, detail="Password must be at least 8 characters long")
    if not any(char.isalpha() for char in password):
        raise HTTPException(status_code=400, detail="Password must contain at least one letter")
    if not any(char.isdigit() for char in password):
        raise HTTPException(status_code=400, detail="Password must contain at least one number")
    if not any(not char.isalnum() for char in password):
        raise HTTPException(status_code=400, detail="Password must contain at least one symbol")


def create_token(user_id: str, email: str, role: str, days: int = 7) -> str:
    payload = {
        "sub": user_id, "email": email, "role": role,
        "exp": datetime.now(timezone.utc) + timedelta(days=days),
        "type": "access",
    }
    return jwt.encode(payload, JWT_SECRET, algorithm=JWT_ALG)

def now_utc():
    return datetime.now(timezone.utc)

def local_now():
    return now_utc().astimezone(get_club_timezone())


async def _generate_invoice_no():
    """Generate a unique, yearly sequential invoice number across all invoice types."""
    year = local_now().strftime("%y")
    counter = await db.counters.find_one_and_update(
        {"_id": f"invoice_sequence_{year}"},
        {"$inc": {"sequence": 1}},
        upsert=True,
        return_document=ReturnDocument.AFTER,
    )
    sequence = int(counter["sequence"])
    letter_index = (sequence - 1) // 999
    number = ((sequence - 1) % 999) + 1
    # Continue alphabetically if a year ever exceeds 999 invoices per letter.
    letters = ""
    value = letter_index
    while True:
        letters = chr(ord("A") + (value % 26)) + letters
        value = value // 26 - 1
        if value < 0:
            break
    return f"INV-{letters}{number:03d}-{year}"


def local_day_range(day=None):
    day = day or local_now().date()

    start_local = datetime.combine(
        day,
        datetime.min.time(),
        tzinfo=get_club_timezone()
    )

    end_local = start_local + timedelta(days=1)

    return (
        start_local.astimezone(timezone.utc),
        end_local.astimezone(timezone.utc)
    )

def iso(dt: datetime) -> str:
    return dt.isoformat()


# ---- Fixed-block game timer billing (PS5 has no per-minute overtime) ----
DEFAULT_GAME_PRICING = {
    "snooker": {"players": {"2": 170, "3": 170, "4": 180, "5": 220, "6": 260}, "extra_minute": 5},
    "mini_snooker": {"players": {"2": 110, "3": 120, "4": 130, "5": 140, "6": 150}, "extra_minute": 5},
    "pool": {"package_30": 130, "package_60": 250},
    "ps5": {"hourly_rate": None, "players": {"1": 129, "2": 199, "3": 299, "4": 369}},
    "rd_price": 20,
}

async def _get_game_pricing():
    saved = await db.settings.find_one({"key": "game_pricing"}, {"_id": 0})
    value = (saved or {}).get("value") or {}
    # Merge defaults so newly introduced fields remain available on older configs.
    result = {**DEFAULT_GAME_PRICING, **value}
    for game in ("snooker", "mini_snooker"):
        result[game] = {**DEFAULT_GAME_PRICING[game], **(value.get(game) or {})}
        result[game]["players"] = {**DEFAULT_GAME_PRICING[game]["players"], **(value.get(game, {}).get("players") or {})}
    for game in ("pool", "ps5"):
        result[game] = {**DEFAULT_GAME_PRICING[game], **(value.get(game) or {})}
    return result


def _game_type(session_or_table):
    # Preserve unknown/separate game identifiers (including PS5) rather than
    # accidentally routing them through the regular-table timer billing.
    return (session_or_table or {}).get("game_type") or "snooker"


def _fixed_block_price(game_type: str, player_count: int, duration_minutes: int, pricing=None) -> float:
    pricing = pricing or DEFAULT_GAME_PRICING
    if game_type == "pool":
        if duration_minutes == 30:
            return float(pricing["pool"]["package_30"])
        if duration_minutes == 60:
            return float(pricing["pool"]["package_60"])
        raise HTTPException(status_code=400, detail="Pool packages are 30 or 60 minutes")
    rates = pricing.get(game_type, {}).get("players", {})
    base = rates.get(str(player_count), rates.get(player_count))
    if base is None:
        raise HTTPException(status_code=400, detail="Choose a valid player count")
    if game_type == "ps5":
        # PS5 player rates are hourly prices; fixed blocks are prorated by duration.
        return round(float(base) * int(duration_minutes) / 60.0, 2)
    extra_rate = float(pricing.get(game_type, {}).get("extra_minute", 5))
    return float(base) + max(0, duration_minutes - 30) * extra_rate


def _dt_seconds_since(value, now, multiplier=1):
    """Elapsed session time, optionally accelerated for authorized test sessions."""
    if not value:
        return 0.0
    try:
        start = datetime.fromisoformat(value)
        speed = max(1.0, min(120.0, float(multiplier or 1)))
        return max(0.0, (now - start).total_seconds()) * speed
    except (TypeError, ValueError):
        return 0.0


def _game_timer_played_seconds(session, now=None):
    now = now or now_utc()
    total = 0.0
    for segment in session.get("game_billing_segments", []):
        if segment.get("kind") == "fixed":
            played = float(segment.get("played_seconds", 0))
            if segment.get("started_at") and not session.get("is_paused"):
                played += _dt_seconds_since(segment.get("started_at"), now, session.get("test_time_multiplier", 1))
            total += played
        elif segment.get("kind") == "countup":
            total += float(segment.get("elapsed_seconds", 0))
            if segment.get("started_at") and not session.get("is_paused"):
                total += _dt_seconds_since(segment.get("started_at"), now, session.get("test_time_multiplier", 1))
    return max(0, int(total))


def _billing_segment_rate_per_minute(segment):
    """Resolve a count-up segment's configured rate without losing hourly pricing."""
    unit = segment.get("billing_unit")
    if unit == "per_hour" and segment.get("configured_hour_rate") is not None:
        return max(0.0, float(segment.get("configured_hour_rate") or 0) / 60.0)
    if unit == "per_minute" and segment.get("configured_minute_rate") is not None:
        return max(0.0, float(segment.get("configured_minute_rate") or 0))
    if segment.get("rate_per_minute") is not None:
        return max(0.0, float(segment.get("rate_per_minute") or 0))
    return 5.0


def _game_timer_amount(session, now=None):
    """Return the sum of every fixed block and every count-up segment."""
    now = now or now_utc()
    total = 0.0
    for seg in session.get("game_billing_segments", []) or []:
        if seg.get("kind") == "fixed":
            total += float(seg.get("amount", 0) or 0)
        elif seg.get("kind") == "countup":
            seconds = float(seg.get("elapsed_seconds", 0) or 0)
            if seg.get("started_at") and not session.get("is_paused"):
                seconds += _dt_seconds_since(seg.get("started_at"), now, session.get("test_time_multiplier", 1))
            total += ((int(seconds) + 59) // 60) * _billing_segment_rate_per_minute(seg)
    converted_membership_charge = (
        float(session.get("membership_extra_player_charge", 0) or 0)
        if session.get("membership_converted") else 0.0
    )
    return round(
        total + float(session.get("rd_amount", 0) or 0) + converted_membership_charge,
        2,
    )


def _game_timer_segment_summary(session, now=None):
    """Stable, invoice-safe breakdown of all timer blocks in chronological order."""
    now = now or now_utc()
    rows = []
    total_seconds = 0
    total_amount = 0.0
    for index, seg in enumerate(session.get("game_billing_segments", []) or [], start=1):
        kind = seg.get("kind")
        if kind == "fixed":
            seconds = float(seg.get("played_seconds", 0) or 0)
            if seg.get("started_at") and not session.get("is_paused"):
                seconds += _dt_seconds_since(seg.get("started_at"), now, session.get("test_time_multiplier", 1))
            amount = float(seg.get("amount", 0) or 0)
            label = f"Timer block {index}"
        elif kind == "countup":
            seconds = float(seg.get("elapsed_seconds", 0) or 0)
            if seg.get("started_at") and not session.get("is_paused"):
                seconds += _dt_seconds_since(seg.get("started_at"), now, session.get("test_time_multiplier", 1))
            amount = ((int(seconds) + 59) // 60) * _billing_segment_rate_per_minute(seg)
            label = f"Extra time {index}"
        else:
            continue
        seconds = max(0, int(seconds))
        total_seconds += seconds
        total_amount += amount
        rows.append({
            "id": seg.get("id") or f"segment-{index}",
            "kind": kind,
            "label": label,
            "duration_seconds": seconds,
            "duration_minutes": int(seconds // 60),
            "amount": round(amount, 2),
            "status": seg.get("status") or ("active" if seg.get("started_at") else "completed"),
        })
    return {
        "segments": rows,
        "duration_seconds": total_seconds,
        "duration_minutes": int(total_seconds // 60),
        "table_amount": round(
            total_amount
            + float(session.get("rd_amount", 0) or 0)
            + (float(session.get("membership_extra_player_charge", 0) or 0) if session.get("membership_converted") else 0.0),
            2,
        ),
    }


def _pause_game_timer(session, now):
    updates = {}
    segments = list(session.get("game_billing_segments", []))
    mode = session.get("timer_mode")
    if mode == "countdown" and session.get("timer_started_at"):
        elapsed = _dt_seconds_since(session.get("timer_started_at"), now, session.get("test_time_multiplier", 1))
        remaining = max(0, int(float(session.get("timer_remaining_seconds", 0)) - elapsed))
        if segments and segments[-1].get("kind") == "fixed" and segments[-1].get("started_at"):
            segments[-1]["played_seconds"] = float(segments[-1].get("played_seconds", 0)) + min(elapsed, float(session.get("timer_remaining_seconds", 0)))
            segments[-1]["started_at"] = None
        updates.update({"timer_remaining_seconds": remaining, "timer_started_at": None})
    elif mode == "countup" and segments and segments[-1].get("kind") == "countup" and segments[-1].get("started_at"):
        segments[-1]["elapsed_seconds"] = float(segments[-1].get("elapsed_seconds", 0)) + _dt_seconds_since(segments[-1]["started_at"], now, session.get("test_time_multiplier", 1))
        segments[-1]["started_at"] = None
        updates["timer_started_at"] = None
    if segments:
        updates["game_billing_segments"] = segments
    return updates


def _resume_game_timer(session, now):
    updates = {}
    segments = list(session.get("game_billing_segments", []))
    if session.get("timer_mode") == "countdown" and int(session.get("timer_remaining_seconds", 0)) > 0:
        updates["timer_started_at"] = iso(now)
        if segments and segments[-1].get("kind") == "fixed":
            segments[-1]["started_at"] = iso(now)
    elif session.get("timer_mode") == "countup" and segments and segments[-1].get("kind") == "countup":
        segments[-1]["started_at"] = iso(now)
        updates["timer_started_at"] = iso(now)
    if segments:
        updates["game_billing_segments"] = segments
    return updates


async def _sync_game_timer(session, now=None):
    """Persist countdown expiry so the server, not the browser, decides when play time ends."""
    if not session or not session.get("game_timer_enabled"):
        return session
    now = now or now_utc()
    if session.get("timer_mode") == "countdown" and not session.get("is_paused") and session.get("timer_started_at"):
        elapsed = _dt_seconds_since(session.get("timer_started_at"), now, session.get("test_time_multiplier", 1))
        remaining = max(0, int(float(session.get("timer_remaining_seconds", 0)) - elapsed))
        if remaining <= 0:
            segments = list(session.get("game_billing_segments", []))
            if segments and segments[-1].get("kind") == "fixed":
                seg = segments[-1]
                seg["played_seconds"] = float(seg.get("played_seconds", 0)) + float(session.get("timer_remaining_seconds", 0))
                seg["started_at"] = None
                seg["status"] = "completed"
            updates = {
                "timer_mode": "awaiting_decision",
                "timer_remaining_seconds": 0,
                "timer_started_at": None,
                # Preserve the actual expiry instant, not the time a request or
                # background worker happened to notice that the timer had expired.
                "timer_expired_at": iso(
                    datetime.fromisoformat(session["timer_started_at"])
                    + timedelta(seconds=float(session.get("timer_remaining_seconds", 0) or 0)
                                / max(1.0, min(120.0, float(session.get("test_time_multiplier", 1) or 1))))
                ),
                "game_billing_segments": segments,
            }
            await db.sessions.update_one({"id": session["id"], "status": "active"}, {"$set": updates})
            session.update(updates)
            table_label = session.get("table_number") or session.get("table_name") or session.get("table_id") or "Unknown table"
            await record_activity(
                {"id": "system-timer", "name": "System", "role": "system"},
                "session.timer_expired", "sessions",
                f"Game timer expired on {table_label}",
                {"record_type": "session", "record_id": session.get("id"), "table_id": session.get("table_id"), "table_name": table_label, "new": {"timer_mode": "awaiting_decision", "timer_remaining_seconds": 0}},
            )
        # Keep the persisted remaining value paired with the original timer_started_at.
        # The client and server both derive the live remainder from that same anchor.
    return session


def _game_management_player(game, player_count):
    return next((p for p in (game or {}).get("player_options", []) if int(p.get("players", -1)) == int(player_count)), None)


def _enabled_game_options(game, player_count):
    player = _game_management_player(game, player_count)
    return [o for o in (player or {}).get("pricing_options", []) if o.get("enabled", True) is not False]


def _game_time_rate(option):
    unit = option.get("billing_unit", "per_minute")
    if unit == "per_hour":
        return float(option.get("hour_rate", 0)) / 60.0
    return float(option.get("minute_rate", 0))


def _new_fixed_segment(game_type, player_count, duration_minutes, now, pricing=None):
    pricing = pricing or DEFAULT_GAME_PRICING
    amount = _fixed_block_price(game_type, player_count, duration_minutes, pricing)
    return {
        "id": str(uuid.uuid4()),
        "kind": "fixed",
        "duration_minutes": int(duration_minutes),
        "duration_seconds": int(duration_minutes) * 60,
        "played_seconds": 0,
        "amount": amount,
        "rate_per_minute": float(pricing.get(game_type, {}).get("extra_minute", 5)),
        "started_at": iso(now),
        "status": "active",
    }

# ---- Models ----
class GamePricingUpdate(BaseModel):
    pricing: Dict

class LoginReq(BaseModel):
    email: EmailStr
    password: str

class ForgotPasswordReq(BaseModel):
    email: EmailStr
    club_code: Optional[str] = None


class ResetPasswordReq(BaseModel):
    token: str
    password: str
    club_code: Optional[str] = None

class TableTypeIn(BaseModel):
    name: str
    size: str
    supported_games: List[str]
    status: Literal["active", "inactive"] = "active"

class TableTypeUpdate(BaseModel):
    name: Optional[str] = None
    size: Optional[str] = None
    supported_games: Optional[List[str]] = None
    status: Optional[Literal["active", "inactive"]] = None

class TableIn(BaseModel):
    table_number: str
    table_name: str
    table_size: str = "large"
    table_type_id: Optional[str] = None
    table_type_name: Optional[str] = None
    supported_games: Optional[List[str]] = None
    hourly_rate: float = 0
    status: str = "available"  # available | running | reserved | maintenance

class PS5StationIn(BaseModel):
    table_number: str
    table_name: str
    status: Literal["available", "maintenance"] = "available"

class PS5StationUpdate(BaseModel):
    table_number: Optional[str] = None
    table_name: Optional[str] = None
    status: Optional[Literal["available", "maintenance"]] = None

class PS5BookingCreate(BaseModel):
    customer_name: str
    phone: Optional[str] = ""
    table_id: Optional[str] = None
    game_type: Optional[str] = "ps5"
    start_at: str
    end_at: str
    player_count: int = Field(ge=1, le=6)
    membership_id: Optional[str] = None
    notes: Optional[str] = ""

class TableUpdate(BaseModel):
    table_number: Optional[str] = None
    table_name: Optional[str] = None
    hourly_rate: Optional[float] = None
    status: Optional[str] = None
    table_size: Optional[str] = None
    table_type_id: Optional[str] = None
    table_type_name: Optional[str] = None
    supported_games: Optional[List[str]] = None

class SnackIn(BaseModel):
    name: str
    category: str
    price: float = Field(ge=0, allow_inf_nan=False)
    stock_quantity: int = Field(default=10, ge=0)
    image_url: Optional[str] = None
    fulfillment_type: Literal["instant", "preparation"] = "instant"
    preparation_station: Optional[str] = "Kitchen"

    @field_validator("name", "category", mode="before")
    @classmethod
    def validate_required_text(cls, value):
        if not isinstance(value, str):
            raise ValueError("Must be a non-empty string")
        value = value.strip()
        if not value:
            raise ValueError("Must not be empty")
        return value

class SnackUpdate(BaseModel):
    name: Optional[str] = None
    category: Optional[str] = None
    price: Optional[float] = None
    stock_quantity: Optional[int] = Field(default=None, ge=0)
    image_url: Optional[str] = None
    fulfillment_type: Optional[Literal["instant", "preparation"]] = None
    preparation_station: Optional[str] = None

class CategoryIn(BaseModel):
    name: str

class SessionStart(BaseModel):
    table_id: str
    customer_name: Optional[str] = ""
    customer_phone: Optional[str] = ""
    player_names: List[str] = Field(default_factory=list, max_length=6)
    notes: Optional[str] = ""
    billing_type: Literal["normal", "membership"] = "normal"
    membership_id: Optional[str] = None
    booking_id: Optional[str] = None
    player_count: Optional[int] = Field(default=2, ge=1, le=6)
    rd_selected: bool = False
    duration_minutes: Optional[int] = Field(default=30, ge=1, le=1440)
    game_type: Optional[str] = None
    billing_mode: Optional[Literal["fixed_duration", "time_based"]] = None
    happy_hours_decision: Optional[Literal["apply", "skip", "none"]] = None

    @field_validator("player_names", mode="before")
    @classmethod
    def clean_player_names(cls, value):
        if value is None:
            return []
        if not isinstance(value, list):
            raise ValueError("Player names must be a list")
        return [str(name or "").strip() for name in value]

class HappyHoursPackageIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    game_ids: List[str] = Field(min_items=1)
    discount_type: Literal["percent", "fixed"]
    discount_value: float = Field(gt=0)
    weekdays: List[int] = Field(min_items=1)
    start_time: str
    end_time: str
    is_active: bool = True

    @field_validator("weekdays")
    @classmethod
    def validate_weekdays(cls, value):
        if any(day < 0 or day > 6 for day in value):
            raise ValueError("Weekdays must be between 0 (Monday) and 6 (Sunday)")
        if len(set(value)) != len(value):
            raise ValueError("Duplicate weekdays are not allowed")
        return sorted(value)

    @field_validator("start_time", "end_time")
    @classmethod
    def validate_time(cls, value):
        if not re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d", value):
            raise ValueError("Time must use HH:MM format")
        return value

    @field_validator("discount_value")
    @classmethod
    def validate_discount_value(cls, value, info):
        if info.data.get("discount_type") == "percent" and value > 100:
            raise ValueError("Percentage discount cannot exceed 100")
        return round(float(value), 2)

    @field_validator("name")
    @classmethod
    def clean_name(cls, value):
        value = value.strip()
        if not value:
            raise ValueError("Package name is required")
        return value


class TimerExtend(BaseModel):
    duration_minutes: int = Field(ge=1, le=1440)

class MembershipCreate(BaseModel):
    member_name: str
    phone: Optional[str] = ""
    plan: Literal["bronze", "silver", "gold", "platinum"]

class MembershipPackageIn(BaseModel):
    name: str
    price: float = Field(ge=0)
    game_ids: List[str] = Field(min_items=1)
    total_credit_mode: Literal["shared", "per_game"]
    shared_total_hours: Optional[int] = Field(default=None, ge=1)
    game_total_hours: Dict[str, int] = Field(default_factory=dict)
    daily_limit_mode: Literal["shared", "per_game"]
    shared_daily_minutes: Optional[int] = Field(default=None, ge=1)
    game_daily_minutes: Dict[str, int] = Field(default_factory=dict)
    validity_days: int = Field(default=30, gt=0)
    description: Optional[str] = ""
    is_active: bool = True

class ManagedMemberIn(BaseModel):
    member_name: str
    phone: str
    package_id: str
    payment_method: Literal["cash", "upi", "card", "bank", "credit"] = "cash"

class ManagedMemberUpdate(BaseModel):
    member_name: Optional[str] = None
    phone: Optional[str] = None
    package_id: Optional[str] = None
    status: Optional[Literal["active", "inactive"]] = None

class SnackOrderItem(BaseModel):
    snack_id: str
    quantity: int

class FoodOrderCreate(BaseModel):
    customer_name: Optional[str] = ""
    items: List[SnackOrderItem]
    discount: float = 0
    payment_method: Optional[str] = None
    customer_id: Optional[str] = None
    # Food Only sales are completed at checkout; table orders remain pending.
    status: Literal["pending", "completed"] = "pending"

class FoodOrderAttach(BaseModel):
    table_id: str
    customer_name: Optional[str] = ""
    customer_phone: Optional[str] = ""
    player_names: List[str] = Field(default_factory=list, max_length=6)
    # PS5 is a valid game type when starting a session from a food order.
    game_type: Optional[str] = None
    billing_mode: Optional[Literal["fixed_duration", "time_based"]] = None
    # Membership billing is supported only for PS5 and is validated by start_session.
    billing_type: Literal["normal", "membership"] = "normal"
    membership_id: Optional[str] = None
    # PS5 supports 1-4 players; cue sports are validated by start_session.
    player_count: Optional[int] = Field(default=2, ge=1, le=6)
    rd_selected: bool = False
    duration_minutes: Optional[int] = Field(default=30, ge=1, le=1440)
    happy_hours_decision: Optional[Literal["apply", "skip", "none"]] = None

    @field_validator("player_names", mode="before")
    @classmethod
    def clean_player_names(cls, value):
        if value is None:
            return []
        if not isinstance(value, list):
            raise ValueError("Player names must be a list")
        return [str(name or "").strip() for name in value]

class FreezeSnapshot(BaseModel):
    end_time: str
    duration_seconds: Optional[int] = None
    duration_minutes: int
    table_amount: float
    snacks_amount: Optional[float] = None
    grand_total_exact: Optional[float] = None
    grand_total: Optional[int] = None

class SessionEnd(BaseModel):
    discount: float = 0.0
    tax_percent: float = 0.0
    payment_method: str = "cash"
    payment_notes: Optional[str] = ""
    payments: Optional[List[dict]] = None
    freeze_snapshot: Optional[FreezeSnapshot] = None
    automatic_end: bool = False


# ---- Expense Categories ----

DEFAULT_EXPENSE_CATEGORIES = [
    {
        "name": "Fixed Expenses",
        "subcategories": [
            "Rent",
            "Salary",
            "Electricity",
            "Water",
            "Internet",
            "Security",
            "Insurance",
            "Software",
        ],
    },
    {
        "name": "Equipment",
        "subcategories": [
            "Cloth",
            "Cushion",
            "Cue Repair",
            "Cue Tips",
            "Balls",
            "Chalk",
            "Pocket Repair",
            "Lighting",
        ],
    },
    {
        "name": "Food & Beverage Purchases",
        "subcategories": [
            "Snacks",
            "Beverages",
            "Kitchen Supplies",
        ],
    },
    {
        "name": "Operations",
        "subcategories": [
            "Cleaning",
            "Consumables",
            "Stationery",
        ],
    },
    {
        "name": "Marketing",
        "subcategories": [
            "Ads",
            "Print",
            "Digital",
            "Events",
        ],
    },
    {
        "name": "Maintenance",
        "subcategories": [
            "Table Service",
            "AC/HVAC",
            "Plumbing",
            "General",
        ],
    },
    {
        "name": "Taxes & Finance",
        "subcategories": [
            "GST",
            "Bank Fees",
            "Interest",
        ],
    },
    {
        "name": "Tournament Expenses",
        "subcategories": [
            "Prize Money",
            "Trophies",
            "Refreshments",
        ],
    },
    {
        "name": "Miscellaneous",
        "subcategories": [
            "Other",
        ],
    },
]

PAYMENT_METHODS = ["cash", "upi", "card", "bank", "credit"]

class ExpenseCategoryCreate(BaseModel):
    name: str


class ExpenseCategoryUpdate(BaseModel):
    name: str


class ExpenseSubcategoryCreate(BaseModel):
    name: str


class ExpenseSubcategoryUpdate(BaseModel):
    name: str

class ExpenseIn(BaseModel):
    date: str  # ISO date
    category: str
    subcategory: Optional[str] = ""
    amount: float
    payment_method: str = "cash"
    vendor_id: Optional[str] = None
    vendor_name: Optional[str] = ""
    notes: Optional[str] = ""
    bill_url: Optional[str] = ""
    recurring: bool = False
    recurring_frequency: Optional[str] = None  # monthly | weekly | yearly

class ExpenseUpdate(BaseModel):
    date: Optional[str] = None
    category: Optional[str] = None
    subcategory: Optional[str] = None
    amount: Optional[float] = None
    payment_method: Optional[str] = None
    vendor_id: Optional[str] = None
    vendor_name: Optional[str] = None
    notes: Optional[str] = None
    bill_url: Optional[str] = None

class VendorIn(BaseModel):
    name: str
    contact: Optional[str] = ""
    phone: Optional[str] = ""
    email: Optional[str] = ""
    address: Optional[str] = ""
    category: Optional[str] = ""
    notes: Optional[str] = ""

class RecurringIn(BaseModel):
    name: str
    category: str
    subcategory: Optional[str] = ""
    amount: float
    payment_method: str = "cash"
    vendor_id: Optional[str] = None
    vendor_name: Optional[str] = ""
    frequency: str = "monthly"  # monthly | weekly | yearly
    day_of_month: int = 1
    active: bool = True
    notes: Optional[str] = ""


# ---- Expense Category Migration ----

async def ensure_expense_categories():
    existing = await db.expense_categories.find(
        {},
        {"_id": 0}
    ).to_list(1000)

    now = iso(now_utc())

    # If categories already exist in the NEW structure,
    # don't recreate them.
    if existing and all(
        "id" in c and
        "name" in c and
        "subcategories" in c
        for c in existing
    ):
        print("Expense categories already migrated. Skipping migration.")
        return

    # Build categories from the default structure.
    category_map = {}

    for index, category in enumerate(
        DEFAULT_EXPENSE_CATEGORIES,
        start=1
    ):
        category_id = str(uuid.uuid4())

        subcategories = []

        for sub_name in category["subcategories"]:
            subcategories.append({
                "id": str(uuid.uuid4()),
                "name": sub_name,
                "active": True,
                "created_at": now,
            })

        category_map[category["name"].lower()] = {
            "id": category_id,
            "name": category["name"],
            "active": True,
            "sort_order": index,
            "subcategories": subcategories,
            "created_at": now,
            "updated_at": now,
        }

    # Convert any OLD category/subcategory records.
    for old in existing:
        old_category = (old.get("category") or "").strip()
        old_subcategory = (old.get("subcategory") or "").strip()

        if not old_category:
            continue

        category_key = old_category.lower()

        # Create custom category if it isn't one
        # of our default categories.
        if category_key not in category_map:
            category_map[category_key] = {
                "id": str(uuid.uuid4()),
                "name": old_category,
                "active": True,
                "sort_order": len(category_map) + 1,
                "subcategories": [],
                "created_at": now,
                "updated_at": now,
            }

        # Preserve old subcategory.
        if old_subcategory:
            existing_subcategories = {
                s["name"].lower()
                for s in category_map[category_key]["subcategories"]
            }

            if old_subcategory.lower() not in existing_subcategories:
                category_map[category_key]["subcategories"].append({
                    "id": str(uuid.uuid4()),
                    "name": old_subcategory,
                    "active": True,
                    "created_at": now,
                })

    categories = list(category_map.values())

    # Rebuild sort order.
    for index, category in enumerate(categories, start=1):
        category["sort_order"] = index

    # Replace old category documents with the
    # new category structure.
    await db.expense_categories.delete_many({})

    if categories:
        await db.expense_categories.insert_many(categories)

    print(
        f"Migrated {len(categories)} expense categories "
        f"to the new structure."
    )

USER_CACHE = {}
USER_CACHE_TTL = 30  # seconds

# ---- Auth dependency ----
async def get_current_user(
    credentials: HTTPAuthorizationCredentials = Depends(security)
):
    if not credentials or not credentials.credentials:
        raise HTTPException(status_code=401, detail="Not authenticated")

    token = credentials.credentials
    try:
        payload = jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALG])
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=401, detail="Token expired")
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=401, detail="Invalid token")

    # SaaS access tokens are always tenant-scoped. The router-level
    # bind_tenant_database dependency has already resolved and validated
    # this club's database before this user lookup can execute.
    if SAAS_MODE and (
        payload.get("type") != "access"
        or payload.get("scope") != "club"
        or not isinstance(payload.get("club_id"), str)
    ):
        raise HTTPException(status_code=403, detail="Club access token required")

    user_id = payload.get("sub")
    if not isinstance(user_id, str):
        raise HTTPException(status_code=401, detail="Invalid token claims")

    cache_key = (payload.get("club_id"), user_id) if SAAS_MODE else user_id
    now = time.monotonic()
    cached = USER_CACHE.get(cache_key)
    if cached:
        user, cached_at = cached
        if now - cached_at < USER_CACHE_TTL:
            return user
        USER_CACHE.pop(cache_key, None)

    user = await db.users.find_one(
        {"id": user_id},
        {"_id": 0, "password_hash": 0}
    )
    if not user:
        raise HTTPException(status_code=401, detail="User not found")

    if SAAS_MODE:
        user["club_id"] = payload.get("club_id")
    USER_CACHE[cache_key] = (user, now)
    return user


def _invalidate_user_cache(user_id: str):
    if SAAS_MODE:
        # The cache is keyed by (club_id, user_id); clearing is intentionally
        # conservative because the current route context is tenant-bound.
        USER_CACHE.clear()
    else:
        USER_CACHE.pop(user_id, None)


async def _sync_saas_login_identity(user_record: dict):
    """Upsert the platform login index for a user inside the current tenant."""
    if not SAAS_MODE:
        return

    from saas_core.database import get_current_tenant_database, get_platform_db

    metadata = await db.settings.find_one(
        {"key": "saas_club_metadata"},
        {"_id": 0, "club_id": 1},
    )
    if not metadata or not metadata.get("club_id"):
        raise RuntimeError("Tenant metadata is missing its platform club ID")

    tenant_db = get_current_tenant_database()
    email = str(user_record.get("email", "")).strip().lower()
    role = "club_admin" if user_record.get("role") == "admin" else "staff"
    await get_platform_db().login_identities.update_one(
        {"club_id": metadata["club_id"], "email_normalized": email},
        {"$set": {
            "club_id": metadata["club_id"],
            "database_name": tenant_db.name,
            "user_id": user_record["id"],
            "email_normalized": email,
            "role": role,
            "status": "active",
            "updated_at": now_utc(),
        }, "$setOnInsert": {"created_at": now_utc()}},
        upsert=True,
    )


async def _deactivate_saas_login_identity(user_record: dict):
    if not SAAS_MODE:
        return

    from saas_core.database import get_platform_db

    metadata = await db.settings.find_one(
        {"key": "saas_club_metadata"},
        {"_id": 0, "club_id": 1},
    )
    if not metadata or not metadata.get("club_id"):
        raise RuntimeError("Tenant metadata is missing its platform club ID")
    await get_platform_db().login_identities.update_one(
        {
            "club_id": metadata["club_id"],
            "email_normalized": str(user_record.get("email", "")).strip().lower(),
        },
        {"$set": {"status": "inactive", "updated_at": now_utc()}},
    )

def require_admin(user=Depends(get_current_user)):
    if user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Admin only")
    return user

@app.get("/api/diagnostics/mongodb-latency")
async def mongodb_latency(
    current_user=Depends(require_admin)):
    
    """Temporary diagnostic: measure MongoDB round-trip latency."""
    samples = []

    try:
        for _ in range(10):
            start = time.perf_counter()
            await db.command("ping")
            samples.append(round((time.perf_counter() - start) * 1000, 2))

        ordered = sorted(samples)

        return {
            "samples_ms": samples,
            "min_ms": min(samples),
            "max_ms": max(samples),
            "average_ms": round(sum(samples) / len(samples), 2),
            "p95_ms": ordered[min(len(ordered) - 1, 8)],
        }

    except Exception:
        logger.exception("MongoDB latency diagnostic failed")
        raise HTTPException(
            status_code=503,
            detail="MongoDB diagnostic failed. Check Railway logs."
        )


# CueOps granular staff permissions. New permissions are opt-in; legacy permissions
# are retained as compatibility aliases during migration.
DEFAULT_STAFF_PERMISSIONS = {
    "view_dashboard": True, "view_tables": True, "view_bookings": True,
    "view_memberships": True, "view_sessions": True, "view_snacks": True,
    "view_food_orders": True, "view_kitchen": True, "view_expenses": True,
    "view_reports": True, "view_settings": True, "view_credit": True,
    "view_games": True, "view_table_types": True,
    "view_qr": True, "view_activity_log": False,
    "view_staff": False,
    "view_dashboard_financials": False, "view_revenue": False,
    "view_profit": False, "view_qr_pin": False,
    "view_customer_sensitive_data": False,
    "reports_export": False, "credit_export": False, "credit_import": False,
    "tables_create": False, "tables_edit": False, "tables_delete": False,
    "table_types_create": False, "table_types_edit": False, "table_types_delete": False,
    "table_types_assign_games": False,
    "games_create": False, "games_edit": False, "games_deactivate": False,
    "games_manage_pricing": False,
    "qr_download_print": False, "qr_enable_disable": False, "qr_regenerate": False,
    "bookings_create": False, "bookings_cancel": False,
    "ps5_create_booking": False, "ps5_cancel_booking": False,
    "sessions_start": False, "sessions_pause": False, "sessions_resume": False,
    "sessions_extend": False, "sessions_end": False, "sessions_clear": False,
    "sessions_add_snacks": False, "sessions_remove_snacks": False,
    "memberships_create_member": False, "memberships_edit_member": False,
    "memberships_delete_member": False, "memberships_manage_packages": False,
    "snacks_create": False, "snacks_edit": False, "snacks_delete": False,
    "snacks_manage_categories": False,
    "food_orders_create": False,
    "food_orders_complete": False, "food_orders_cancel": False,
    "food_orders_attach": False, "food_orders_start_table": False,
    "kitchen_approve_orders": False, "kitchen_update_status": False,
    "expenses_create": False, "expenses_edit": False, "expenses_delete": False,
    "expenses_manage_setup": False,
    "credit_create_customer": False, "credit_edit_customer": False,
    "credit_delete_customer": False, "credit_record_payment": False,
    "settings_update": False,
    "view_happy_hours": False, "happy_hours_create": False,
    "happy_hours_edit": False, "happy_hours_delete": False,
    "view_live_tv": False, "live_tv_create": False, "live_tv_edit": False,
    "live_tv_delete": False, "live_tv_rotate_link": False,
    "view_staff": False, "staff_create": False, "staff_edit": False,
    "staff_deactivate": False, "staff_manage_roles": False,
    "staff_assign_permissions": False, "staff_reset_password": False,
    # Legacy station keys remain accepted for old records but are not exposed as a
    # separate PS5 resource permission in the new UI.
    "view_ps5": True, "ps5_stations_create": False,
    "ps5_stations_edit": False, "ps5_stations_delete": False,
}
ALL_PERMISSIONS = list(DEFAULT_STAFF_PERMISSIONS.keys())

PERMISSION_PARENT = {}
def _bind_permission_parent(parent, children):
    for child in children:
        PERMISSION_PARENT[child] = parent
_bind_permission_parent("view_tables", ("tables_create", "tables_edit", "tables_delete"))
_bind_permission_parent("view_table_types", ("table_types_create", "table_types_edit", "table_types_delete", "table_types_assign_games"))
_bind_permission_parent("view_games", ("games_create", "games_edit", "games_deactivate", "games_manage_pricing"))
_bind_permission_parent("view_bookings", ("bookings_create", "bookings_cancel", "ps5_create_booking", "ps5_cancel_booking"))
_bind_permission_parent("view_sessions", ("sessions_start", "sessions_pause", "sessions_resume", "sessions_extend", "sessions_end", "sessions_clear", "sessions_add_snacks", "sessions_remove_snacks"))
_bind_permission_parent("view_memberships", ("memberships_create_member", "memberships_edit_member", "memberships_delete_member", "memberships_manage_packages"))
_bind_permission_parent("view_snacks", ("snacks_create", "snacks_edit", "snacks_delete", "snacks_manage_categories"))
_bind_permission_parent("view_food_orders", ("food_orders_create", "food_orders_complete", "food_orders_cancel", "food_orders_attach", "food_orders_start_table"))
_bind_permission_parent("view_kitchen", ("kitchen_approve_orders", "kitchen_update_status"))
_bind_permission_parent("view_expenses", ("expenses_create", "expenses_edit", "expenses_delete", "expenses_manage_setup"))
_bind_permission_parent("view_credit", ("credit_create_customer", "credit_edit_customer", "credit_delete_customer", "credit_record_payment", "credit_export", "credit_import"))
_bind_permission_parent("view_reports", ("view_revenue", "view_profit", "reports_export"))
_bind_permission_parent("view_dashboard", ("view_dashboard_financials",))
_bind_permission_parent("view_qr", ("qr_download_print", "qr_enable_disable", "qr_regenerate", "view_qr_pin"))

_bind_permission_parent("view_settings", ("settings_update",))
_bind_permission_parent("view_happy_hours", ("happy_hours_create", "happy_hours_edit", "happy_hours_delete"))
_bind_permission_parent("view_live_tv", ("live_tv_create", "live_tv_edit", "live_tv_delete", "live_tv_rotate_link"))
_bind_permission_parent("view_staff", ("staff_create", "staff_edit", "staff_deactivate", "staff_manage_roles", "staff_assign_permissions", "staff_reset_password"))

LEGACY_MANAGE_TO_ACTIONS = {
    "manage_tables": ("tables_create", "tables_edit", "tables_delete"),
    "manage_ps5": ("bookings_create", "bookings_cancel", "ps5_create_booking", "ps5_cancel_booking", "tables_create", "tables_edit", "tables_delete"),
    "manage_memberships": ("memberships_create_member", "memberships_edit_member", "memberships_delete_member", "memberships_manage_packages"),
    "manage_sessions": ("sessions_start", "sessions_pause", "sessions_resume", "sessions_extend", "sessions_end", "sessions_add_snacks", "sessions_remove_snacks"),
    "manage_snacks": ("snacks_create", "snacks_edit", "snacks_delete", "snacks_manage_categories"),
    "manage_food_orders": ("food_orders_create", "food_orders_complete", "food_orders_cancel", "food_orders_attach", "food_orders_start_table", "kitchen_approve_orders", "kitchen_update_status"),
    "manage_expenses": ("expenses_create", "expenses_edit", "expenses_delete", "expenses_manage_setup"),
    "manage_settings": ("settings_update", "games_create", "games_edit", "games_deactivate", "games_manage_pricing", "table_types_create", "table_types_edit", "table_types_delete", "table_types_assign_games"),
}

def normalize_permissions(raw):
    raw = raw or {}
    normalized = {key: bool(raw.get(key, DEFAULT_STAFF_PERMISSIONS[key])) for key in ALL_PERMISSIONS}
    for legacy_key, action_keys in LEGACY_MANAGE_TO_ACTIONS.items():
        if raw.get(legacy_key):
            for action_key in action_keys:
                if action_key not in raw:
                    normalized[action_key] = True
    if raw.get("clear_session") and "sessions_clear" not in raw:
        normalized["sessions_clear"] = True
    # Migrate the retired PS5-station permission family into the unified physical
    # table permissions. PS5 bookings remain under the separate bookings module.
    legacy_station_map = {"ps5_stations_create": "tables_create", "ps5_stations_edit": "tables_edit", "ps5_stations_delete": "tables_delete"}
    for legacy_key, current_key in legacy_station_map.items():
        if raw.get(legacy_key) and current_key not in raw:
            normalized[current_key] = True
    if raw.get("view_ps5"):
        if "view_tables" not in raw: normalized["view_tables"] = True
        if "view_bookings" not in raw: normalized["view_bookings"] = True
    for child, parent in PERMISSION_PARENT.items():
        if parent in raw and not bool(raw.get(parent)):
            normalized[child] = False
    for child, parent in PERMISSION_PARENT.items():
        if normalized.get(child) and parent not in raw:
            normalized[parent] = True
    for child, parent in PERMISSION_PARENT.items():
        if not normalized.get(parent, False):
            normalized[child] = False
    # Only the owner/admin can ever be granted the administrator role. Delegated
    # staff-management permissions never confer admin or owner capabilities.
    return normalized

def has_permission(user: dict, perm: str) -> bool:
    if user.get("role") == "admin":
        return True
    permissions = normalize_permissions(user.get("permissions"))
    if perm not in permissions:
        return False
    parent = PERMISSION_PARENT.get(perm)
    if parent and not permissions.get(parent, False):
        return False
    return bool(permissions.get(perm, False))

def require_permission(perm: str):
    def _dep(user=Depends(get_current_user)):
        if not has_permission(user, perm):
            raise HTTPException(status_code=403, detail=f"Permission denied: {perm}")
        return user
    return _dep

def require_any_permission(*permissions: str):
    def _dep(user=Depends(get_current_user)):
        if not any(has_permission(user, permission) for permission in permissions):
            raise HTTPException(status_code=403, detail="Permission denied: " + " or ".join(permissions))
        return user
    return _dep

async def _assert_club_module_enabled(user, module_key: str):
    """Enforce Super Admin module switches on tenant APIs, not only in the UI."""
    if not SAAS_MODE:
        return
    club_id = (user or {}).get("club_id")
    if not club_id:
        raise HTTPException(status_code=403, detail="Tenant context is unavailable")
    field = {"memberships": "memberships_enabled", "bookings": "bookings_enabled", "credit_management": "credit_management_enabled"}.get(module_key)
    if not field:
        return
    club = await get_platform_db().clubs.find_one({"_id": club_id}, {"_id": 0, field: 1})
    if not club or club.get(field, True) is False:
        raise HTTPException(status_code=403, detail=f"{module_key.replace('_', ' ').title()} are disabled for this club by Super Admin")


def require_module_permission(permission: str, module_key: str):
    async def _dependency(user=Depends(require_permission(permission))):
        await _assert_club_module_enabled(user, module_key)
        return user
    return _dependency


async def _get_club_module_access(user):
    """Return the authoritative Super Admin feature switches for this tenant."""
    access = {
        "bookings": True,
        "memberships": True,
        "credit_management": True,
    }
    if not SAAS_MODE:
        return access
    club_id = (user or {}).get("club_id")
    if not club_id:
        raise HTTPException(status_code=403, detail="Tenant context is unavailable")
    club = await get_platform_db().clubs.find_one(
        {"_id": club_id},
        {"_id": 0, "bookings_enabled": 1, "memberships_enabled": 1, "credit_management_enabled": 1},
    )
    if not club:
        raise HTTPException(status_code=403, detail="Club module configuration was not found")
    access["bookings"] = club.get("bookings_enabled", True) is not False
    access["memberships"] = club.get("memberships_enabled", True) is not False
    access["credit_management"] = club.get("credit_management_enabled", True) is not False
    return access


def _apply_module_access_to_permissions(raw_permissions, module_access):
    """A tenant feature switch always overrides staff/admin permission values."""
    permissions = normalize_permissions(raw_permissions)
    if not module_access.get("bookings", True):
        for key in ("view_ps5", "view_bookings", "ps5_create_booking", "ps5_cancel_booking",
                    "bookings_create", "bookings_cancel"):
            if key in permissions:
                permissions[key] = False
    if not module_access.get("memberships", True):
        for key in ("view_memberships", "memberships_create_member", "memberships_edit_member",
                    "memberships_delete_member", "memberships_manage_packages"):
            permissions[key] = False
    if not module_access.get("credit_management", True):
        for key in ("view_credit", "credit_create_customer", "credit_edit_customer",
                    "credit_delete_customer", "credit_record_payment"):
            permissions[key] = False
    return permissions


async def _developer_mode_is_allowed(user):
    """In SaaS mode, developer timing is controlled by the platform administrator."""
    if not SAAS_MODE:
        return True
    club_id = (user or {}).get("club_id")
    if not club_id:
        raise HTTPException(status_code=403, detail="Tenant context is unavailable")
    club = await get_platform_db().clubs.find_one(
        {"_id": club_id},
        {"_id": 0, "developer_mode_enabled": 1},
    )
    return bool((club or {}).get("developer_mode_enabled", False))


# ---- Personal user preferences ----
class PreferencesUpdate(BaseModel):
    timezone: str = "Asia/Kolkata"
    date_format: Literal["DD/MM/YYYY", "MM/DD/YYYY", "YYYY-MM-DD", "DD MMM YYYY", "MMM DD, YYYY"] = "DD/MM/YYYY"
    time_format: Literal["12h", "24h"] = "12h"
    theme: Literal["dark", "light", "system"] = "dark"
    language: Literal["en", "hi"] = "en"

    @field_validator("timezone")
    @classmethod
    def validate_timezone(cls, value):
        value = str(value or "").strip()
        try:
            ZoneInfo(value)
        except Exception:
            raise ValueError("Choose a valid timezone")
        return value


@api.get("/settings/preferences")
async def get_user_preferences(user=Depends(get_current_user)):
    """Return the signed-in user's personal display and regional preferences."""
    saved = await db.users.find_one(
        {"id": user["id"]},
        {"_id": 0, "preferences": 1},
    )
    defaults = {
        "timezone": "Asia/Kolkata",
        "date_format": "DD/MM/YYYY",
        "time_format": "12h",
        "theme": "dark",
        "language": "en",
    }
    preferences = (saved or {}).get("preferences") or {}
    # Ignore unknown/invalid legacy values and retain safe defaults.
    try:
        return PreferencesUpdate(**{**defaults, **preferences}).model_dump()
    except Exception:
        return defaults


@api.put("/settings/preferences")
async def update_user_preferences(
    body: PreferencesUpdate,
    user=Depends(get_current_user),
):
    """Save preferences only to the currently authenticated user's tenant record."""
    preferences = body.model_dump()
    result = await db.users.update_one(
        {"id": user["id"]},
        {"$set": {"preferences": preferences, "updated_at": iso(now_utc())}},
    )
    if result.matched_count == 0:
        raise HTTPException(status_code=404, detail="User not found")
    return preferences


# ---- Developer timing controls (tenant-scoped; only users with settings_update) ----
class DeveloperTimingUpdate(BaseModel):
    enabled: bool = False
    multiplier: int = Field(default=1, ge=1, le=120)


@api.get("/settings/developer-timing")
async def get_developer_timing(user=Depends(require_permission("settings_update"))):
    if not await _developer_mode_is_allowed(user):
        return {"enabled": False, "multiplier": 1, "allowed_multipliers": [1, 60, 100, 120], "access_allowed": False}
    saved = await db.settings.find_one({"key": "developer_timing"}, {"_id": 0})
    value = (saved or {}).get("value") or {}
    return {
        "enabled": bool(value.get("enabled", False)),
        "multiplier": int(value.get("multiplier", 1) or 1),
        "allowed_multipliers": [1, 60, 100, 120],
        "access_allowed": True,
    }


def _session_billable_elapsed_seconds(session, end):
    """Return elapsed billable seconds across any number of live speed changes."""
    accumulated = max(0.0, float(session.get("test_time_accumulated_seconds", 0) or 0))
    start_raw = session.get("start_time")
    if not start_raw:
        return accumulated
    start = datetime.fromisoformat(start_raw)
    paused = max(0.0, float(session.get("paused_seconds", 0) or 0))
    if session.get("is_paused") and session.get("pause_started_at"):
        paused += max(0.0, (end - datetime.fromisoformat(session["pause_started_at"])).total_seconds())
    multiplier = max(1.0, min(120.0, float(session.get("test_time_multiplier", 1) or 1)))
    return accumulated + max(0.0, (end - start).total_seconds() - paused) * multiplier


async def _apply_live_developer_multiplier(new_multiplier, now):
    """Rebase active sessions at `now`, preserving all time accrued at the old speed."""
    cursor = db.sessions.find({"status": "active"}, {"_id": 0})
    async for session in cursor:
        old_multiplier = max(1.0, min(120.0, float(session.get("test_time_multiplier", 1) or 1)))
        updates = {}

        # Membership credit is settled first using the old multiplier. This advances
        # its cursor and ledger before the new speed becomes effective.
        if session.get("billing_type") == "membership" and not session.get("is_paused"):
            session = await _settle_membership_usage(session, now)

        # Timer-based sessions have their own segment anchors. Freeze their current
        # segment at the old speed, then restart it at the new speed if still running.
        if session.get("game_timer_enabled"):
            session = await _sync_game_timer(session, now)
            if session.get("status") != "active":
                continue
            if not session.get("is_paused"):
                frozen = _pause_game_timer(session, now)
                session.update(frozen)
                updates.update(frozen)
                # Resume only if the timer is still in a running state.
                if session.get("timer_mode") in ("countdown", "countup"):
                    resumed = _resume_game_timer({**session, **frozen}, now)
                    session.update(resumed)
                    updates.update(resumed)

        # Non-timer billing uses a session-level elapsed clock. Accumulate the
        # already-earned seconds before resetting its wall-clock anchor.
        if not session.get("game_timer_enabled"):
            prior = max(0.0, float(session.get("test_time_accumulated_seconds", 0) or 0))
            start_raw = session.get("start_time")
            if start_raw:
                start = datetime.fromisoformat(start_raw)
                paused = max(0.0, float(session.get("paused_seconds", 0) or 0))
                if session.get("is_paused") and session.get("pause_started_at"):
                    paused += max(0.0, (now - datetime.fromisoformat(session["pause_started_at"])).total_seconds())
                prior += max(0.0, (now - start).total_seconds() - paused) * old_multiplier
            updates.update({
                "test_time_accumulated_seconds": prior,
                "start_time": iso(now),
                "paused_seconds": 0,
                "pause_started_at": iso(now) if session.get("is_paused") else None,
            })

        # For memberships, move the credit cursor to the change boundary so future
        # credit consumption uses only the new multiplier. Paused sessions reset it
        # on resume, so leave their cursor untouched here.
        if session.get("billing_type") == "membership" and not session.get("is_paused"):
            updates["membership_usage_cursor"] = iso(now)
        updates["test_time_multiplier"] = int(new_multiplier)
        await db.sessions.update_one(
            {"id": session["id"], "status": "active"},
            {"$set": updates},
        )


@api.put("/settings/developer-timing")
async def update_developer_timing(body: DeveloperTimingUpdate, user=Depends(require_permission("settings_update"))):
    if not await _developer_mode_is_allowed(user):
        raise HTTPException(status_code=403, detail="Developer Mode access is disabled for this club by Super Admin")
    if body.multiplier not in (1, 60, 100, 120):
        raise HTTPException(status_code=400, detail="Choose 1x, 60x, 100x or 120x")
    value = {"enabled": bool(body.enabled), "multiplier": body.multiplier if body.enabled else 1}
    change_now = now_utc()
    await _apply_live_developer_multiplier(value["multiplier"], change_now)
    await db.settings.update_one(
        {"key": "developer_timing"},
        {"$set": {"key": "developer_timing", "value": value, "updated_at": iso(change_now), "updated_by": user.get("id")}},
        upsert=True,
    )
    await _record_endpoint_activity(user, "settings.developer_timing_updated", "settings", "Updated developer timing settings", locals())
    return {"ok": True, **value, "applied_to_active_sessions": True}


# ---- Delayed fixed-timer extension behavior ----
class DelayedTimerExtensionUpdate(BaseModel):
    enabled_by_game: Dict[str, bool] = Field(default_factory=dict)


@api.get("/settings/delayed-timer-extension")
async def get_delayed_timer_extension(user=Depends(require_permission("view_settings"))):
    saved = await db.settings.find_one({"key": "delayed_timer_extension"}, {"_id": 0})
    value = (saved or {}).get("value") or {}
    legacy_enabled = bool(value.get("enabled", True))
    stored_by_game = value.get("enabled_by_game")
    games = await db.games.find({}, {"_id": 0, "id": 1, "name": 1, "normalized_name": 1, "status": 1}).sort("created_at", 1).to_list(1000)
    enabled_by_game = {
        game.get("normalized_name") or str(game.get("name", "")).strip().casefold(): (
            bool(stored_by_game.get(game.get("normalized_name") or str(game.get("name", "")).strip().casefold()))
            if isinstance(stored_by_game, dict) and (game.get("normalized_name") or str(game.get("name", "")).strip().casefold()) in stored_by_game
            else legacy_enabled
        )
        for game in games
        if game.get("normalized_name") or game.get("name")
    }
    return {"games": games, "enabled_by_game": enabled_by_game}


@api.put("/settings/delayed-timer-extension")
async def update_delayed_timer_extension(
    body: DelayedTimerExtensionUpdate,
    user=Depends(require_permission("settings_update")),
):
    games = await db.games.find({}, {"_id": 0, "normalized_name": 1, "name": 1}).to_list(1000)
    valid_keys = {
        game.get("normalized_name") or str(game.get("name", "")).strip().casefold()
        for game in games
        if game.get("normalized_name") or game.get("name")
    }
    unknown_keys = set(body.enabled_by_game) - valid_keys
    if unknown_keys:
        raise HTTPException(status_code=400, detail="One or more selected games no longer exist. Reload settings and try again.")
    value = {"enabled_by_game": {key: bool(enabled) for key, enabled in body.enabled_by_game.items()}}
    now = now_utc()
    await db.settings.update_one(
        {"key": "delayed_timer_extension"},
        {"$set": {"key": "delayed_timer_extension", "value": value,
                  "updated_at": iso(now), "updated_by": user.get("id")}},
        upsert=True,
    )
    await _record_endpoint_activity(user, "settings.delayed_timer_extension_updated", "settings",
                                    "Updated per-game delayed timer extension settings", locals())
    return {"ok": True, **value}


# ---- Game pricing settings (admin only) ----
@api.get("/settings/game-pricing")
async def get_game_pricing(user=Depends(require_permission("view_games"))):
    return await _get_game_pricing()

@api.put("/settings/game-pricing")
async def update_game_pricing(body: GamePricingUpdate, user=Depends(require_permission("games_manage_pricing"))):
    p = body.pricing or {}
    try:
        for game in ("snooker", "mini_snooker"):
            players = p[game]["players"]
            if any(float(players[str(n)]) < 0 for n in range(2, 7)) or float(p[game]["extra_minute"]) < 0:
                raise ValueError()
        if any(float(p["pool"][k]) < 0 for k in ("package_30", "package_60")):
            raise ValueError()
        if (p["ps5"].get("hourly_rate") is not None and float(p["ps5"]["hourly_rate"]) < 0) or float(p["rd_price"]) < 0:
            raise ValueError()
    except (KeyError, TypeError, ValueError):
        raise HTTPException(status_code=400, detail="Invalid pricing values")
    normalized = {
        "snooker": {"players": {str(n): float(p["snooker"]["players"][str(n)]) for n in range(2, 7)}, "extra_minute": float(p["snooker"]["extra_minute"])},
        "mini_snooker": {"players": {str(n): float(p["mini_snooker"]["players"][str(n)]) for n in range(2, 7)}, "extra_minute": float(p["mini_snooker"]["extra_minute"])},
        "pool": {"package_30": float(p["pool"]["package_30"]), "package_60": float(p["pool"]["package_60"])},
        "ps5": {"hourly_rate": None if p["ps5"].get("hourly_rate") in (None, "") else float(p["ps5"]["hourly_rate"])},
        "rd_price": float(p["rd_price"]),
    }
    await db.settings.update_one({"key": "game_pricing"}, {"$set": {"key": "game_pricing", "value": normalized, "updated_at": iso(now_utc()), "updated_by": user["id"]}}, upsert=True)
    await _record_endpoint_activity(user, "settings.game_pricing_updated", "settings", "Updated game pricing", locals())
    return normalized


# ---- Dynamic club-specific game management ----
def _table_game_key(value) -> str:
    """Canonical identifier shared by Game Management and table configurations."""
    return re.sub(r"\s+", "_", str(value or "").strip().casefold())


def _normalize_booking_pricing(raw, normal_player_options):
    raw = raw if isinstance(raw, dict) else {}
    mode = raw.get("mode", "sync")
    if mode not in ("sync", "custom"):
        raise HTTPException(status_code=400, detail="Booking pricing mode must be sync or custom")
    extra_enabled = raw.get("extra_charge_enabled", False)
    extra_amount = raw.get("extra_charge_amount", 0)
    if not isinstance(extra_enabled, bool):
        raise HTTPException(status_code=400, detail="Extra booking charge setting must be true or false")
    if isinstance(extra_amount, bool) or not isinstance(extra_amount, (int, float)) or not math.isfinite(float(extra_amount)) or extra_amount < 0:
        raise HTTPException(status_code=400, detail="Extra booking charge must be a valid non-negative amount")

    source = normal_player_options if mode == "sync" else raw.get("player_options", [])
    if not isinstance(source, list):
        raise HTTPException(status_code=400, detail="Invalid booking player pricing")
    normalized = []
    seen = set()
    for player in source:
        if not isinstance(player, dict):
            raise HTTPException(status_code=400, detail="Invalid booking player configuration")
        count = player.get("players")
        if isinstance(count, bool) or not isinstance(count, int) or count < 1 or count > 100 or count in seen:
            raise HTTPException(status_code=400, detail="Invalid or duplicate booking player count")
        seen.add(count)
        options = player.get("pricing_options") or []
        if not isinstance(options, list):
            raise HTTPException(status_code=400, detail="Invalid booking pricing options")
        clean = []
        durations = set()
        for option in options:
            if not isinstance(option, dict) or option.get("enabled", True) is False:
                continue
            kind = option.get("type")
            if kind == "fixed_duration":
                duration, price = option.get("duration_minutes"), option.get("price")
                if isinstance(duration, bool) or not isinstance(duration, int) or duration <= 0 or duration > 10080 or duration in durations:
                    raise HTTPException(status_code=400, detail="Invalid or duplicate booking duration")
                if isinstance(price, bool) or not isinstance(price, (int, float)) or not math.isfinite(float(price)) or price < 0:
                    raise HTTPException(status_code=400, detail="Invalid booking package price")
                durations.add(duration)
                clean.append({"type": kind, "duration_minutes": duration, "price": float(price), "enabled": True})
            elif kind == "time_based":
                minute_rate, hour_rate = option.get("minute_rate"), option.get("hour_rate")
                unit = option.get("billing_unit")
                if unit not in ("per_minute", "per_hour") or any(isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(float(v)) or v < 0 for v in (minute_rate, hour_rate)):
                    raise HTTPException(status_code=400, detail="Invalid booking time-based rate")
                clean.append({"type": kind, "minute_rate": float(minute_rate), "hour_rate": float(hour_rate), "billing_unit": unit, "enabled": True})
        normalized.append({"players": count, "pricing_options": clean})
    return {
        "mode": mode,
        "extra_charge_enabled": extra_enabled,
        "extra_charge_amount": float(extra_amount) if extra_enabled else 0.0,
        "player_options": normalized if mode == "custom" else [],
    }


def _normalize_game_payload(payload: dict) -> dict:
    if not isinstance(payload, dict):
        raise HTTPException(status_code=400, detail="Invalid game data")

    name = " ".join(str(payload.get("name", "")).split())
    if not name or len(name) > 80:
        raise HTTPException(status_code=400, detail="Game name is required (maximum 80 characters)")

    player_options = payload.get("player_options")
    if not isinstance(player_options, list) or not player_options:
        raise HTTPException(status_code=400, detail="Add at least one player option")

    normalized_players = []
    seen_players = set()
    for player in player_options:
        if not isinstance(player, dict):
            raise HTTPException(status_code=400, detail="Invalid player configuration")
        count = player.get("players")
        if isinstance(count, bool) or not isinstance(count, int) or count < 1 or count > 100:
            raise HTTPException(status_code=400, detail="Player count must be between 1 and 100")
        if count in seen_players:
            raise HTTPException(status_code=400, detail="Duplicate player count")
        seen_players.add(count)

        options = player.get("pricing_options", [])
        if not isinstance(options, list):
            raise HTTPException(status_code=400, detail="Invalid pricing options")
        normalized_options = []
        seen_fixed_durations = set()
        for option in options:
            if not isinstance(option, dict):
                raise HTTPException(status_code=400, detail="Invalid pricing option")
            kind = option.get("type")
            if kind == "fixed_duration":
                duration = option.get("duration_minutes")
                price = option.get("price")
                if isinstance(duration, bool) or not isinstance(duration, int) or not 1 <= duration <= 10080:
                    raise HTTPException(status_code=400, detail="Duration must be between 1 and 10080 minutes")
                if duration in seen_fixed_durations:
                    raise HTTPException(status_code=400, detail="Duplicate fixed duration for a player count")
                seen_fixed_durations.add(duration)
                if isinstance(price, bool) or not isinstance(price, (int, float)) or not math.isfinite(float(price)) or price < 0:
                    raise HTTPException(status_code=400, detail="Prices must be valid non-negative numbers")
                normalized_options.append({"type": kind, "duration_minutes": duration, "price": float(price), "enabled": option.get("enabled", True) is not False})
            elif kind == "time_based":
                minute_rate = option.get("minute_rate")
                hour_rate = option.get("hour_rate")
                billing_unit = option.get("billing_unit")
                for rate in (minute_rate, hour_rate):
                    if isinstance(rate, bool) or not isinstance(rate, (int, float)) or not math.isfinite(float(rate)) or rate < 0:
                        raise HTTPException(status_code=400, detail="Time-based rates must be valid non-negative numbers")
                if billing_unit not in ("per_minute", "per_hour"):
                    raise HTTPException(status_code=400, detail="Billing unit must be per_minute or per_hour")
                if any(existing["type"] == "time_based" for existing in normalized_options):
                    raise HTTPException(status_code=400, detail="Only one time-based pricing configuration is allowed per player count")
                normalized_options.append({
                    "type": "time_based",
                    "minute_rate": float(minute_rate),
                    "hour_rate": float(hour_rate),
                    "billing_unit": billing_unit,
                    "enabled": option.get("enabled", True) is not False,
                })
            elif kind in ("per_minute", "additional_time"):
                # Retain support for existing saved configurations; the new editor
                # creates time_based pricing instead of these legacy option types.
                price = option.get("price")
                if isinstance(price, bool) or not isinstance(price, (int, float)) or not math.isfinite(float(price)) or price < 0:
                    raise HTTPException(status_code=400, detail="Prices must be valid non-negative numbers")
                if any(existing["type"] == kind for existing in normalized_options):
                    raise HTTPException(status_code=400, detail=f"Only one {kind.replace('_', ' ')} rate is allowed per player count")
                normalized_options.append({"type": kind, "price": float(price), "enabled": option.get("enabled", True) is not False})
            else:
                raise HTTPException(status_code=400, detail="Unsupported pricing type")
        normalized_players.append({"players": count, "pricing_options": normalized_options})

    normalized_players.sort(key=lambda item: item["players"])
    membership_enabled = payload.get("membership_enabled", False)
    booking_enabled = payload.get("booking_enabled", False)
    if not isinstance(membership_enabled, bool) or not isinstance(booking_enabled, bool):
        raise HTTPException(status_code=400, detail="Membership and booking allowances must be true or false")
    booking_pricing = _normalize_booking_pricing(payload.get("booking_pricing"), normalized_players)

    return {
        "name": name,
        "normalized_name": name.casefold(),
        "description": str(payload.get("description", "")).strip()[:300],
        "player_options": normalized_players,
        "status": "inactive" if payload.get("status") == "inactive" else "active",
        "membership_enabled": membership_enabled,
        "booking_enabled": booking_enabled,
        "booking_pricing": booking_pricing,
    }


@api.get("/games")
async def list_games(user=Depends(require_permission("view_games"))):
    return await db.games.find({}, {"_id": 0}).sort("created_at", 1).to_list(1000)



@api.get("/happy-hours")
async def list_happy_hours(user=Depends(require_permission("view_happy_hours"))):
    return await db.happy_hours.find({}, {"_id": 0}).sort("created_at", -1).to_list(500)


@api.get("/happy-hours/options")
async def happy_hours_options(user=Depends(require_permission("view_happy_hours"))):
    games = await db.games.find(
        {"status": "active"}, {"_id": 0, "id": 1, "name": 1, "status": 1}
    ).sort("name", 1).to_list(500)
    return {"games": games}


async def _validate_happy_hours_games(game_ids: List[str]):
    normalized_ids = list(dict.fromkeys(str(game_id).strip() for game_id in game_ids if str(game_id).strip()))
    if not normalized_ids:
        raise HTTPException(status_code=400, detail="Select at least one game")
    games = await db.games.find(
        {"id": {"$in": normalized_ids}, "status": "active"},
        {"_id": 0, "id": 1},
    ).to_list(500)
    if len(games) != len(normalized_ids):
        raise HTTPException(status_code=400, detail="One or more selected games are inactive or unavailable")
    return normalized_ids


async def _validate_happy_hours_schedule(
    game_ids: List[str], weekdays: List[int], start_time: str,
    end_time: str, is_active: bool, exclude_package_id: Optional[str] = None,
):
    """Prevent ambiguous active packages for the same game/day/time."""
    if not is_active:
        return
    query = {"is_active": True, "game_ids": {"$in": game_ids}}
    if exclude_package_id:
        query["id"] = {"$ne": exclude_package_id}
    existing = await db.happy_hours.find(query, {"_id": 0}).to_list(1000)
    for package in existing:
        shared_days = set(weekdays).intersection(package.get("weekdays") or [])
        if not shared_days:
            continue
        existing_start = package.get("start_time", "00:00")
        existing_end = package.get("end_time", "00:00")
        if start_time < existing_end and existing_start < end_time:
            raise HTTPException(
                status_code=409,
                detail=(
                    f"Schedule overlaps with the active package '{package.get('name', 'Unnamed')}' "
                    "for at least one selected game and day. Change the days or times."
                ),
            )


@api.post("/happy-hours", status_code=201)
async def create_happy_hours(
    body: HappyHoursPackageIn,
    user=Depends(require_permission("happy_hours_create")),
):
    if body.start_time >= body.end_time:
        raise HTTPException(status_code=400, detail="End time must be later than start time")
    game_ids = await _validate_happy_hours_games(body.game_ids)
    await _validate_happy_hours_schedule(
        game_ids, body.weekdays, body.start_time, body.end_time, body.is_active
    )
    now = iso(now_utc())
    package = body.model_dump()
    package.update({
        "id": str(uuid.uuid4()),
        "game_ids": game_ids,
        "created_at": now,
        "updated_at": now,
        "created_by": user["id"],
        "updated_by": user["id"],
    })
    await db.happy_hours.insert_one(package.copy())
    await _record_endpoint_activity(user, "happy_hours.created", "settings", "Created Happy Hours package", locals())
    return package


@api.put("/happy-hours/{package_id}")
async def update_happy_hours(
    package_id: str,
    body: HappyHoursPackageIn,
    user=Depends(require_permission("happy_hours_edit")),
):
    existing = await db.happy_hours.find_one({"id": package_id}, {"_id": 0})
    if not existing:
        raise HTTPException(status_code=404, detail="Happy Hours package not found")
    if body.start_time >= body.end_time:
        raise HTTPException(status_code=400, detail="End time must be later than start time")
    game_ids = await _validate_happy_hours_games(body.game_ids)
    await _validate_happy_hours_schedule(
        game_ids, body.weekdays, body.start_time, body.end_time, body.is_active,
        exclude_package_id=package_id,
    )
    updates = body.model_dump()
    updates.update({
        "game_ids": game_ids,
        "updated_at": iso(now_utc()),
        "updated_by": user["id"],
    })
    await db.happy_hours.update_one({"id": package_id}, {"$set": updates})
    await _record_endpoint_activity(user, "happy_hours.updated", "settings", "Updated Happy Hours package", locals())
    return {**existing, **updates, "id": package_id}


@api.delete("/happy-hours/{package_id}")
async def delete_happy_hours(
    package_id: str,
    user=Depends(require_permission("happy_hours_delete")),
):
    result = await db.happy_hours.delete_one({"id": package_id})
    if result.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Happy Hours package not found")
    await _record_endpoint_activity(user, "happy_hours.deleted", "settings", "Deleted Happy Hours package", locals())
    return {"message": "Happy Hours package deleted", "id": package_id}


@api.post("/games", status_code=201)
async def create_game(
    payload: dict = Body(...),
    user=Depends(require_permission("games_create"))
):
    if not has_permission(user, "games_manage_pricing"):
        raise HTTPException(status_code=403, detail="Permission denied: games_manage_pricing")
    game = _normalize_game_payload(payload)

    duplicate = await db.games.find_one(
        {"normalized_name": game["normalized_name"]},
        {"_id": 1}
    )

    if duplicate:
        raise HTTPException(
            status_code=409,
            detail="A game with this name already exists"
        )

    now = now_utc()

    game.update({
        "id": str(uuid.uuid4()),
        "created_at": iso(now),
        "updated_at": iso(now),
        "created_by": user["id"],
        "updated_by": user["id"]
    })

    # Insert a copy so MongoDB's ObjectId does not get added
    # to the response document.
    await db.games.insert_one(game.copy())

    await _record_endpoint_activity(user, "game.created", "settings", "Created game", locals())
    return game


@api.put("/games/{game_id}")
async def update_game(game_id: str, payload: dict = Body(...), user=Depends(require_permission("games_edit"))):
    existing = await db.games.find_one({"id": game_id}, {"_id": 0})
    if not existing:
        raise HTTPException(status_code=404, detail="Game not found")
    game = _normalize_game_payload(payload)
    existing_booking_pricing = _normalize_booking_pricing(
        existing.get("booking_pricing"), existing.get("player_options") or []
    )
    if (
        game.get("player_options") != existing.get("player_options")
        or game.get("booking_pricing") != existing_booking_pricing
    ) and not has_permission(user, "games_manage_pricing"):
        raise HTTPException(status_code=403, detail="Permission denied: games_manage_pricing")
    duplicate = await db.games.find_one({"normalized_name": game["normalized_name"], "id": {"$ne": game_id}}, {"_id": 1})
    if duplicate:
        raise HTTPException(status_code=409, detail="A game with this name already exists")
    game.update({"updated_at": iso(now_utc()), "updated_by": user["id"]})
    await db.games.update_one({"id": game_id}, {"$set": game})
    await _record_endpoint_activity(user, "game.updated", "settings", "Updated game", locals())
    return {**existing, **game, "id": game_id}


@api.delete("/games/{game_id}")
async def delete_or_deactivate_game(game_id: str, user=Depends(require_permission("games_deactivate"))):
    """
    Permanently remove a game only when no tenant data depends on it.
    Otherwise preserve the game and deactivate it so existing records remain valid.
    """
    game = await db.games.find_one({"id": game_id}, {"_id": 0})
    if not game:
        raise HTTPException(status_code=404, detail="Game not found")

    normalized_name = str(game.get("normalized_name") or "").strip().casefold()
    legacy_game_type = str(game.get("name") or "").strip().casefold().replace(" ", "_")
    game_keys = list({key for key in (normalized_name, legacy_game_type) if key})

    # Any session or booking record is a historical/business record and must
    # keep its game reference, even when the session/booking is no longer active.
    session_query = {"$or": [{"game_id": game_id}, {"game_type": {"$in": game_keys}}]}
    booking_query = {"$or": [{"game_id": game_id}, {"game_type": {"$in": game_keys}}]}
    membership_query = {"game_ids": game_id}
    table_query = {"$or": [{"game_type": {"$in": game_keys}}, {"supported_games": {"$in": game_keys}}]}

    session_count = await db.sessions.count_documents(session_query)
    booking_count = await db.ps5_bookings.count_documents(booking_query)
    membership_count = await db.memberships.count_documents(membership_query)
    table_count = await db.tables.count_documents(table_query)

    blockers = []
    if session_count:
        blockers.append(f"{session_count} session record(s)")
    if booking_count:
        blockers.append(f"{booking_count} booking record(s)")
    if membership_count:
        blockers.append(f"{membership_count} membership package(s)")
    if table_count:
        blockers.append(f"{table_count} table configuration(s)")

    now = iso(now_utc())
    if blockers:
        await db.games.update_one(
            {"id": game_id},
            {"$set": {"status": "inactive", "updated_at": now, "updated_by": user["id"]}},
        )
        return {
            "ok": True,
            "id": game_id,
            "action": "deactivated",
            "status": "inactive",
            "reason": "This game is referenced by " + ", ".join(blockers) + ".",
            "blockers": blockers,
        }

    await db.games.delete_one({"id": game_id})
    await _record_endpoint_activity(user, "game.deleted_or_deactivated", "settings", "Deleted or deactivated game", locals())
    return {"ok": True, "id": game_id, "action": "deleted", "status": "deleted"}


LOGIN_ATTEMPTS = defaultdict(deque)

LOGIN_MAX_ATTEMPTS = 5
LOGIN_WINDOW_SECONDS = 15 * 60


def check_login_rate_limit(ip: str):
    now = time.monotonic()
    attempts = LOGIN_ATTEMPTS[ip]

    while attempts and now - attempts[0] > LOGIN_WINDOW_SECONDS:
        attempts.popleft()

    if len(attempts) >= LOGIN_MAX_ATTEMPTS:
        raise HTTPException(
            status_code=429,
            detail="Too many login attempts. Try again in 15 minutes."
        )


def record_failed_login(ip: str):
    LOGIN_ATTEMPTS[ip].append(time.monotonic())


def clear_login_attempts(ip: str):
    LOGIN_ATTEMPTS.pop(ip, None)

# ---- Auth Routes ----
@api.post("/auth/login")
async def login(req: LoginReq, request: Request):
    ip = request.client.host if request.client else "unknown"

    check_login_rate_limit(ip)

    email = req.email.lower()
    user = await db.users.find_one({"email": email})

    if not user or not verify_password(
        req.password,
        user["password_hash"]
    ):
        record_failed_login(ip)
        raise HTTPException(
            status_code=401,
            detail="Invalid email or password"
        )

    clear_login_attempts(ip)

    token = create_token(
        user["id"],
        user["email"],
        user["role"]
    )
    await record_activity(user, "auth.login", "staff", f'{user.get("name") or user.get("email")} logged in')

    return {
        "access_token": token,
        "user": {
            "id": user["id"],
            "email": user["email"],
            "name": user["name"],
            "role": user["role"],
            "permissions": (
                {p: True for p in ALL_PERMISSIONS}
                if user["role"] == "admin"
                else normalize_permissions(user.get("permissions"))
            ),
        },
    }


# ---- Password reset helpers ----
PASSWORD_RESET_WINDOW_SECONDS = 15 * 60
PASSWORD_RESET_MAX_PER_IP = 5
PASSWORD_RESET_MAX_PER_EMAIL = 3
PASSWORD_RESET_ATTEMPTS = defaultdict(deque)


def _password_reset_rate_key(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def check_password_reset_rate_limit(ip: str, email: str):
    now = time.monotonic()
    keys = (f"ip:{ip}", f"email:{_password_reset_rate_key(email)}")
    limits = (PASSWORD_RESET_MAX_PER_IP, PASSWORD_RESET_MAX_PER_EMAIL)

    for key, limit in zip(keys, limits):
        attempts = PASSWORD_RESET_ATTEMPTS[key]
        while attempts and now - attempts[0] > PASSWORD_RESET_WINDOW_SECONDS:
            attempts.popleft()
        if len(attempts) >= limit:
            raise HTTPException(
                status_code=429,
                detail="Too many password reset requests. Please try again later."
            )

    for key in keys:
        PASSWORD_RESET_ATTEMPTS[key].append(now)


async def send_password_reset_email(to_email: str, reset_link: str, brand_name: Optional[str] = None):
    api_key = os.getenv("MAILJET_API_KEY")
    secret_key = os.getenv("MAILJET_SECRET_KEY")
    sender_email = os.getenv("MAILJET_SENDER_EMAIL")
    if not api_key or not secret_key or not sender_email:
        raise RuntimeError("Mailjet configuration is incomplete")

    email_brand = (brand_name or CLUB_NAME or "CueOps").strip() or "CueOps"
    safe_email_brand = html.escape(email_brand)
    payload = {
        "Messages": [{
            "From": {"Email": sender_email, "Name": email_brand},
            "To": [{"Email": to_email}],
            "Subject": f"Reset your {email_brand} password",
            "TextPart": (
                "We received a request to reset your password. "
                f"Use this link within 30 minutes: {reset_link} "
                "If you did not request this, you can ignore this email."
            ),
            "HTMLPart": (
                '<div style="font-family:Arial,sans-serif;max-width:560px;'
                'margin:0 auto;color:#222;line-height:1.6">'
                f'<h2 style="color:#15803d">{safe_email_brand}</h2>'
                '<h3>Password reset request</h3>'
                '<p>We received a request to reset your account password.</p>'
                f'<p><a href="{reset_link}" style="display:inline-block;'
                'padding:12px 20px;background:#15803d;color:#fff;'
                'text-decoration:none;border-radius:7px;font-weight:bold">'
                'Reset password</a></p>'
                '<p>This link expires in 30 minutes and can only be used once.</p>'
                '<p>If you did not request this, ignore this email.</p>'
                '</div>'
            )
        }]
    }

    def _send():
        response = requests.post(
            "https://api.mailjet.com/v3.1/send",
            auth=(api_key, secret_key),
            json=payload,
            timeout=20,
        )
        response.raise_for_status()
        result = response.json()
        messages = result.get("Messages") or []
        if not messages or messages[0].get("Status") != "success":
            raise RuntimeError("Mailjet did not accept the password reset email")
        return result

    return await asyncio.to_thread(_send)


@api.post("/auth/forgot-password")
async def forgot_password(req: ForgotPasswordReq, request: Request):
    email = str(req.email).strip().lower()
    ip = request.client.host if request.client else "unknown"
    check_password_reset_rate_limit(ip, email)

    generic_response = {
        "message": "If an account exists with this email, a password reset link will be sent."
    }

    user = await db.users.find_one({"email": email}, {"_id": 0, "id": 1, "email": 1})
    if not user:
        return generic_response

    frontend_url = (os.getenv("FRONTEND_URL") or "").strip().rstrip("/")
    if not frontend_url or not frontend_url.startswith("https://"):
        logger.error("Password reset unavailable: FRONTEND_URL must be a valid HTTPS URL")
        return generic_response

    raw_token = secrets.token_urlsafe(32)
    token_hash = hashlib.sha256(raw_token.encode("utf-8")).hexdigest()
    created_at = now_utc()
    expires_at = created_at + timedelta(minutes=30)

    # One active reset token per account. Replacing this document invalidates
    # any previously issued link for the same account.
    await db.password_reset_tokens.replace_one(
        {"_id": user["id"]},
        {
            "_id": user["id"],
            "user_id": user["id"],
            "token_hash": token_hash,
            "created_at": created_at,
            "expires_at": expires_at,
            "used": False,
        },
        upsert=True,
    )

    reset_link = f"{frontend_url}/reset-password?token={raw_token}"
    try:
        await send_password_reset_email(email, reset_link)
    except Exception:
        logger.exception("Mailjet password reset email failed")

    await record_activity({"id": "system", "name": "System", "role": "system"}, "auth.password_reset_requested", "staff", "Password reset requested", {"email": email})
    return generic_response


@api.post("/auth/reset-password")
async def reset_password(req: ResetPasswordReq):
    validate_password_strength(req.password)

    if not req.token or len(req.token) > 500:
        raise HTTPException(status_code=400, detail="Reset link is invalid or expired.")

    token_hash = hashlib.sha256(req.token.encode("utf-8")).hexdigest()
    current_time = now_utc()

    # Atomically consume the token. A second request with the same token fails.
    reset_record = await db.password_reset_tokens.find_one_and_update(
        {
            "token_hash": token_hash,
            "used": False,
            "expires_at": {"$gt": current_time},
        },
        {"$set": {"used": True, "used_at": current_time}},
        return_document=ReturnDocument.BEFORE,
    )

    if not reset_record:
        raise HTTPException(
            status_code=400,
            detail="Reset link is invalid, expired, or already used.",
        )

    result = await db.users.update_one(
        {"id": reset_record["user_id"]},
        {"$set": {"password_hash": hash_password(req.password)}},
    )

    if result.matched_count == 0:
        await db.password_reset_tokens.delete_one({"_id": reset_record["_id"]})
        raise HTTPException(status_code=400, detail="Unable to reset password.")

    await db.password_reset_tokens.delete_one({"_id": reset_record["_id"]})
    USER_CACHE.pop(reset_record["user_id"], None)
    await record_activity({"id": "system", "name": "System", "role": "system"}, "auth.password_reset_completed", "staff", "Password reset completed", {"target_user_id": reset_record["user_id"]})

    return {"message": "Password updated successfully."}


# ---- Activity Log (tenant-scoped, append-only records) ----
async def record_activity(user: dict, action: str, category: str, description: str, details: dict | None = None):
    """Write an audit event using the authenticated actor, never client-supplied identity."""
    event = {
        "id": str(uuid.uuid4()),
        "actor_id": str((user or {}).get("id") or ""),
        "actor_name": str((user or {}).get("name") or (user or {}).get("email") or "Unknown user"),
        "actor_role": str((user or {}).get("role") or "staff"),
        "action": str(action)[:100],
        "category": str(category)[:60],
        "description": str(description)[:500],
        "details": details if isinstance(details, dict) else {},
        "created_at": now_utc(),
    }
    await db.activity_logs.insert_one(event)
    return event


def _audit_safe_value(value, depth=0):
    """Convert audit details to bounded, JSON/BSON-safe values and remove secrets."""
    if depth > 5:
        return "[truncated]"
    secret_words = ("password", "token", "secret", "pin", "otp", "authorization", "credential", "hash", "api_key", "encryption_key")
    if isinstance(value, dict):
        cleaned = {}
        for key, item in list(value.items())[:80]:
            key_text = str(key)
            if any(word in key_text.casefold() for word in secret_words):
                cleaned[key_text] = "[redacted]"
            elif key_text in {"_id"}:
                continue
            else:
                cleaned[key_text] = _audit_safe_value(item, depth + 1)
        return cleaned
    if isinstance(value, (list, tuple)):
        return [_audit_safe_value(item, depth + 1) for item in value[:100]]
    if isinstance(value, (str, int, float, bool)) or value is None:
        return value[:500] if isinstance(value, str) else value
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    return str(value)[:200]


async def _record_endpoint_activity(user, action, category, description, context):
    """Fallback event for successful mutation endpoints; explicit domain events take precedence."""
    context = context if isinstance(context, dict) else {}
    details = {}
    for key in ("body", "payload", "booking", "order", "updated", "game", "package", "customer", "member", "membership", "table", "station", "expense", "doc", "target", "update", "value", "result"):
        if key in context:
            value = context[key]
            if hasattr(value, "model_dump"):
                value = value.model_dump(exclude_unset=True)
            elif hasattr(value, "dict") and callable(value.dict):
                value = value.dict(exclude_unset=True)
            details[key] = _audit_safe_value(value)
    for key in ("booking_id", "order_id", "session_id", "table_id", "game_id", "package_id", "customer_id", "user_id", "tv_id", "type_id", "alert_id", "rec_id"):
        if context.get(key) is not None:
            details[key] = str(context[key])[:120]
    await record_activity(user or {"id": "system", "name": "System", "role": "system"}, action, category, description, details)


@api.get("/activity-log")
async def list_activity_log(
    page: int = Query(1, ge=1),
    limit: int = Query(30, ge=1, le=100),
    category: str | None = Query(None, max_length=60),
    actor_id: str | None = Query(None, max_length=100),
    search: str | None = Query(None, max_length=120),
    start_date: str | None = Query(None),
    end_date: str | None = Query(None),
    user=Depends(require_permission("view_activity_log")),
):
    query = {}
    if category and category != "all":
        query["category"] = category
    if actor_id and actor_id != "all":
        query["actor_id"] = actor_id
    created = {}
    for raw, bound in ((start_date, "$gte"), (end_date, "$lte")):
        if raw:
            try:
                parsed = datetime.fromisoformat(raw.replace("Z", "+00:00"))
                if parsed.tzinfo is None:
                    parsed = parsed.replace(tzinfo=timezone.utc)
                created[bound] = parsed.astimezone(timezone.utc)
            except ValueError:
                raise HTTPException(status_code=400, detail="Invalid activity log date filter")
    if created:
        query["created_at"] = created
    if search:
        escaped = re.escape(search.strip())
        query["$or"] = [
            {"actor_name": {"$regex": escaped, "$options": "i"}},
            {"actor_role": {"$regex": escaped, "$options": "i"}},
            {"description": {"$regex": escaped, "$options": "i"}},
            {"action": {"$regex": escaped, "$options": "i"}},
            {"details": {"$regex": escaped, "$options": "i"}},
        ]
    total = await db.activity_logs.count_documents(query)
    items = await db.activity_logs.find(query, {"_id": 0}).sort("created_at", -1).skip((page - 1) * limit).limit(limit).to_list(limit)
    return {"items": items, "total": total, "page": page, "limit": limit, "pages": (total + limit - 1) // limit}


@api.get("/activity-log/actors")
async def activity_log_actors(user=Depends(require_permission("view_activity_log"))):
    # Include every current club user, even if they have not generated an
    # activity record yet. Add historical/system actors from the audit stream.
    users = await db.users.find({}, {"_id": 0, "id": 1, "name": 1, "email": 1, "role": 1}).to_list(1000)
    actors = {}
    for item in users:
        actor_id = str(item.get("id") or "")
        if actor_id:
            actors[actor_id] = {
                "id": actor_id,
                "name": item.get("name") or item.get("email") or "Unknown user",
                "role": item.get("role") or "staff",
            }
    rows = await db.activity_logs.aggregate([
        {"$group": {
            "_id": "$actor_id",
            "name": {"$first": "$actor_name"},
            "role": {"$first": "$actor_role"},
        }},
        {"$sort": {"name": 1}}, {"$limit": 500},
    ]).to_list(500)
    for row in rows:
        actor_id = str(row.get("_id") or "")
        if actor_id and actor_id not in actors:
            actors[actor_id] = {
                "id": actor_id,
                "name": row.get("name") or "Unknown user",
                "role": row.get("role") or "system",
            }
    return sorted(actors.values(), key=lambda item: str(item.get("name") or "").casefold())


@api.get("/auth/me")
async def me(user=Depends(get_current_user)):
    if user.get("role") == "admin":
        user["permissions"] = {p: True for p in ALL_PERMISSIONS}
    else:
        user["permissions"] = normalize_permissions(user.get("permissions"))
    return user

@api.post("/auth/logout")
async def logout(user=Depends(get_current_user)):
    await record_activity(user, "auth.logout", "staff", f"{user.get('name') or user.get('email') or 'User'} logged out")
    return {"ok": True}

# ---- Staff, custom roles and delegated permission administration ----
class UserIn(BaseModel):
    name: str
    email: EmailStr
    password: str
    role: str = "staff"
    permissions: Optional[dict] = None
    custom_role_id: Optional[str] = None

class PermissionsUpdate(BaseModel):
    permissions: dict
    custom_role_id: Optional[str] = None

class PasswordResetAdmin(BaseModel):
    password: str

class UserNameUpdate(BaseModel):
    name: str

class CustomRoleIn(BaseModel):
    name: str
    description: str = ""
    permissions: dict


def _staff_manager(user, permission):
    if user.get("role") == "admin":
        return
    if not has_permission(user, permission):
        raise HTTPException(status_code=403, detail=f"Permission denied: {permission}")

async def _get_staff_target(user_id):
    target = await db.users.find_one({"id": user_id}, {"_id": 0})
    if not target:
        raise HTTPException(status_code=404, detail="Staff member not found")
    return target

def _assert_delegated_target(actor, target):
    if actor.get("role") == "admin":
        return
    if target.get("role") == "admin":
        raise HTTPException(status_code=403, detail="Delegated managers cannot manage administrators")
    if target.get("id") == actor.get("id"):
        raise HTTPException(status_code=403, detail="You cannot change your own staff access")
    actor_level = int(actor.get("staff_management_level", 1 if has_permission(actor, "view_staff") else 0) or 0)
    target_level = int(target.get("staff_management_level", 1 if has_permission(target, "view_staff") else 0) or 0)
    if target_level >= actor_level and target_level > 0:
        raise HTTPException(status_code=403, detail="You cannot manage an equal or higher-level manager")

def _validate_delegated_permissions(actor, permissions):
    normalized = normalize_permissions(permissions)
    if actor.get("role") == "admin":
        return normalized
    actor_perms = normalize_permissions(actor.get("permissions"))
    forbidden = [key for key, enabled in normalized.items() if enabled and not actor_perms.get(key, False)]
    if forbidden:
        raise HTTPException(status_code=403, detail="Cannot grant permissions you do not hold: " + ", ".join(forbidden[:8]))
    # A delegated manager cannot delegate staff administration or financial/secret
    # permissions unless explicitly granted those exact permissions themselves.
    return normalized

@api.get("/users")
async def list_users(user=Depends(get_current_user)):
    _staff_manager(user, "view_staff")
    user_query = {} if user.get("role") == "admin" else {"role": {"$ne": "admin"}}
    users = await db.users.find(user_query, {"_id": 0, "password_hash": 0}).to_list(1000)
    module_access = await _get_club_module_access(user)
    for target in users:
        raw = {key: True for key in ALL_PERMISSIONS} if target.get("role") == "admin" else target.get("permissions")
        target["permissions"] = _apply_module_access_to_permissions(raw, module_access)
        target["custom_role"] = target.get("custom_role_name")
    return users

@api.get("/permissions/available")
async def available_permissions(user=Depends(get_current_user)):
    _staff_manager(user, "view_staff")
    module_access = await _get_club_module_access(user)
    allowed = ALL_PERMISSIONS if user.get("role") == "admin" else [k for k in ALL_PERMISSIONS if has_permission(user, k)]
    return {"permissions": ALL_PERMISSIONS, "defaults": _apply_module_access_to_permissions(DEFAULT_STAFF_PERMISSIONS, module_access), "module_access": module_access, "grantable_permissions": allowed}

@api.get("/staff-roles")
async def list_staff_roles(user=Depends(get_current_user)):
    _staff_manager(user, "view_staff")
    roles = await db.staff_roles.find({}, {"_id": 0}).to_list(500)
    if user.get("role") != "admin":
        actor_permissions = normalize_permissions(user.get("permissions"))
        roles = [role for role in roles if all(not enabled or actor_permissions.get(key, False) for key, enabled in (role.get("permissions") or {}).items())]
    return roles

@api.post("/staff-roles")
async def create_staff_role(body: CustomRoleIn, user=Depends(get_current_user)):
    _staff_manager(user, "staff_manage_roles")
    name = " ".join(body.name.split())
    if not name or len(name) > 50:
        raise HTTPException(status_code=400, detail="Role name must be 1–50 characters")
    permissions = _validate_delegated_permissions(user, body.permissions)
    if await db.staff_roles.find_one({"name_lower": name.casefold()}):
        raise HTTPException(status_code=409, detail="A role with this name already exists")
    role = {"id": str(uuid.uuid4()), "name": name, "name_lower": name.casefold(), "description": body.description[:240], "permissions": permissions, "created_by": user["id"], "created_at": iso(now_utc()), "updated_at": iso(now_utc())}
    await db.staff_roles.insert_one(role.copy())
    await record_activity(user, "staff.role_created", "staff", f"Created custom role {name}", {"role_id": role["id"]})
    role.pop("_id", None)
    return role

@api.put("/staff-roles/{role_id}")
async def update_staff_role(role_id: str, body: CustomRoleIn, user=Depends(get_current_user)):
    _staff_manager(user, "staff_manage_roles")
    role = await db.staff_roles.find_one({"id": role_id}, {"_id": 0})
    if not role:
        raise HTTPException(status_code=404, detail="Custom role not found")
    permissions = _validate_delegated_permissions(user, body.permissions)
    name = " ".join(body.name.split())
    if not name or len(name) > 50:
        raise HTTPException(status_code=400, detail="Role name must be 1–50 characters")
    duplicate = await db.staff_roles.find_one({"name_lower": name.casefold(), "id": {"$ne": role_id}}, {"_id": 1})
    if duplicate:
        raise HTTPException(status_code=409, detail="A role with this name already exists")
    await db.staff_roles.update_one({"id": role_id}, {"$set": {"name": name, "name_lower": name.casefold(), "description": body.description[:240], "permissions": permissions, "updated_at": iso(now_utc())}})
    module_access = await _get_club_module_access(user)
    assigned = await db.users.find({"custom_role_id": role_id}, {"_id": 0, "id": 1, "permission_overrides": 1}).to_list(1000)
    for member in assigned:
        effective = dict(permissions)
        for key, value in (member.get("permission_overrides") or {}).items():
            if key in ALL_PERMISSIONS:
                effective[key] = bool(value)
        effective = _apply_module_access_to_permissions(effective, module_access)
        await db.users.update_one({"id": member["id"]}, {"$set": {"permissions": effective, "custom_role_name": name, "staff_management_level": 1 if effective.get("view_staff") else 0, "updated_at": iso(now_utc())}})
        _invalidate_user_cache(member["id"])
    await record_activity(user, "staff.role_updated", "staff", f"Updated custom role {name}", {"role_id": role_id})
    return await db.staff_roles.find_one({"id": role_id}, {"_id": 0})

@api.delete("/staff-roles/{role_id}")
async def delete_staff_role(role_id: str, user=Depends(get_current_user)):
    _staff_manager(user, "staff_manage_roles")
    role = await db.staff_roles.find_one({"id": role_id}, {"_id": 0})
    if not role:
        raise HTTPException(status_code=404, detail="Custom role not found")
    if await db.users.count_documents({"custom_role_id": role_id}):
        raise HTTPException(status_code=409, detail="This role is assigned to staff. Reassign them before deleting it.")
    await db.staff_roles.delete_one({"id": role_id})
    await record_activity(user, "staff.role_deleted", "staff", f"Deleted custom role {role.get('name')}", {"role_id": role_id})
    return {"deleted": 1}

@api.post("/users")
async def create_user(body: UserIn, user=Depends(get_current_user)):
    _staff_manager(user, "staff_create")
    if body.role != "staff":
        raise HTTPException(status_code=403, detail="Only the club owner can create administrator accounts")
    validate_password_strength(body.password)
    email = body.email.lower()
    if await db.users.find_one({"email": email}):
        raise HTTPException(status_code=400, detail="Email already exists")
    role = None
    if body.custom_role_id:
        _staff_manager(user, "staff_assign_permissions")
        role = await db.staff_roles.find_one({"id": body.custom_role_id}, {"_id": 0})
        if not role:
            raise HTTPException(status_code=404, detail="Custom role not found")
        perms = _validate_delegated_permissions(user, role.get("permissions") or {})
    else:
        requested = body.permissions if body.permissions is not None else DEFAULT_STAFF_PERMISSIONS.copy()
        if user.get("role") != "admin" and body.permissions is None:
            actor_permissions = normalize_permissions(user.get("permissions"))
            requested = {key: bool(value and actor_permissions.get(key, False)) for key, value in requested.items()}
        perms = _validate_delegated_permissions(user, requested)
    perms = _apply_module_access_to_permissions(perms, await _get_club_module_access(user))
    new_user = {"id": str(uuid.uuid4()), "name": body.name, "email": email, "password_hash": hash_password(body.password), "role": "staff", "permissions": perms, "custom_role_id": body.custom_role_id, "custom_role_name": role.get("name") if role else None, "permission_overrides": {}, "staff_management_level": 1 if perms.get("view_staff") else 0, "created_at": iso(now_utc())}
    await db.users.insert_one(new_user.copy())
    await record_activity(user, "staff.created", "staff", f"Created staff account {new_user['name']}", {"target_user_id": new_user["id"]})
    try:
        await _sync_saas_login_identity(new_user)
    except Exception:
        await db.users.delete_one({"id": new_user["id"]})
        logger.exception("Could not sync new staff login identity")
        raise HTTPException(status_code=500, detail="Could not finish creating this user")
    return {k: v for k, v in new_user.items() if k not in {"password_hash", "_id"}}

@api.put("/users/{user_id}/permissions")
async def update_permissions(user_id: str, body: PermissionsUpdate, user=Depends(get_current_user)):
    _staff_manager(user, "staff_assign_permissions")
    target = await _get_staff_target(user_id)
    _assert_delegated_target(user, target)
    custom_role = None
    permission_overrides = {}
    if body.custom_role_id:
        custom_role = await db.staff_roles.find_one({"id": body.custom_role_id}, {"_id": 0})
        if not custom_role:
            raise HTTPException(status_code=404, detail="Custom role not found")
        role_permissions = normalize_permissions(custom_role.get("permissions") or {})
        requested_permissions = normalize_permissions(body.permissions)
        permission_overrides = {key: requested_permissions[key] for key in ALL_PERMISSIONS if requested_permissions[key] != role_permissions[key]}
        perms = _validate_delegated_permissions(user, requested_permissions)
    else:
        perms = _validate_delegated_permissions(user, body.permissions)
    perms = _apply_module_access_to_permissions(perms, await _get_club_module_access(user))
    await db.users.update_one({"id": user_id}, {"$set": {"permissions": perms, "custom_role_id": body.custom_role_id, "custom_role_name": custom_role.get("name") if custom_role else None, "permission_overrides": permission_overrides, "staff_management_level": 1 if perms.get("view_staff") else 0, "updated_at": iso(now_utc())}})
    await record_activity(user, "staff.permissions_updated", "staff", f"Updated permissions for {target.get('name') or target.get('email')}", {"target_user_id": user_id, "permissions": perms})
    _invalidate_user_cache(user_id)
    target["permissions"] = perms
    target["custom_role_id"] = body.custom_role_id
    target["custom_role_name"] = custom_role.get("name") if custom_role else None
    target.pop("password_hash", None)
    return target

@api.put("/users/{user_id}/password")
async def admin_reset_password(user_id: str, body: PasswordResetAdmin, user=Depends(get_current_user)):
    _staff_manager(user, "staff_reset_password")
    target = await _get_staff_target(user_id)
    _assert_delegated_target(user, target)
    validate_password_strength(body.password)
    await db.users.update_one({"id": user_id}, {"$set": {"password_hash": hash_password(body.password), "updated_at": iso(now_utc())}})
    _invalidate_user_cache(user_id)
    await _record_endpoint_activity(user, "staff.password_reset", "staff", "Reset staff password", {"target_user_id": user_id})
    return {"ok": True, "message": f"Password reset for {target['email']}"}

@api.put("/users/{user_id}/name")
async def update_user_name(user_id: str, body: UserNameUpdate, user=Depends(get_current_user)):
    _staff_manager(user, "staff_edit")
    target = await _get_staff_target(user_id)
    _assert_delegated_target(user, target)
    name = " ".join((body.name or "").strip().split())
    if not name or len(name) > 60:
        raise HTTPException(status_code=400, detail="Name must be 1–60 characters")
    await db.users.update_one({"id": user_id}, {"$set": {"name": name, "updated_at": iso(now_utc())}})
    _invalidate_user_cache(user_id)
    target["name"] = name
    target["updated_at"] = iso(now_utc())
    target.pop("password_hash", None)
    await _record_endpoint_activity(user, "staff.name_updated", "staff", "Updated user name", {"target_user_id": user_id})
    return target

@api.delete("/users/{user_id}")
async def delete_user(user_id: str, user=Depends(get_current_user)):
    _staff_manager(user, "staff_deactivate")
    if user_id == user.get("id"):
        raise HTTPException(status_code=400, detail="Cannot delete your own account")
    target = await _get_staff_target(user_id)
    _assert_delegated_target(user, target)
    await _deactivate_saas_login_identity(target)
    res = await db.users.delete_one({"id": user_id})
    await record_activity(user, "staff.deleted", "staff", f"Deleted staff account {target.get('email')}", {"target_user_id": user_id})
    _invalidate_user_cache(user_id)
    return {"deleted": res.deleted_count}

# ---- Tables ----
# ---- PS5 Advance Bookings ----
def _ps5_parse_datetime(value: str) -> datetime:
    try:
        dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=get_club_timezone())
        return dt.astimezone(timezone.utc)
    except (TypeError, ValueError, AttributeError):
        raise HTTPException(status_code=400, detail="Invalid booking date or time")


async def _ps5_active_session_blocks_booking(table_id: str, booking_start: datetime) -> bool:
    """Return whether an active PS5 session still occupies the station at booking_start.

    Timed sessions release the station at their exact countdown expiry.
    Paused, membership, and untimed sessions remain blocking because their end
    time cannot be predicted safely.
    """
    active_session = await db.sessions.find_one(
        {"table_id": table_id, "status": "active"},
        {"_id": 0}
    )
    if not active_session:
        return False

    # Membership sessions have no fixed game timer. Settle their credit ledger
    # first, then release the station when today's usable credit is exhausted.
    if active_session.get("billing_type") == "membership":
        if active_session.get("is_paused"):
            if active_session.get("membership_exhausted") and active_session.get("pause_started_at"):
                pause_at = _ps5_parse_datetime(active_session["pause_started_at"])
                return booking_start < pause_at
            return True

        active_session = await _settle_membership_usage(active_session, now_utc())
        if active_session.get("membership_exhausted") and active_session.get("pause_started_at"):
            pause_at = _ps5_parse_datetime(active_session["pause_started_at"])
            return booking_start < pause_at

        membership = await db.memberships.find_one(
            {"id": active_session.get("membership_id")},
            {"_id": 0}
        )
        if not membership:
            return True

        now = now_utc()
        state = await _membership_status(membership, at=now)
        if state.get("is_expired"):
            expected_end = _ps5_parse_datetime(membership["expires_at"])
        else:
            credit_seconds = min(
                max(0, int(state.get("remaining_seconds_today") or 0)),
                max(0, int(state.get("remaining_total_seconds") or 0)),
            )
            expected_end = now + timedelta(seconds=credit_seconds)
            expiry = _ps5_parse_datetime(membership["expires_at"])
            if expiry < expected_end:
                expected_end = expiry
        return booking_start < expected_end

    if not active_session.get("game_timer_enabled"):
        return True

    timer_mode = active_session.get("timer_mode")
    if timer_mode == "awaiting_decision":
        expired_at = active_session.get("timer_expired_at")
        if not expired_at:
            timer_started_at = active_session.get("timer_started_at")
            remaining = int(active_session.get("timer_remaining_seconds") or 0)
            if not timer_started_at:
                return True
            expected_end = _ps5_parse_datetime(timer_started_at) + timedelta(seconds=remaining)
        else:
            expected_end = _ps5_parse_datetime(expired_at)
    elif timer_mode == "countdown":
        if active_session.get("is_paused") or not active_session.get("timer_started_at"):
            return True
        timer_started_at = _ps5_parse_datetime(active_session["timer_started_at"])
        remaining = max(0, int(active_session.get("timer_remaining_seconds") or 0))
        expected_end = timer_started_at + timedelta(seconds=remaining)
    else:
        # Do not assume a release time for count-up or unknown timer modes.
        return True

    return booking_start < expected_end


async def _ps5_station_is_available(table_id: str, start: datetime, end: datetime):
    if await _ps5_active_session_blocks_booking(table_id, start):
        return False

    existing = await db.ps5_bookings.find(
        {"table_id": table_id, "status": "confirmed"}, {"_id": 0}
    ).to_list(5000)
    for booking in existing:
        old_start = _ps5_parse_datetime(booking["start_at"])
        old_end = _ps5_parse_datetime(booking["end_at"])
        if start < old_end and end > old_start:
            return False
    return True


async def _ps5_mark_no_shows(now=None):
    """Expire unstarted reservations 15 minutes after their scheduled start."""
    now = now or now_utc()
    cutoff = iso(now - timedelta(minutes=15))
    overdue = await db.ps5_bookings.find(
        {"status": "confirmed", "start_at": {"$lte": cutoff}},
        {"_id": 0}
    ).to_list(5000)
    for booking in overdue:
        # A session linked to this booking means the customer arrived, even if
        # the booking status update was interrupted.
        started = await db.sessions.find_one(
            {"$or": [{"ps5_booking_id": booking["id"]}, {"booking_id": booking["id"]}], "status": "active"},
            {"_id": 1}
        )
        if not started:
            result = await db.ps5_bookings.update_one(
                {"id": booking["id"], "status": "confirmed"},
                {"$set": {"status": "no_show", "no_show_at": iso(now)}}
            )
            if result.modified_count:
                table_label = booking.get("table_number") or booking.get("table_name") or booking.get("table_id") or "Unassigned station"
                await record_activity(
                    {"id": "system-ps5-no-show", "name": "System", "role": "system"},
                    "ps5_booking.no_show", "bookings",
                    f"Marked PS5 booking for {booking.get('customer_name') or 'customer'} on {table_label} as no-show",
                    {"record_type": "ps5_booking", "record_id": booking.get("id"), "table_id": booking.get("table_id"), "table_name": table_label, "old": {"status": "confirmed"}, "new": {"status": "no_show"}},
                )


@api.get("/booking-games")
async def list_booking_games(user=Depends(require_permission("view_bookings"))):
    await _assert_club_module_enabled(user, "bookings")
    games = await db.games.find(
        {"status": {"$ne": "inactive"}, "booking_enabled": True},
        {"_id": 0, "id": 1, "name": 1, "normalized_name": 1, "membership_enabled": 1, "player_options": 1, "booking_pricing": 1}
    ).sort("created_at", 1).to_list(1000)
    bookable = []
    for game in games:
        config = game.get("booking_pricing") or {}
        player_options = (
            config.get("player_options") or []
            if config.get("mode") == "custom"
            else game.get("player_options") or []
        )
        has_duration_price = any(
            option.get("type") == "fixed_duration"
            and option.get("enabled", True) is not False
            and isinstance(option.get("duration_minutes"), int)
            and isinstance(option.get("price"), (int, float))
            for player in player_options
            for option in (player.get("pricing_options") or [])
        )
        if has_duration_price:
            bookable.append(game)
    return bookable


@api.get("/bookings")
async def list_bookings(user=Depends(require_permission("view_bookings"))):
    await _assert_club_module_enabled(user, "bookings")
    now = now_utc()
    await _ps5_mark_no_shows(now)
    rows = await db.ps5_bookings.find(
        {"status": {"$in": ["confirmed", "no_show", "started", "completed", "cancelled"]}},
        {"_id": 0}
    ).sort("start_at", 1).to_list(5000)
    return [booking for booking in rows if _ps5_parse_datetime(booking["end_at"]) >= now - timedelta(days=1)]


async def _insert_booking_with_station_lock(booking: dict):
    """Serialize booking allocation per station and commit the booking atomically.

    A write to the station document creates a MongoDB write-conflict boundary:
    concurrent transactions for the same station cannot both pass the overlap
    check and insert overlapping confirmed bookings.
    """
    table_id = booking["table_id"]
    start = _ps5_parse_datetime(booking["start_at"])
    end = _ps5_parse_datetime(booking["end_at"])

    for attempt in range(3):
        try:
            async with await client.start_session() as mongo_session:
                async with mongo_session.start_transaction():
                    lock = await db.tables.update_one(
                        {"id": table_id},
                        {"$inc": {"booking_lock_version": 1}},
                        session=mongo_session,
                    )
                    if lock.matched_count != 1:
                        raise HTTPException(status_code=404, detail="Booking station not found")

                    if await _ps5_active_session_blocks_booking(table_id, start):
                        raise HTTPException(
                            status_code=409,
                            detail="Selected station is occupied by an active session",
                        )

                    existing = await db.ps5_bookings.find(
                        {"table_id": table_id, "status": "confirmed"},
                        {"_id": 0, "start_at": 1, "end_at": 1},
                        session=mongo_session,
                    ).to_list(5000)
                    for current in existing:
                        current_start = _ps5_parse_datetime(current["start_at"])
                        current_end = _ps5_parse_datetime(current["end_at"])
                        if start < current_end and end > current_start:
                            raise HTTPException(
                                status_code=409,
                                detail="Selected station already has an overlapping booking",
                            )

                    await db.ps5_bookings.insert_one(booking.copy(), session=mongo_session)
            return
        except HTTPException:
            raise
        except Exception as exc:
            retryable = (
                (hasattr(exc, "has_error_label") and (
                    exc.has_error_label("TransientTransactionError")
                    or exc.has_error_label("UnknownTransactionCommitResult")
                ))
                or getattr(exc, "code", None) in (112, 251)
            )
            if retryable and attempt < 2:
                continue
            if retryable:
                raise HTTPException(
                    status_code=409,
                    detail="Booking availability changed during allocation. Please retry.",
                ) from exc
            raise


@api.post("/bookings")
async def create_booking(body: PS5BookingCreate, user=Depends(get_current_user)):
    await _assert_club_module_enabled(user, "bookings")
    if body.membership_id:
        await _assert_club_module_enabled(user, "memberships")
    if not has_permission(user, "bookings_create"):
        raise HTTPException(status_code=403, detail="Permission denied: bookings_create")
    customer_name = (body.customer_name or "").strip()
    if not customer_name:
        raise HTTPException(status_code=400, detail="Customer name is required")
    game_type = (body.game_type or "").strip().casefold().replace(" ", "_")
    enabled_games = await db.games.find({"status": {"$ne": "inactive"}, "booking_enabled": True}, {"_id": 0}).to_list(1000)
    allowed_game = next((game for game in enabled_games if str(game.get("normalized_name") or game.get("name") or "").strip().casefold().replace(" ", "_") == game_type or str(game.get("name") or "").strip().casefold().replace(" ", "_") == game_type), None)
    if not allowed_game:
        raise HTTPException(status_code=400, detail="Selected game is not enabled for bookings in Game Management")
    start, end = _ps5_parse_datetime(body.start_at), _ps5_parse_datetime(body.end_at)
    duration_seconds = (end - start).total_seconds()
    duration_minutes = int(duration_seconds / 60)
    if duration_seconds <= 0 or duration_seconds % 60 != 0:
        raise HTTPException(status_code=400, detail="Booking duration must be a positive whole number of minutes")
    if start < now_utc():
        raise HTTPException(status_code=400, detail="Cannot create a booking in the past")
    game_type = str(allowed_game.get("normalized_name") or allowed_game.get("name") or game_type).strip().casefold().replace(" ", "_")
    stations_all = await db.tables.find({}, {"_id": 0}).sort("table_number", 1).to_list(1000)
    stations = [t for t in stations_all if game_type in [str(g).strip().casefold().replace(" ", "_") for g in (t.get("supported_games") or [t.get("game_type")])]]
    if not stations:
        raise HTTPException(status_code=400, detail=f"No station supports {allowed_game.get('name', game_type)}")
    membership = None
    if body.membership_id:
        await _assert_club_module_enabled(user, "memberships")
        if allowed_game.get("membership_enabled") is not True:
            raise HTTPException(status_code=403, detail="Membership bookings are not enabled for this game in Game Management")
        membership = await db.memberships.find_one({"id": body.membership_id, "status": "active"}, {"_id": 0})
        if not membership:
            raise HTTPException(status_code=404, detail="Active membership not found")
        game_id = allowed_game.get("id")
        if not game_id or game_id not in (membership.get("game_ids") or []):
            raise HTTPException(status_code=403, detail="This membership package does not include the selected game")
        state = await _membership_status(membership, at=start, game_id=game_id)
        if state.get("is_expired") or state.get("remaining_total_seconds", 0) <= 0:
            raise HTTPException(status_code=400, detail="Membership is expired or has no remaining credit for this game")
        if duration_minutes > 120:
            raise HTTPException(status_code=400, detail="Membership bookings cannot exceed 120 minutes")
        daily_allowance = min(int(state.get("daily_minutes") or 0), 120) * 60
        existing_reservations = await db.ps5_bookings.find(
            {"membership_id": membership["id"], "game_type": game_type, "status": "confirmed"},
            {"_id": 0, "start_at": 1, "end_at": 1}
        ).to_list(1000)
        day_cursor = start.astimezone(get_club_timezone()).date()
        final_day = (end - timedelta(microseconds=1)).astimezone(get_club_timezone()).date()
        while day_cursor <= final_day:
            day_start = datetime.combine(day_cursor, datetime.min.time(), tzinfo=get_club_timezone()).astimezone(timezone.utc)
            day_end = (datetime.combine(day_cursor, datetime.min.time(), tzinfo=get_club_timezone()) + timedelta(days=1)).astimezone(timezone.utc)
            requested = max(0, (min(end, day_end) - max(start, day_start)).total_seconds())
            reserved = 0
            for reservation in existing_reservations:
                r_start = _ps5_parse_datetime(reservation["start_at"])
                r_end = _ps5_parse_datetime(reservation["end_at"])
                reserved += max(0, (min(r_end, day_end) - max(r_start, day_start)).total_seconds())
            if membership.get("daily_limit_mode", "shared") == "per_game":
                day_usage = ((membership.get("game_daily_usage") or {}).get(game_id) or {})
            else:
                day_usage = membership.get("daily_usage") or {}
            used = float(day_usage.get(day_cursor.isoformat(), 0) or 0)
            if used + reserved + requested > daily_allowance:
                remaining = max(0, int((daily_allowance - used - reserved) // 60))
                raise HTTPException(status_code=400, detail=f"Membership daily limit exceeded. Only {remaining} minute(s) remain for {day_cursor.isoformat()}.")
            day_cursor += timedelta(days=1)
    booking_config = allowed_game.get("booking_pricing") or {"mode": "sync", "extra_charge_enabled": False}
    pricing_players = (
        booking_config.get("player_options") or []
        if booking_config.get("mode") == "custom"
        else allowed_game.get("player_options") or []
    )
    player_config = next((row for row in pricing_players if int(row.get("players", 0)) == int(body.player_count)), None)
    if not player_config:
        raise HTTPException(status_code=400, detail="Selected player count is not configured for this game's bookings")
    active_options = [option for option in (player_config.get("pricing_options") or []) if option.get("enabled", True) is not False]
    fixed_option = next((option for option in active_options if option.get("type") == "fixed_duration" and int(option.get("duration_minutes", 0)) == duration_minutes), None)
    time_option = next((option for option in active_options if option.get("type") == "time_based"), None)
    if fixed_option:
        base_amount = float(fixed_option.get("price", 0))
    elif time_option:
        unit = time_option.get("billing_unit")
        rate = float(time_option.get("hour_rate" if unit == "per_hour" else "minute_rate", 0) or 0)
        base_amount = rate * (duration_minutes / 60 if unit == "per_hour" else duration_minutes)
    else:
        raise HTTPException(status_code=400, detail="Selected duration and player count have no active booking price configured")
    extra_charge = float(booking_config.get("extra_charge_amount", 0) or 0) if booking_config.get("extra_charge_enabled") else 0.0
    amount = 0.0 if membership else round(base_amount + extra_charge, 2)
    hourly_rate = round(base_amount * 60 / duration_minutes, 2)
    selected = next((t for t in stations if t.get("id") == body.table_id), None) if body.table_id else None
    candidates = [selected] if selected else stations
    if body.table_id and not selected:
        raise HTTPException(status_code=404, detail="Selected station does not support this game")
    for station in candidates:
        if not station or station.get("status") == "maintenance":
            continue
        if station.get("status") == "running" and not await db.sessions.find_one({"table_id": station["id"], "status": "active"}, {"_id": 1}):
            continue
        if await _ps5_station_is_available(station["id"], start, end):
            selected = station
            break
        if body.table_id:
            raise HTTPException(status_code=409, detail="Selected station already has an overlapping booking or active session")
    else:
        selected = None
    if not selected:
        raise HTTPException(status_code=409, detail=f"No {allowed_game.get('name', game_type)} station is available for this time")
    now = now_utc()
    booking = {
        "id": str(uuid.uuid4()), "customer_name": customer_name,
        "phone": (body.phone or "").strip(), "table_id": selected["id"],
        "table_number": selected["table_number"], "table_name": selected.get("table_name", ""),
        "game_type": game_type, "start_at": iso(start), "end_at": iso(end),
        "duration_minutes": duration_minutes, "player_count": body.player_count,
        "hourly_rate": float(hourly_rate), "base_amount": round(base_amount, 2),
        "booking_extra_charge": round(extra_charge, 2),
        "billing_type": "membership" if membership else "normal",
        "membership_id": membership["id"] if membership else None,
        "membership_name": membership.get("member_name") if membership else None,
        "amount": amount, "payment_due_at_session_end": bool(membership),
        "notes": (body.notes or "").strip(), "status": "confirmed", "created_at": iso(now),
        "created_by": user["id"], "created_by_name": user.get("name", ""),
    }
    await _insert_booking_with_station_lock(booking)
    await _record_endpoint_activity(user, "booking.created", "bookings", "Created booking", locals())
    return booking


@api.post("/bookings/{booking_id}/cancel")
async def cancel_booking(booking_id: str, user=Depends(get_current_user)):
    if not has_permission(user, "bookings_cancel"):
        raise HTTPException(status_code=403, detail="Permission denied: bookings_cancel")
    booking = await db.ps5_bookings.find_one({"id": booking_id})
    if not booking:
        raise HTTPException(status_code=404, detail="Booking not found")
    if booking.get("status") != "confirmed":
        raise HTTPException(status_code=400, detail="Booking is already cancelled or completed")
    result = await db.ps5_bookings.update_one({"id": booking_id, "status": "confirmed"}, {"$set": {"status": "cancelled", "cancelled_at": iso(now_utc()), "cancelled_by": user["id"]}})
    if result.modified_count == 0:
        raise HTTPException(status_code=409, detail="Booking was already changed")
    await _record_endpoint_activity(user, "booking.cancelled", "bookings", "Cancelled booking", locals())
    return {"ok": True, "message": "Booking cancelled"}


@api.get("/ps5-bookings")
async def list_ps5_bookings(user=Depends(require_permission("view_bookings"))):
    now = now_utc()
    await _ps5_mark_no_shows(now)
    rows = await db.ps5_bookings.find(
        {"status": {"$in": ["confirmed", "no_show", "started", "completed"]}},
        {"_id": 0}
    ).sort("start_at", 1).to_list(5000)
    return [
        booking for booking in rows
        if _ps5_parse_datetime(booking["end_at"]) >= now - timedelta(days=1)
    ]


@api.post("/ps5-bookings")
async def create_ps5_booking(body: PS5BookingCreate, user=Depends(require_permission("bookings_create"))):
    customer_name = body.customer_name.strip()
    if not customer_name:
        raise HTTPException(status_code=400, detail="Customer name is required")

    start = _ps5_parse_datetime(body.start_at)
    end = _ps5_parse_datetime(body.end_at)
    duration_seconds = (end - start).total_seconds()
    if body.membership_id:
        if duration_seconds <= 0 or duration_seconds > 7200 or duration_seconds % 60 != 0:
            raise HTTPException(status_code=400, detail="Membership PS5 bookings must be between 1 and 120 minutes")
    elif duration_seconds not in (1800, 3600, 5400, 7200, 10800, 14400, 18000, 21600):
        raise HTTPException(status_code=400, detail="Regular PS5 bookings must be 30 minutes, 1 hour, 1.5 hours, or 2 to 6 hours")
    if start < now_utc():
        raise HTTPException(status_code=400, detail="Cannot create a booking in the past")

    stations = await db.tables.find(
        {"game_type": "ps5"}, {"_id": 0}
    ).sort("table_number", 1).to_list(length=None)
    if not stations:
        raise HTTPException(status_code=400, detail="No PS5 stations configured")

    pricing = await _get_game_pricing()
    hourly_rate = (pricing.get("ps5") or {}).get("players", {}).get(str(body.player_count))
    if hourly_rate is None:
        raise HTTPException(status_code=400, detail="Invalid PS5 player count or pricing")
    membership = None
    if body.membership_id:
        membership = await db.memberships.find_one(
            {"id": body.membership_id, "status": "active"}, {"_id": 0}
        )
        if not membership:
            raise HTTPException(status_code=404, detail="Active membership not found")
        state = await _membership_status(membership, at=start)
        if state["is_expired"]:
            raise HTTPException(status_code=400, detail="Membership will be expired at the booking time")
        if state["remaining_total_seconds"] <= 0:
            raise HTTPException(status_code=400, detail="Membership has no remaining hours")

        # Reserve the daily membership allowance at booking time. Actual usage is
        # still deducted only when the session starts; confirmed future bookings
        # reserve capacity so multiple bookings cannot exceed the daily limit.
        daily_allowance_seconds = min(int(membership.get("daily_minutes", 120)), 120) * 60
        daily_usage = membership.get("daily_usage") or {}
        existing_reservations = await db.ps5_bookings.find(
            {
                "membership_id": membership["id"],
                "status": "confirmed",
            },
            {"_id": 0, "start_at": 1, "end_at": 1},
        ).to_list(1000)

        day_cursor = start.astimezone(get_club_timezone()).date()
        final_day = (end - timedelta(microseconds=1)).astimezone(get_club_timezone()).date()
        while day_cursor <= final_day:
            day_start = datetime.combine(day_cursor, datetime.min.time(), tzinfo=get_club_timezone()).astimezone(timezone.utc)
            day_end = (datetime.combine(day_cursor, datetime.min.time(), tzinfo=get_club_timezone()) + timedelta(days=1)).astimezone(timezone.utc)

            requested_seconds = max(
                0,
                (min(end, day_end) - max(start, day_start)).total_seconds(),
            )
            reserved_seconds = 0
            for reservation in existing_reservations:
                reservation_start = _ps5_parse_datetime(reservation["start_at"])
                reservation_end = _ps5_parse_datetime(reservation["end_at"])
                reserved_seconds += max(
                    0,
                    (min(reservation_end, day_end) - max(reservation_start, day_start)).total_seconds(),
                )

            used_seconds = float(daily_usage.get(day_cursor.isoformat(), 0) or 0)
            if used_seconds + reserved_seconds + requested_seconds > daily_allowance_seconds:
                remaining_minutes = max(
                    0,
                    int((daily_allowance_seconds - used_seconds - reserved_seconds) // 60),
                )
                raise HTTPException(
                    status_code=400,
                    detail=f"Membership daily limit is 2 hours. Only {remaining_minutes} minute(s) remain for {day_cursor.isoformat()}.",
                )
            day_cursor += timedelta(days=1)

        # A reservation is not a play session: do not consume membership time
        # or charge extra-player fees until the actual session starts.
        amount = 0.0
    else:
        amount = round(float(hourly_rate) * duration_seconds / 3600, 2)

    selected = None
    if body.table_id:
        selected = next((station for station in stations if station["id"] == body.table_id), None)
        if not selected:
            raise HTTPException(status_code=404, detail="Selected PS5 station not found")
        if selected.get("status") == "maintenance":
            raise HTTPException(status_code=409, detail="Selected PS5 station is not available")
        if selected.get("status") == "running" and not await db.sessions.find_one(
            {"table_id": selected["id"], "status": "active", "game_type": "ps5"},
            {"_id": 1}
        ):
            raise HTTPException(status_code=409, detail="Selected PS5 station is not available")
        if not await _ps5_station_is_available(selected["id"], start, end):
            raise HTTPException(status_code=409, detail="Selected PS5 station already has an overlapping booking or active session")
    else:
        for station in stations:
            if station.get("status") == "maintenance":
                continue
            if station.get("status") == "running" and not await db.sessions.find_one(
                {"table_id": station["id"], "status": "active", "game_type": "ps5"},
                {"_id": 1}
            ):
                continue
            if await _ps5_station_is_available(station["id"], start, end):
                selected = station
                break
        if not selected:
            raise HTTPException(status_code=409, detail="No PS5 station is available for this time")

    now = now_utc()
    booking = {
        "id": str(uuid.uuid4()),
        "customer_name": customer_name,
        "phone": (body.phone or "").strip(),
        "table_id": selected["id"],
        "table_number": selected["table_number"],
        "table_name": selected.get("table_name", ""),
        "game_type": "ps5",
        "start_at": iso(start),
        "end_at": iso(end),
        "duration_minutes": int(duration_seconds / 60),
        "player_count": body.player_count,
        "hourly_rate": float(hourly_rate),
        "billing_type": "membership" if membership else "normal",
        "membership_id": membership["id"] if membership else None,
        "membership_name": membership.get("member_name") if membership else None,
        "amount": amount,
        "payment_due_at_session_end": bool(membership),
        "notes": (body.notes or "").strip(),
        "status": "confirmed",
        "created_at": iso(now),
        "created_by": user["id"],
        "created_by_name": user.get("name", ""),
    }
    await _insert_booking_with_station_lock(booking)
    await _record_endpoint_activity(user, "ps5_booking.created", "bookings", "Created PS5 booking", locals())
    return booking


@api.post("/ps5-bookings/{booking_id}/cancel")
async def cancel_ps5_booking(booking_id: str, user=Depends(require_permission("bookings_cancel"))):
    booking = await db.ps5_bookings.find_one({"id": booking_id})
    if not booking:
        raise HTTPException(status_code=404, detail="PS5 booking not found")
    if booking.get("status") != "confirmed":
        raise HTTPException(status_code=400, detail="Booking is already cancelled or completed")

    result = await db.ps5_bookings.update_one(
        {"id": booking_id, "status": "confirmed"},
        {"$set": {
            "status": "cancelled",
            "cancelled_at": iso(now_utc()),
            "cancelled_by": user["id"],
        }}
    )
    if result.modified_count == 0:
        raise HTTPException(status_code=409, detail="Booking was already changed")
    await _record_endpoint_activity(user, "ps5_booking.cancelled", "bookings", "Cancelled PS5 booking", locals())
    return {"ok": True, "message": "PS5 booking cancelled"}


def _table_size_key(value: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", str(value or "").strip().casefold()).strip("_")


@api.get("/table-sizes")
async def list_table_sizes(user=Depends(require_permission("view_table_types"))):
    # Backfill labels for existing table types so upgrades preserve current data.
    legacy = await db.table_types.find({}, {"_id": 0, "size": 1}).to_list(1000)
    for item in legacy:
        key = _table_size_key(item.get("size"))
        if key:
            label = " ".join(key.replace("_", " ").split()).title()
            await db.table_sizes.update_one(
                {"key": key},
                {"$setOnInsert": {"id": str(uuid.uuid4()), "key": key, "name": label, "status": "active", "created_at": iso(now_utc())}},
                upsert=True,
            )
    return await db.table_sizes.find({"status": "active"}, {"_id": 0}).sort("name", 1).to_list(500)


@api.post("/table-sizes")
async def create_table_size(body: dict = Body(...), user=Depends(require_permission("table_types_create"))):
    name = " ".join(str(body.get("name") or "").strip().split())
    key = _table_size_key(name)
    if not name or not key:
        raise HTTPException(status_code=400, detail="Size name is required")
    if await db.table_sizes.find_one({"key": key}, {"_id": 1}):
        raise HTTPException(status_code=409, detail="A size with this name already exists")
    doc = {"id": str(uuid.uuid4()), "key": key, "name": name, "status": "active", "created_at": iso(now_utc())}
    await db.table_sizes.insert_one(doc.copy())
    await _record_endpoint_activity(user, "table_size.created", "tables", f"Created table size {name}", locals())
    return doc


@api.put("/table-sizes/{size_id}")
async def update_table_size(size_id: str, body: dict = Body(...), user=Depends(require_permission("table_types_edit"))):
    current = await db.table_sizes.find_one({"id": size_id}, {"_id": 0})
    if not current:
        raise HTTPException(status_code=404, detail="Table size not found")
    name = " ".join(str(body.get("name") or "").strip().split())
    if not name:
        raise HTTPException(status_code=400, detail="Size name is required")
    duplicate = await db.table_sizes.find_one({"id": {"$ne": size_id}, "name": {"$regex": f"^{re.escape(name)}$", "$options": "i"}}, {"_id": 1})
    if duplicate:
        raise HTTPException(status_code=409, detail="A size with this name already exists")
    # Keep the key stable so existing table types and tables remain linked.
    await db.table_sizes.update_one({"id": size_id}, {"$set": {"name": name, "updated_at": iso(now_utc())}})
    return await db.table_sizes.find_one({"id": size_id}, {"_id": 0})


@api.delete("/table-sizes/{size_id}")
async def delete_table_size(size_id: str, user=Depends(require_permission("table_types_delete"))):
    current = await db.table_sizes.find_one({"id": size_id}, {"_id": 0})
    if not current:
        raise HTTPException(status_code=404, detail="Table size not found")
    used = await db.table_types.find_one({"size": current["key"]}, {"_id": 1})
    if used:
        raise HTTPException(status_code=409, detail="This size is used by table types. Edit the size name instead of deleting it.")
    await db.table_sizes.delete_one({"id": size_id})
    return {"ok": True}


@api.get("/table-types")
async def list_table_types(user=Depends(require_permission("view_table_types"))):
    return await db.table_types.find({}, {"_id": 0}).sort("name", 1).to_list(500)


@api.post("/table-types")
async def create_table_type(
    body: TableTypeIn,
    user=Depends(require_permission("table_types_create"))
):
    if not has_permission(user, "table_types_assign_games"):
        raise HTTPException(status_code=403, detail="Permission denied: table_types_assign_games")
    name = " ".join((body.name or "").strip().split())
    games = list(dict.fromkeys(
        _table_game_key(game)
        for game in body.supported_games
        if _table_game_key(game)
    ))

    allowed_games = await db.games.find(
        {"status": {"$ne": "inactive"}},
        {"_id": 0, "name": 1, "normalized_name": 1}
    ).to_list(1000)

    allowed = {
        _table_game_key(value)
        for game in allowed_games
        for value in (game.get("normalized_name"), game.get("name"))
        if _table_game_key(value)
    }

    if not name:
        raise HTTPException(
            status_code=400,
            detail="Table type name is required"
        )

    size_key = _table_size_key(body.size)
    if not await db.table_sizes.find_one({"key": size_key, "status": "active"}, {"_id": 1}):
        raise HTTPException(status_code=400, detail="Select a valid configured table size")

    if not games or any(g not in allowed for g in games):
        raise HTTPException(
            status_code=400,
            detail="Select supported games from Game Management"
        )

    duplicate = await db.table_types.find_one(
        {
            "name": {
                "$regex": f"^{re.escape(name)}$",
                "$options": "i"
            }
        },
        {"_id": 1}
    )

    if duplicate:
        raise HTTPException(
            status_code=409,
            detail="A table type with this name already exists"
        )

    doc = {
        "id": str(uuid.uuid4()),
        "name": name,
        "size": size_key,
        "supported_games": games,
        "status": body.status,
        "created_at": iso(now_utc())
    }

    await db.table_types.insert_one(doc.copy())
    await _record_endpoint_activity(user, "table_type.created", "tables", "Created table type", locals())
    return doc


@api.put("/table-types/{type_id}")
async def update_table_type(
    type_id: str,
    body: TableTypeUpdate,
    user=Depends(require_permission("table_types_edit"))
):
    current = await db.table_types.find_one({"id": type_id}, {"_id": 0})
    if not current:
        raise HTTPException(status_code=404, detail="Table type not found")
    if body.supported_games is not None and body.supported_games != current.get("supported_games") and not has_permission(user, "table_types_assign_games"):
        raise HTTPException(status_code=403, detail="Permission denied: table_types_assign_games")

    update = {
        k: v
        for k, v in body.model_dump(exclude_unset=True).items()
        if v is not None
    }

    if "name" in update:
        update["name"] = " ".join(update["name"].strip().split())

        if not update["name"]:
            raise HTTPException(
                status_code=400,
                detail="Table type name is required"
            )

    if "supported_games" in update:
        update["supported_games"] = list(dict.fromkeys(
            _table_game_key(game)
            for game in update["supported_games"]
            if _table_game_key(game)
        ))

    size = update.get("size", current["size"])
    if "size" in update:
        size = _table_size_key(size)
        if not await db.table_sizes.find_one({"key": size, "status": "active"}, {"_id": 1}):
            raise HTTPException(status_code=400, detail="Select a valid configured table size")
        update["size"] = size
    games = update.get(
        "supported_games",
        current["supported_games"]
    )

    if "supported_games" in update:
        allowed_games = await db.games.find(
            {"status": {"$ne": "inactive"}},
            {"_id": 0, "name": 1, "normalized_name": 1}
        ).to_list(1000)

        allowed = {
            _table_game_key(value)
            for game in allowed_games
            for value in (game.get("normalized_name"), game.get("name"))
            if _table_game_key(value)
        }

        if not games or any(game_key not in allowed for game_key in games):
            raise HTTPException(
                status_code=400,
                detail="One or more selected games are inactive or unavailable in Game Management"
            )

    if "name" in update:
        duplicate = await db.table_types.find_one(
            {
                "id": {"$ne": type_id},
                "name": {
                    "$regex": f"^{re.escape(update['name'])}$",
                    "$options": "i"
                }
            },
            {"_id": 1}
        )

        if duplicate:
            raise HTTPException(
                status_code=409,
                detail="A table type with this name already exists"
            )

    if update:
        await db.table_types.update_one(
            {"id": type_id},
            {"$set": update}
        )

    await _record_endpoint_activity(user, "table_type.updated", "tables", "Updated table type", locals())
    return await db.table_types.find_one(
        {"id": type_id},
        {"_id": 0}
    )


@api.delete("/table-types/{type_id}")
async def deactivate_table_type(type_id: str, user=Depends(require_permission("table_types_delete"))):
    current = await db.table_types.find_one({"id": type_id}, {"_id": 0})
    if not current:
        raise HTTPException(status_code=404, detail="Table type not found")
    used = await db.tables.find_one({"table_type_id": type_id}, {"_id": 1})
    if used:
        await db.table_types.update_one({"id": type_id}, {"$set": {"status": "inactive"}})
        return {"ok": True, "status": "inactive"}
    await db.table_types.delete_one({"id": type_id})
    await _record_endpoint_activity(user, "table_type.deactivated", "tables", "Deactivated table type", locals())
    return {"ok": True, "deleted": True}

@api.get("/tables")
async def list_tables(user=Depends(get_current_user)):
    # Session-start access may need a table/station picker even when the staff
    # member does not have the standalone Tables or PS5 sidebar module.
    can_start_sessions = has_permission(user, "sessions_start")
    can_view_tables = has_permission(user, "view_tables") or can_start_sessions
    can_view_all_tables = can_view_tables
    if not can_view_all_tables:
        raise HTTPException(status_code=403, detail="Permission denied: view_tables")

    tables = await db.tables.find({}, {"_id": 0}).sort("table_number", 1).to_list(1000)

    # Every table gets one permanent, opaque public QR identity. The platform
    # registry maps only its SHA-256 hash to a tenant; the raw token is returned
    # only to authorized staff so they can display/print the QR.
    if SAAS_MODE:
        platform = get_platform_db()
        club_id = str(user.get("club_id") or "")
        if not club_id:
            raise HTTPException(status_code=403, detail="Club identity is unavailable")
        for table in tables:
            token = table.get("qr_public_token")
            if not token:
                token = secrets.token_urlsafe(32)
                token_hash = hashlib.sha256(token.encode("utf-8")).hexdigest()
                await platform.table_qr_tokens.update_one(
                    {"token_hash": token_hash},
                    {"$setOnInsert": {"token_hash": token_hash, "club_id": club_id,
                                      "table_id": table["id"], "status": "active",
                                      "created_at": now_utc()}},
                    upsert=True,
                )
                await db.tables.update_one(
                    {"id": table["id"], "$or": [{"qr_public_token": {"$exists": False}}, {"qr_public_token": None}]},
                    {"$set": {"qr_public_token": token, "qr_enabled": table.get("qr_enabled", True)}},
                )
                persisted = await db.tables.find_one({"id": table["id"]}, {"_id": 0, "qr_public_token": 1})
                persisted_token = (persisted or {}).get("qr_public_token")
                if persisted_token != token:
                    await platform.table_qr_tokens.update_one(
                        {"token_hash": token_hash},
                        {"$set": {"status": "revoked", "revoked_at": now_utc()}},
                    )
                token = persisted_token
                table["qr_public_token"] = token
            if token:
                token_hash = hashlib.sha256(token.encode("utf-8")).hexdigest()
                await platform.table_qr_tokens.update_one(
                    {"token_hash": token_hash},
                    {"$setOnInsert": {"token_hash": token_hash, "club_id": club_id,
                                      "table_id": table["id"], "status": "active",
                                      "created_at": now_utc()}},
                    upsert=True,
                )
            table["qr_enabled"] = table.get("qr_enabled", True) is not False
        # QR tokens are staff-only fields; this endpoint is already authenticated.
    for table in tables:
        if table.get("game_type") == "ps5":
            table["table_size"] = "ps5"
            table["supported_games"] = ["ps5"]
        elif not table.get("table_size"):
            # Backward compatibility for tables created before physical table types.
            old_game = table.get("game_type", "snooker")
            table["table_size"] = "small" if old_game in ("pool", "mini_snooker") else "large"
            table["supported_games"] = ["pool", "mini_snooker"] if table["table_size"] == "small" else ["snooker"]
        if not has_permission(user, "view_qr"):
            table.pop("qr_public_token", None)
    return tables

@api.post("/tables")
async def create_table(body: TableIn, user=Depends(require_permission("tables_create"))):
    table_number = body.table_number.strip()
    table_name = body.table_name.strip()
    if not table_number or not table_name:
        raise HTTPException(status_code=400, detail="Table number and name are required")
    duplicate = await db.tables.find_one({"table_number": {"$regex": f"^{__import__('re').escape(table_number)}$", "$options": "i"}}, {"_id": 1})
    if duplicate:
        raise HTTPException(status_code=409, detail="A table or PS5 station with this number already exists")
    table_type = None
    if body.table_type_id:
        table_type = await db.table_types.find_one({"id": body.table_type_id, "status": "active"}, {"_id": 0})
        if not table_type:
            raise HTTPException(status_code=400, detail="Selected table type is unavailable")
    size = table_type.get("size") if table_type else body.table_size
    games = table_type.get("supported_games") if table_type else (body.supported_games or [])
    if not games:
        raise HTTPException(status_code=400, detail="Select a table type with supported games")
    is_ps = games == ["ps5"]
    t = {
        "id": str(uuid.uuid4()), "table_number": table_number, "table_name": table_name,
        "table_size": size,
        "table_type_id": table_type.get("id") if table_type else body.table_type_id,
        "table_type_name": table_type.get("name") if table_type else body.table_type_name,
        "supported_games": ["ps5"] if is_ps else games,
        "hourly_rate": 0.0, "status": body.status, "created_at": iso(now_utc()),
    }
    if is_ps:
        t["game_type"] = "ps5"
    if SAAS_MODE:
        qr_token = secrets.token_urlsafe(32)
        qr_hash = hashlib.sha256(qr_token.encode("utf-8")).hexdigest()
        metadata = await db.settings.find_one({"key": "saas_club_metadata"}, {"_id": 0, "club_id": 1})
        club_id = (metadata or {}).get("club_id")
        if not club_id:
            raise HTTPException(status_code=500, detail="Club metadata is missing")
        await get_platform_db().table_qr_tokens.insert_one({
            "token_hash": qr_hash, "club_id": club_id, "table_id": t["id"],
            "status": "active", "created_at": now_utc(),
        })
        t["qr_public_token"] = qr_token
        t["qr_enabled"] = True
    await db.tables.insert_one(t.copy())
    await record_activity(user, "table.created", "tables", f'Created table {t["table_number"]} — {t["table_name"]}', {
        "record_type": "table", "record_id": t["id"], "table_number": t["table_number"],
        "new": {k: v for k, v in t.items() if k not in {"qr_public_token"}},
    })
    response = {k: v for k, v in t.items() if k != "_id"}
    if not has_permission(user, "view_qr"):
        response.pop("qr_public_token", None)
    return response

@api.patch("/tables/{table_id}/qr")
async def update_table_qr_settings(table_id: str, body: dict = Body(...), user=Depends(require_permission("qr_enable_disable"))):
    enabled = body.get("enabled")
    if not isinstance(enabled, bool):
        raise HTTPException(status_code=400, detail="QR enabled must be true or false")
    before = await db.tables.find_one({"id": table_id}, {"_id": 0, "table_number": 1, "table_name": 1, "qr_enabled": 1})
    result = await db.tables.update_one({"id": table_id}, {"$set": {"qr_enabled": enabled}})
    if result.matched_count == 0:
        raise HTTPException(status_code=404, detail="Table not found")
    await record_activity(user, "table.qr_updated", "tables", f'Changed QR ordering for table {(before or {}).get("table_number", table_id)}', {"record_type":"table", "record_id":table_id, "old":{"qr_enabled":(before or {}).get("qr_enabled")}, "new":{"qr_enabled":enabled}})
    return {"ok": True, "enabled": enabled}


@api.post("/tables/{table_id}/qr/regenerate")
async def regenerate_table_qr(table_id: str, user=Depends(require_permission("qr_regenerate"))):
    table = await db.tables.find_one({"id": table_id}, {"_id": 0, "qr_public_token": 1})
    if not table:
        raise HTTPException(status_code=404, detail="Table not found")
    new_token = secrets.token_urlsafe(32)
    new_hash = hashlib.sha256(new_token.encode("utf-8")).hexdigest()
    if SAAS_MODE:
        platform = get_platform_db()
        club_id = str(user.get("club_id") or "")
        if not club_id:
            raise HTTPException(status_code=403, detail="Club identity is unavailable")
        old_token = table.get("qr_public_token")
        if old_token:
            old_hash = hashlib.sha256(old_token.encode("utf-8")).hexdigest()
            await platform.table_qr_tokens.update_one(
                {"token_hash": old_hash, "club_id": club_id, "table_id": table_id},
                {"$set": {"status": "revoked", "revoked_at": now_utc()}},
            )
        await platform.table_qr_tokens.insert_one({
            "token_hash": new_hash, "club_id": club_id, "table_id": table_id,
            "status": "active", "created_at": now_utc(),
        })
    await db.tables.update_one({"id": table_id}, {"$set": {"qr_public_token": new_token, "qr_enabled": True}})
    await record_activity(user, "table.qr_regenerated", "tables", f'Regenerated QR code for table {table.get("table_number", table_id)}', {"record_type":"table", "record_id":table_id, "new":{"qr_enabled":True, "qr_token_regenerated":True}})
    return {"ok": True, "qr_public_token": new_token, "qr_enabled": True}


@api.post("/ps5-stations")
async def create_ps5_station(body: PS5StationIn, user=Depends(require_permission("tables_create"))):
    table_number = body.table_number.strip()
    table_name = body.table_name.strip()

    if not table_number or not table_name:
        raise HTTPException(status_code=400, detail="Station number and name are required")

    # Station numbers must be unique across all tables and PS5 stations.
    existing_numbers = await db.tables.find(
        {}, {"_id": 0, "table_number": 1}
    ).to_list(length=None)

    if any(
        (row.get("table_number") or "").strip().casefold() == table_number.casefold()
        for row in existing_numbers
    ):
        raise HTTPException(
            status_code=409,
            detail="A table or PS5 station with this number already exists"
        )

    station = {
        "id": str(uuid.uuid4()),
        "table_number": table_number,
        "table_name": table_name,
        "hourly_rate": 0.0,
        "status": body.status,
        "game_type": "ps5",
        "created_at": iso(now_utc()),
    }
    await db.tables.insert_one(station.copy())
    await record_activity(user, "ps5_station.created", "bookings", f'Created PS5 station {table_number} — {table_name}', {"record_type":"ps5_station", "record_id":station["id"], "new":station})
    return station


@api.put("/ps5-stations/{station_id}")
async def update_ps5_station(
    station_id: str,
    body: PS5StationUpdate,
    user=Depends(require_permission("tables_edit")),
):
    station = await db.tables.find_one(
        {"id": station_id, "game_type": "ps5"},
        {"_id": 0},
    )
    if not station:
        raise HTTPException(status_code=404, detail="PS5 station not found")

    update = {
        key: value.strip() if isinstance(value, str) else value
        for key, value in body.model_dump(exclude_unset=True).items()
        if value is not None
    }
    if not update:
        raise HTTPException(status_code=400, detail="No fields to update")

    if "table_number" in update and not update["table_number"]:
        raise HTTPException(status_code=400, detail="Station number is required")
    if "table_name" in update and not update["table_name"]:
        raise HTTPException(status_code=400, detail="Station name is required")

    if "table_number" in update:
        duplicate = await db.tables.find_one(
            {
                "id": {"$ne": station_id},
                "table_number": {
                    "$regex": f"^{__import__('re').escape(update['table_number'])}$",
                    "$options": "i",
                },
            },
            {"_id": 1},
        )
        if duplicate:
            raise HTTPException(
                status_code=409,
                detail="A table or PS5 station with this number already exists",
            )

    if "status" in update:
        active_session = await db.sessions.find_one(
            {"table_id": station_id, "status": "active"},
            {"_id": 1},
        )
        if active_session:
            raise HTTPException(
                status_code=409,
                detail="Cannot change station status while it has an active session",
            )

    await db.tables.update_one({"id": station_id}, {"$set": update})
    updated = await db.tables.find_one({"id": station_id}, {"_id": 0})
    await record_activity(user, "ps5_station.updated", "bookings", f'Updated PS5 station {updated.get("table_number", station_id)}', {"record_type":"ps5_station", "record_id":station_id, "old":station, "new":updated})
    return updated


@api.put("/tables/{table_id}")
async def update_table(table_id: str, body: TableUpdate, user=Depends(require_permission("tables_edit"))):
    update = {k: v for k, v in body.model_dump().items() if v is not None}
    if not update:
        raise HTTPException(status_code=400, detail="No fields to update")
    existing = await db.tables.find_one({"id": table_id}, {"_id": 0})
    if not existing:
        raise HTTPException(status_code=404, detail="Table not found")
    is_ps5 = existing.get("game_type") == "ps5" or existing.get("table_size") == "ps5"
    if is_ps5:
        active_session = await db.sessions.find_one({"table_id": table_id, "status": "active"}, {"_id": 1})
        if active_session and "status" in update:
            raise HTTPException(status_code=409, detail="Cannot change station status while it has an active session")
    if "table_type_id" in update:
        selected_type = await db.table_types.find_one({"id": update["table_type_id"], "status": "active"}, {"_id": 0})
        if not selected_type:
            raise HTTPException(status_code=400, detail="Selected table type is unavailable")
        update.update({"table_type_name": selected_type["name"], "table_size": selected_type["size"], "supported_games": selected_type["supported_games"]})
        if selected_type.get("supported_games") == ["ps5"]:
            update["game_type"] = "ps5"
        else:
            update.pop("game_type", None)
    elif "table_size" in update and "supported_games" not in update:
        # A size label is descriptive metadata; it must not infer game compatibility.
        update["supported_games"] = existing.get("supported_games", [])
    if "supported_games" in update and update["supported_games"] == ["ps5"]:
        update["game_type"] = "ps5"
    unset = {} if update.get("game_type") == "ps5" else ({"game_type": ""} if not is_ps5 else {})
    res = await db.tables.update_one({"id": table_id}, {"$set": update, **({"$unset": unset} if unset else {})})
    if res.matched_count == 0:
        raise HTTPException(status_code=404, detail="Table not found")
    t = await db.tables.find_one({"id": table_id}, {"_id": 0})
    await record_activity(user, "table.updated", "tables", f'Updated table {t.get("table_number", table_id)} — {t.get("table_name", "")}', {"record_type":"table", "record_id":table_id, "old":{k:v for k,v in existing.items() if k != "qr_public_token"}, "new":{k:v for k,v in t.items() if k != "qr_public_token"}})
    return t

@api.delete("/tables/{table_id}")
async def delete_table(table_id: str, user=Depends(get_current_user)):
    table = await db.tables.find_one({"id": table_id}, {"_id": 0})
    if not table:
        raise HTTPException(status_code=404, detail="Table not found")

    required_permission = "tables_delete"
    if not has_permission(user, required_permission):
        raise HTTPException(status_code=403, detail=f"Permission denied: {required_permission}")

    if table.get("game_type") == "ps5":
        active_session = await db.sessions.find_one(
            {"table_id": table_id, "status": "active"}, {"_id": 1}
        )
        if active_session:
            raise HTTPException(status_code=409, detail="Cannot delete a PS5 station with an active session")
        future_booking = await db.ps5_bookings.find_one({
            "table_id": table_id,
            "status": "confirmed",
            "end_at": {"$gt": iso(now_utc())},
        }, {"_id": 1})
        if future_booking:
            raise HTTPException(status_code=409, detail="Cancel its future confirmed bookings before deleting this PS5 station")

    res = await db.tables.delete_one({"id": table_id})
    if res.deleted_count:
        await record_activity(user, "table.deleted", "tables", f'Deleted table {table.get("table_number", table_id)} — {table.get("table_name", "")}', {"record_type":"table", "record_id":table_id, "old":table})
    return {"deleted": res.deleted_count}

# ---- Categories ----

@api.get("/categories")
async def list_categories(user=Depends(require_permission("view_snacks"))):
    categories = await db.categories.find({}, {"_id": 0}).sort("name", 1).to_list(100)
    return categories

@api.post("/categories")
async def create_category(body: CategoryIn, user=Depends(require_permission("snacks_manage_categories"))):
    name = " ".join((body.name or "").strip().split())

    if not name:
        raise HTTPException(status_code=400, detail="Category name is required")

    existing = await db.categories.find_one({
        "name": {"$regex": f"^{__import__('re').escape(name)}$", "$options": "i"}
    })

    if existing:
        raise HTTPException(status_code=400, detail="Category already exists")

    category = {
        "id": str(uuid.uuid4()),
        "name": name,
        "created_at": iso(now_utc())
    }

    await db.categories.insert_one(category.copy())
    await record_activity(user, "snack_category.created", "food", f'Created snack category {name}', {"record_type":"snack_category", "record_id":category["id"], "new":category})
    return category


@api.put("/categories/{category_id}")
async def update_category(
    category_id: str,
    body: CategoryIn,
    user=Depends(require_permission("snacks_manage_categories"))
):
    name = " ".join((body.name or "").strip().split())

    if not name:
        raise HTTPException(status_code=400, detail="Category name is required")

    category = await db.categories.find_one({"id": category_id}, {"_id": 0})
    if not category:
        raise HTTPException(status_code=404, detail="Category not found")

    duplicate = await db.categories.find_one({
        "name": {"$regex": f"^{__import__('re').escape(name)}$", "$options": "i"},
        "id": {"$ne": category_id}
    })
    if duplicate:
        raise HTTPException(status_code=400, detail="Category already exists")

    old_name = category["name"]
    await db.categories.update_one(
        {"id": category_id},
        {"$set": {"name": name, "updated_at": iso(now_utc())}}
    )

    # Keep existing menu items assigned to this category after it is renamed.
    if old_name != name:
        await db.snacks.update_many(
            {"category": old_name},
            {"$set": {"category": name}}
        )

    updated_category = await db.categories.find_one({"id": category_id}, {"_id": 0})
    await record_activity(user, "snack_category.updated", "food", f'Renamed snack category {old_name} to {name}', {"record_type":"snack_category", "record_id":category_id, "old":{"name":old_name}, "new":updated_category})
    return updated_category


@api.delete("/categories/{category_id}")
async def delete_category(
    category_id: str,
    user=Depends(require_permission("snacks_manage_categories"))
):
    category = await db.categories.find_one({"id": category_id}, {"_id": 0})
    if not category:
        raise HTTPException(status_code=404, detail="Category not found")

    assigned_count = await db.snacks.count_documents({"category": category["name"]})
    if assigned_count:
        raise HTTPException(
            status_code=400,
            detail=f'Cannot delete "{category["name"]}" because {assigned_count} menu item(s) still use it. Reassign or delete those items first.'
        )

    result = await db.categories.delete_one({"id": category_id})
    if result.deleted_count:
        await record_activity(user, "snack_category.deleted", "food", f'Deleted snack category {category["name"]}', {"record_type":"snack_category", "record_id":category_id, "old":category})
    return {"deleted": result.deleted_count}

# ---- Snacks ----

@api.get("/snacks")
async def list_snacks(user=Depends(require_permission("view_snacks"))):
    snacks = await db.snacks.find(
        {},
        {"_id": 0}
    ).sort("name", 1).to_list(1000)

    return snacks

@api.post("/snacks")
async def create_snack(body: SnackIn, user=Depends(require_permission("snacks_create"))):
    s = {"id": str(uuid.uuid4()), **body.model_dump(), "created_at": iso(now_utc())}
    await db.snacks.insert_one(s.copy())
    await record_activity(user, "snack.created", "food", f'Added snack {s.get("name", "")}', {"record_type":"snack", "record_id":s["id"], "new":s})
    return {k: v for k, v in s.items() if k != "_id"}

@api.put("/snacks/{snack_id}")
async def update_snack(snack_id: str, body: SnackUpdate, user=Depends(require_permission("snacks_edit"))):
    update = {k: v for k, v in body.model_dump().items() if v is not None}
    if not update:
        raise HTTPException(status_code=400, detail="No fields to update")
    before = await db.snacks.find_one({"id": snack_id}, {"_id": 0})
    res = await db.snacks.update_one({"id": snack_id}, {"$set": update})
    if res.matched_count == 0:
        raise HTTPException(status_code=404, detail="Snack not found")
    s = await db.snacks.find_one({"id": snack_id}, {"_id": 0})
    await record_activity(user, "snack.updated", "food", f'Updated snack {s.get("name", snack_id)}', {"record_type":"snack", "record_id":snack_id, "old":before, "new":s})
    return s

@api.delete("/snacks/{snack_id}")
async def delete_snack(snack_id: str, user=Depends(require_permission("snacks_delete"))):
    before = await db.snacks.find_one({"id": snack_id}, {"_id": 0})
    res = await db.snacks.delete_one({"id": snack_id})
    if res.deleted_count:
        await record_activity(user, "snack.deleted", "food", f'Deleted snack {(before or {}).get("name", snack_id)}', {"record_type":"snack", "record_id":snack_id, "old":before})
    return {"deleted": res.deleted_count}



# ---- Live TV configuration and public display data ----
LIVE_TV_DISPLAY_KEYS = {
    "available_tables", "running_sessions", "game_pricing",
    "snacks_menu", "membership_packages", "happy_hours",
}
LIVE_TV_SESSION_FIELD_KEYS = {
    "table_name", "game_type", "duration", "customer_name", "session_amount",
}


class LiveTVConfigIn(BaseModel):
    name: str = Field(min_length=2, max_length=60)
    games: List[str] = Field(min_length=1, max_length=100)
    table_ids: List[str] = Field(min_length=1, max_length=200)
    display: Dict[str, bool] = Field(default_factory=dict)
    session_fields: Dict[str, bool] = Field(default_factory=dict)


def _live_tv_clean_config(body: LiveTVConfigIn) -> dict:
    name = " ".join(body.name.split())
    games = list(dict.fromkeys(str(game).strip().lower() for game in body.games))
    table_ids = list(dict.fromkeys(str(table_id).strip() for table_id in body.table_ids))
    if not name:
        raise HTTPException(status_code=400, detail="TV name is required")
    if not games or any(not game or len(game) > 100 for game in games):
        raise HTTPException(status_code=400, detail="Select valid games")
    if not table_ids or any(not table_id or len(table_id) > 100 for table_id in table_ids):
        raise HTTPException(status_code=400, detail="Select at least one valid table")
    display = {key: bool(body.display.get(key, False)) for key in LIVE_TV_DISPLAY_KEYS}
    session_fields = {
        key: bool(body.session_fields.get(key, False))
        for key in LIVE_TV_SESSION_FIELD_KEYS
    }
    # Privacy defaults are enforced server-side, even if an old/malicious client omits them.
    session_fields.setdefault("customer_name", False)
    session_fields.setdefault("session_amount", False)
    return {
        "name": name,
        "games": games,
        "table_ids": table_ids,
        "display": display,
        "session_fields": session_fields,
    }


def _live_tv_game_key(value: str) -> str:
    return re.sub(r"\s+", "_", str(value or "").strip().casefold())


def _live_tv_table_games(table: dict) -> list[str]:
    """Resolve supported games for both current and legacy table records."""
    raw_games = table.get("supported_games")
    if not raw_games:
        game_type = table.get("game_type")
        if game_type:
            raw_games = [game_type]
        elif table.get("table_size") in ("ps", "ps5"):
            raw_games = ["ps5"]
        elif table.get("table_size") == "small":
            raw_games = ["pool", "mini_snooker"]
        elif table.get("table_size") in ("large", "medium"):
            raw_games = ["snooker"]
        else:
            raw_games = []
    if table.get("game_type") == "ps5" or table.get("table_size") in ("ps", "ps5"):
        raw_games = ["ps5"]
    return list(dict.fromkeys(_live_tv_game_key(game) for game in raw_games if game))


def _live_tv_table_status(table: dict, has_session: bool = False) -> str:
    """Normalize Table Management statuses for the customer-facing display."""
    if has_session:
        return "in_use"
    status = str(table.get("status") or "available").strip().casefold()
    # `active` is retained only for compatibility with older table records.
    if status in {"available", "active"}:
        return "available"
    return "unavailable"


async def _live_tv_available_games():
    rows = await db.games.find(
        {"status": {"$ne": "inactive"}},
        {"_id": 0, "id": 1, "name": 1, "normalized_name": 1, "status": 1},
    ).sort("created_at", 1).to_list(1000)
    result = []
    seen = set()
    for row in rows:
        name = str(row.get("name") or "").strip()
        key = _live_tv_game_key(row.get("normalized_name") or name)
        if not name or not key or key in seen:
            continue
        seen.add(key)
        result.append({"value": key, "label": name})
    return result


async def _live_tv_validate_tables(config: dict):
    available_games = await _live_tv_available_games()
    available_keys = {item["value"] for item in available_games}
    if any(game not in available_keys for game in config["games"]):
        raise HTTPException(status_code=400, detail="One or more selected games are inactive or unavailable in Game Management")

    tables = await db.tables.find(
        {"id": {"$in": config["table_ids"]}},
        {"_id": 0, "id": 1, "table_name": 1, "table_number": 1, "game_type": 1, "supported_games": 1, "table_size": 1},
    ).to_list(len(config["table_ids"]))
    table_map = {table["id"]: table for table in tables}
    if len(table_map) != len(config["table_ids"]):
        raise HTTPException(status_code=400, detail="One or more selected tables no longer exist in this club")
    selected_games = {_live_tv_game_key(game) for game in config["games"]}
    for table in tables:
        table_games = set(_live_tv_table_games(table))
        if not table_games.intersection(selected_games):
            raise HTTPException(
                status_code=400,
                detail="A selected table does not support any of the selected games",
            )


@api.get("/live-tv/options")
async def live_tv_options(user=Depends(require_permission("view_live_tv"))):
    games = await _live_tv_available_games()
    tables = await db.tables.find(
        {},
        {"_id": 0, "id": 1, "table_name": 1, "table_number": 1, "game_type": 1,
         "supported_games": 1, "table_size": 1, "table_type_name": 1, "status": 1},
    ).sort("table_number", 1).to_list(1000)
    # Only return tables that currently support at least one active Game Management entry.
    active_game_keys = {game["value"] for game in games}
    available_tables = []
    for table in tables:
        supported = _live_tv_table_games(table)
        if any(game in active_game_keys for game in supported):
            table["supported_games"] = supported
            available_tables.append(table)
    return {"games": games, "tables": available_tables}


def _live_tv_public_url(token: str, request: Request) -> str:
    return f"{str(request.base_url).rstrip('/')}/live-tv/display/{token}"


@api.get("/live-tv")
async def list_live_tvs(request: Request, user=Depends(require_permission("view_live_tv"))):
    rows = await db.live_tvs.find(
        {"status": {"$ne": "deleted"}},
        {"_id": 0, "id": 1, "tv_number": 1, "name": 1, "games": 1,
         "table_ids": 1, "display": 1, "session_fields": 1, "status": 1,
         "public_token": 1, "public_url": 1, "created_at": 1, "updated_at": 1},
    ).sort("created_at", -1).to_list(200)
    for row in rows:
        row["public_url"] = row.get("public_url")
        row.pop("public_token", None)
    return rows


@api.post("/live-tv")
async def create_live_tv(body: LiveTVConfigIn, request: Request, user=Depends(require_permission("live_tv_create"))):
    config = _live_tv_clean_config(body)
    await _live_tv_validate_tables(config)
    await db.live_tvs.create_index("id", unique=True, name="uq_live_tv_id")
    await db.live_tvs.create_index("tv_number", unique=True, name="uq_live_tv_number")

    counter = await db.counters.find_one_and_update(
        {"_id": "live_tv_sequence"},
        {"$inc": {"sequence": 1}},
        upsert=True,
        return_document=ReturnDocument.AFTER,
    )
    tv_number = f"TV-{int(counter['sequence']):02d}"
    tv_id = str(uuid.uuid4())
    raw_token = secrets.token_urlsafe(32)
    token_hash = hashlib.sha256(raw_token.encode("utf-8")).hexdigest()
    now = now_utc()

    public_url = _live_tv_public_url(raw_token, request)
    record = {
        "id": tv_id,
        "tv_number": tv_number,
        "public_url": public_url,
        **config,
        "status": "active",
        "public_token": raw_token,
        "created_at": iso(now),
        "updated_at": iso(now),
        "created_by": user.get("id"),
    }
    await db.live_tvs.insert_one(record)
    if SAAS_MODE:
        from saas_core.database import get_platform_db
        metadata = await db.settings.find_one(
            {"key": "saas_club_metadata"}, {"_id": 0, "club_id": 1}
        )
        club_id = (metadata or {}).get("club_id")
        if not club_id:
            await db.live_tvs.delete_one({"id": tv_id})
            raise HTTPException(status_code=500, detail="Club metadata is missing")
        try:
            await get_platform_db().live_tv_tokens.insert_one({
                "token_hash": token_hash,
                "club_id": club_id,
                "tv_id": tv_id,
                "status": "active",
                "created_at": now,
            })
        except Exception:
            await db.live_tvs.delete_one({"id": tv_id})
            raise

    await _record_endpoint_activity(user, "live_tv.created", "settings", "Created Live TV channel", locals())
    return {
        "id": tv_id,
        "tv_number": tv_number,
        "name": config["name"],
        "games": config["games"],
        "table_ids": config["table_ids"],
        "display": config["display"],
        "session_fields": config["session_fields"],
        "status": "active",
        "public_url": public_url,
        "created_at": iso(now),
    }


@api.put("/live-tv/{tv_id}")
async def update_live_tv(tv_id: str, body: LiveTVConfigIn, user=Depends(require_permission("live_tv_edit"))):
    config = _live_tv_clean_config(body)
    await _live_tv_validate_tables(config)
    result = await db.live_tvs.update_one(
        {"id": tv_id, "status": {"$ne": "deleted"}},
        {"$set": {**config, "updated_at": iso(now_utc())}},
    )
    if result.matched_count == 0:
        raise HTTPException(status_code=404, detail="TV configuration not found")
    await _record_endpoint_activity(user, "live_tv.updated", "settings", "Updated Live TV channel", locals())
    return {"ok": True, "updated": True}


@api.delete("/live-tv/{tv_id}")
async def delete_live_tv(tv_id: str, user=Depends(require_permission("live_tv_delete"))):
    tv = await db.live_tvs.find_one({"id": tv_id, "status": {"$ne": "deleted"}}, {"_id": 0, "id": 1, "public_token": 1})
    if not tv:
        raise HTTPException(status_code=404, detail="TV configuration not found")
    await db.live_tvs.update_one(
        {"id": tv_id},
        {"$set": {"status": "deleted", "public_token": None, "updated_at": iso(now_utc())}},
    )
    if SAAS_MODE and tv.get("public_token"):
        from saas_core.database import get_platform_db
        token_hash = hashlib.sha256(tv["public_token"].encode("utf-8")).hexdigest()
        await get_platform_db().live_tv_tokens.update_one(
            {"token_hash": token_hash},
            {"$set": {"status": "revoked", "revoked_at": now_utc()}},
        )
    await _record_endpoint_activity(user, "live_tv.deleted", "settings", "Deleted Live TV channel", locals())
    return {"ok": True, "deleted": True}


@api.post("/live-tv/{tv_id}/rotate-link")
async def rotate_live_tv_link(tv_id: str, request: Request, user=Depends(require_permission("live_tv_rotate_link"))):
    tv = await db.live_tvs.find_one(
        {"id": tv_id, "status": "active"},
        {"_id": 0, "id": 1, "public_token": 1},
    )
    if not tv:
        raise HTTPException(status_code=404, detail="Active TV configuration not found")
    if not SAAS_MODE:
        raise HTTPException(status_code=501, detail="Public TV links are available in SaaS mode")
    from saas_core.database import get_platform_db
    platform = get_platform_db()
    old_token = tv.get("public_token")
    if old_token:
        old_hash = hashlib.sha256(old_token.encode("utf-8")).hexdigest()
        await platform.live_tv_tokens.update_one(
            {"token_hash": old_hash},
            {"$set": {"status": "revoked", "revoked_at": now_utc()}},
        )
    raw_token = secrets.token_urlsafe(32)
    token_hash = hashlib.sha256(raw_token.encode("utf-8")).hexdigest()
    metadata = await db.settings.find_one({"key": "saas_club_metadata"}, {"_id": 0, "club_id": 1})
    club_id = (metadata or {}).get("club_id")
    if not club_id:
        raise HTTPException(status_code=500, detail="Club metadata is missing")
    await platform.live_tv_tokens.insert_one({
        "token_hash": token_hash, "club_id": club_id, "tv_id": tv_id,
        "status": "active", "created_at": now_utc(),
    })
    public_url = _live_tv_public_url(raw_token, request)
    await db.live_tvs.update_one(
        {"id": tv_id},
        {"$set": {"public_token": raw_token, "public_url": public_url, "updated_at": iso(now_utc())}},
    )
    await _record_endpoint_activity(user, "live_tv.link_rotated", "settings", "Rotated Live TV link", locals())
    return {"id": tv_id, "public_url": public_url}


async def build_live_tv_public_snapshot(tenant_db, tv: dict, club_name: str) -> dict:
    """Build a strictly allow-listed public payload; never return raw session/customer documents."""
    selected_ids = tv.get("table_ids") or []
    tables = await tenant_db.tables.find(
        {"id": {"$in": selected_ids}},
        {"_id": 0, "id": 1, "table_number": 1, "table_name": 1,
         "status": 1, "game_type": 1, "supported_games": 1,
         "table_size": 1, "hourly_rate": 1},
    ).sort("table_number", 1).to_list(len(selected_ids))
    active_sessions = await tenant_db.sessions.find(
        {"status": "active", "table_id": {"$in": selected_ids}},
        {"_id": 0, "id": 1, "table_id": 1, "game_type": 1, "start_time": 1,
         "duration_minutes": 1, "is_paused": 1, "paused_seconds": 1,
         "pause_started_at": 1, "customer_name": 1, "table_amount": 1, "rate_used": 1,
         "billing_type": 1, "membership_extra_player_charge": 1,
         "game_timer_enabled": 1, "game_billing_segments": 1, "test_time_multiplier": 1},
    ).to_list(len(selected_ids))
    sessions_by_table = {row.get("table_id"): row for row in active_sessions}
    display = tv.get("display") or {}
    fields = tv.get("session_fields") or {}
    output_tables = []
    running = []

    now = datetime.now(timezone.utc)
    for table in tables:
        table_games = _live_tv_table_games(table)
        selected_game_keys = {_live_tv_game_key(game) for game in (tv.get("games") or [])}
        selected_games = [game for game in table_games if game in selected_game_keys]
        if not selected_games:
            continue
        session = sessions_by_table.get(table["id"])
        normalized_status = _live_tv_table_status(table, has_session=bool(session))
        table_item = {
            "id": table["id"],
            "table_number": table.get("table_number"),
            "table_name": table.get("table_name") or f"Table {table.get('table_number', '')}",
            "game_types": selected_games,
            "status": normalized_status,
        }
        if display.get("available_tables") and normalized_status == "available":
            output_tables.append(table_item)
        elif display.get("running_sessions") and session:
            output_tables.append(table_item)

        if session and display.get("running_sessions"):
            session_item = {"table_id": table["id"]}
            if fields.get("table_name"):
                session_item["table_name"] = table_item["table_name"]
            if fields.get("game_type"):
                session_item["game_type"] = session.get("game_type") or selected_games[0]
            if fields.get("duration"):
                try:
                    # Match the timer source used by the Tables/Active Sessions
                    # screen. Game-timer sessions must use their billing segments
                    # (not the session's original start_time), because extensions,
                    # countdown blocks and pauses are tracked per segment.
                    if session.get("game_timer_enabled"):
                        timer_summary = _game_timer_segment_summary(session, now)
                        elapsed = int(timer_summary["duration_seconds"])
                    else:
                        started = datetime.fromisoformat(str(session.get("start_time")).replace("Z", "+00:00"))
                        if started.tzinfo is None:
                            started = started.replace(tzinfo=timezone.utc)
                        elapsed = max(0, int((now - started).total_seconds()))
                        elapsed -= int(session.get("paused_seconds") or 0)
                        if session.get("is_paused") and session.get("pause_started_at"):
                            paused_at = datetime.fromisoformat(str(session["pause_started_at"]).replace("Z", "+00:00"))
                            if paused_at.tzinfo is None:
                                paused_at = paused_at.replace(tzinfo=timezone.utc)
                            elapsed -= max(0, int((now - paused_at).total_seconds()))
                        elapsed = max(0, elapsed)
                    session_item["duration_seconds"] = elapsed
                    session_item["duration_minutes"] = elapsed // 60
                except (TypeError, ValueError, KeyError):
                    fallback_minutes = max(0, int(session.get("duration_minutes") or 0))
                    session_item["duration_seconds"] = fallback_minutes * 60
                    session_item["duration_minutes"] = fallback_minutes
                session_item["is_paused"] = bool(session.get("is_paused"))
            if fields.get("customer_name"):
                session_item["customer_name"] = str(session.get("customer_name") or "")[:80]
            if fields.get("session_amount"):
                if session.get("game_timer_enabled"):
                    amount = _game_timer_amount(session, now)
                elif session.get("billing_type") == "membership":
                    amount = float(session.get("membership_extra_player_charge") or 0)
                else:
                    amount = 0.0
                    if session.get("start_time"):
                        try:
                            started = datetime.fromisoformat(str(session["start_time"]).replace("Z", "+00:00"))
                            if started.tzinfo is None:
                                started = started.replace(tzinfo=timezone.utc)
                            active_seconds = max(0, (now - started).total_seconds() - float(session.get("paused_seconds") or 0))
                            if session.get("is_paused") and session.get("pause_started_at"):
                                paused_at = datetime.fromisoformat(str(session["pause_started_at"]).replace("Z", "+00:00"))
                                if paused_at.tzinfo is None:
                                    paused_at = paused_at.replace(tzinfo=timezone.utc)
                                active_seconds -= max(0, (now - paused_at).total_seconds())
                            amount = max(0, active_seconds) / 3600 * float(session.get("rate_used") or 0)
                        except (TypeError, ValueError):
                            amount = 0.0
                session_item["session_amount"] = round(amount, 2)
            running.append(session_item)

    payload = {
        "club_name": club_name or "CueOps",
        "tv_name": tv.get("name") or "Live TV",
        "tv_number": tv.get("tv_number"),
        "updated_at": now.isoformat(),
        "tables": output_tables,
        "running_sessions": running if display.get("running_sessions") else [],
    }
    if display.get("game_pricing"):
        saved_pricing = await tenant_db.settings.find_one(
            {"key": "game_pricing"}, {"_id": 0, "value": 1}
        )
        configured = (saved_pricing or {}).get("value") or {}
        payload["game_pricing"] = {
            game: configured[game] for game in (tv.get("games") or [])
            if isinstance(configured.get(game), dict)
        }
    if display.get("snacks_menu"):
        snacks = await tenant_db.snacks.find(
            {"$or": [{"status": {"$exists": False}}, {"status": "active"}]},
            {"_id": 0, "name": 1, "category": 1, "price": 1},
        ).sort("name", 1).to_list(100)
        payload["snacks"] = snacks
    if display.get("membership_packages"):
        packages = await tenant_db.membership_packages.find(
            {"is_active": {"$ne": False}, "game_ids": {"$exists": True}},
            {"_id": 0, "name": 1, "price": 1, "description": 1,
             "validity_days": 1, "total_credit_mode": 1, "shared_total_hours": 1,
             "game_total_hours": 1, "game_ids": 1},
        ).sort("created_at", -1).to_list(100)
        payload["membership_packages"] = packages
    if display.get("happy_hours"):
        local_now_value = now.astimezone(get_club_timezone())
        weekday = local_now_value.weekday()
        current_time = local_now_value.strftime("%H:%M")
        offers = await tenant_db.happy_hours.find(
            {"is_active": True, "weekdays": weekday, "start_time": {"$lte": current_time},
             "end_time": {"$gt": current_time}},
            {"_id": 0, "name": 1, "game_ids": 1, "discount_type": 1,
             "discount_value": 1, "start_time": 1, "end_time": 1},
        ).to_list(100)
        game_rows = await tenant_db.games.find(
            {"id": {"$in": list({gid for offer in offers for gid in offer.get("game_ids", [])})}},
            {"_id": 0, "id": 1, "name": 1},
        ).to_list(500) if offers else []
        game_names = {row["id"]: row.get("name", "") for row in game_rows}
        payload["happy_hours"] = [{
            "name": offer.get("name", "Offer"),
            "games": [game_names.get(gid, "") for gid in offer.get("game_ids", []) if game_names.get(gid)],
            "discount_type": offer.get("discount_type"),
            "discount_value": offer.get("discount_value"),
            "start_time": offer.get("start_time"), "end_time": offer.get("end_time"),
        } for offer in offers]
    return payload


# ---- Sessions ----



async def _khata_add_food_order_credit(order: dict, customer_id: str, user: dict):
    """Add a completed Food Only sale to a customer's Khata; no cash payment is recorded."""
    await _assert_club_module_enabled(user, "credit_management")
    customer = await _khata_customer_or_404(customer_id)
    amount_paise = _money_to_paise(order.get("final_total", order.get("total", 0)))
    if amount_paise <= 0:
        raise HTTPException(status_code=400, detail="Food credit amount must be greater than zero")

    existing = await db.customer_credit_invoices.find_one(
        {"food_order_id": order["id"]}, {"_id": 0}
    )
    if existing:
        raise HTTPException(status_code=409, detail="This food order has already been added to customer credit")

    now = now_utc()
    invoice_id = str(uuid.uuid4())
    credit_reference = _khata_ref("CRD")
    invoice_no = order.get("invoice_no") or await _generate_invoice_no()

    async with await client.start_session() as mongo_session:
        async with mongo_session.start_transaction():
            current_customer = await _khata_customer_or_404(customer_id, mongo_session)
            if await db.customer_credit_invoices.find_one(
                {"food_order_id": order["id"]}, {"_id": 0}, session=mongo_session
            ):
                raise HTTPException(status_code=409, detail="This food order is already on customer credit")

            invoice = {
                "id": invoice_id,
                "invoice_no": invoice_no,
                "credit_reference": credit_reference,
                "customer_id": customer_id,
                "food_order_id": order["id"],
                # Food Only invoices are not tied to a table session.
                # Omit session_id entirely so the sparse unique session index
                # does not index an explicit null value.
                "source_type": "food_order",
                "amount_paise": amount_paise,
                "remaining_paise": amount_paise,
                "status": "open",
                "created_at": iso(now),
                "created_by": user.get("id"),
                "created_by_name": user.get("name", ""),
            }
            await db.customer_credit_invoices.insert_one(invoice, session=mongo_session)
            await db.customer_ledger.insert_one({
                "id": str(uuid.uuid4()),
                "transaction_id": credit_reference,
                "customer_id": customer_id,
                "type": "credit_add",
                "amount_paise": amount_paise,
                "invoice_id": invoice_id,
                "food_order_id": order["id"],
                "source_type": "food_order",
                "sequence": 1,
                "created_at": iso(now),
                "created_by": user.get("id"),
                "created_by_name": user.get("name", ""),
            }, session=mongo_session)

            advance_applied_paise = await _khata_apply_existing_advance_to_invoice(
                customer_id,
                invoice_id,
                user,
                mongo_session,
                source_type="food_order",
                created_at=now,
            )

            await db.food_orders.update_one(
                {"id": order["id"]},
                {"$set": {
                    "customer_id": customer_id,
                    "credit_customer_name": current_customer.get("name", ""),
                    "customer_name": current_customer.get("name", ""),
                    "credit_invoice_id": invoice_id,
                    "credit_reference": credit_reference,
                    "payment_method": "credit",
                    "billing_type": "credit",
                    "paid_at": None,
                    "invoice_no": invoice_no,
                }},
                session=mongo_session,
            )
            account = await _khata_refresh_account(customer_id, mongo_session)

    return {
        "invoice_id": invoice_id,
        "invoice_no": invoice_no,
        "credit_reference": credit_reference,
        "customer_name": customer.get("name", ""),
        "advance_applied": _paise_to_money(advance_applied_paise),
        "outstanding": _paise_to_money(account.get("outstanding_paise", 0)),
    }

@api.post("/food-orders")
async def create_food_order(
    body: FoodOrderCreate,
    user=Depends(require_permission("food_orders_create"))
):
    if not body.items:
        raise HTTPException(status_code=400, detail="At least one item is required")

    is_credit_sale = (body.payment_method or "").strip().lower() == "credit"
    if is_credit_sale:
        await _assert_club_module_enabled(user, "credit_management")
        if not body.customer_id:
            raise HTTPException(status_code=400, detail="Select a credit customer for this sale")
        await _khata_customer_or_404(body.customer_id)

    order_items = []
    total = 0.0

    for requested_item in body.items:
        if requested_item.quantity <= 0:
            raise HTTPException(
                status_code=400,
                detail="Quantity must be positive"
            )

        snack = await db.snacks.find_one(
            {"id": requested_item.snack_id},
            {"_id": 0}
        )

        if not snack:
            raise HTTPException(
                status_code=404,
                detail=f"Snack not found: {requested_item.snack_id}"
            )

        stock = int(snack.get("stock_quantity", 0))

        if stock <= 0:
            raise HTTPException(
                status_code=400,
                detail=f"{snack['name']} is out of stock"
            )

        if requested_item.quantity > stock:
            raise HTTPException(
                status_code=400,
                detail=f"Only {stock} item(s) of {snack['name']} available"
            )

        price = float(snack["price"])
        subtotal = price * requested_item.quantity

        fulfillment_type = snack.get("fulfillment_type", "instant")
        order_items.append({
            "line_id": str(uuid.uuid4()),
            "snack_id": snack["id"],
            "name": snack["name"],
            "price": price,
            "quantity": requested_item.quantity,
            "subtotal": subtotal,
            "fulfillment_type": fulfillment_type if fulfillment_type in ("instant", "preparation") else "instant",
            "preparation_station": snack.get("preparation_station") or "Kitchen",
            "approval_status": "accepted",
            "prep_status": "served" if fulfillment_type != "preparation" else "preparing",
        })

        total += subtotal

    # Deduct stock atomically to prevent negative inventory.
    # Combine duplicate snack IDs before deduction.
    required_stock = {}

    for item in order_items:
        snack_id = item["snack_id"]
        required_stock[snack_id] = (
            required_stock.get(snack_id, 0) + item["quantity"]
        )

    deducted_stock = []

    for snack_id, quantity in required_stock.items():
        result = await db.snacks.update_one(
            {
                "id": snack_id,
                "stock_quantity": {"$gte": quantity}
            },
            {
                "$inc": {"stock_quantity": -quantity}
            }
        )

        if result.modified_count == 0:
            # Restore stock already deducted in this order.
            for deducted_id, deducted_quantity in deducted_stock:
                await db.snacks.update_one(
                    {"id": deducted_id},
                    {"$inc": {"stock_quantity": deducted_quantity}}
                )

            raise HTTPException(
                status_code=409,
                detail="Insufficient stock. Please refresh and try again."
            )

        deducted_stock.append((snack_id, quantity))

    discount = max(0, min(float(body.discount or 0), total))
    final_total = round(total - discount, 2)
    order_status = body.status
    created_at = iso(now_utc())
    paid_at = created_at if order_status == "completed" else None

    order = {
        "id": str(uuid.uuid4()),
        "invoice_no": await _generate_invoice_no() if order_status == "completed" else None,
        "customer_name": (body.customer_name or "").strip(),
        "items": order_items,
        "total": round(total, 2),
        "discount": round(discount, 2),
        "final_total": final_total,
        "payment_method": body.payment_method,
        "status": order_status,
        "session_id": None,
        "created_at": created_at,
        "paid_at": paid_at,
        "created_by": user["id"],
        "created_by_name": user.get("name", ""),
    }

    if order_status == "completed":
        order["completed_by"] = user["id"]
        order["completed_by_name"] = user.get("name", "")

    await db.food_orders.insert_one(order.copy())

    if order_status == "completed" and is_credit_sale:
        try:
            credit_result = await _khata_add_food_order_credit(order, body.customer_id, user)
            order.update({
                "customer_id": body.customer_id,
                "credit_customer_name": credit_result["customer_name"],
                "credit_invoice_id": credit_result["invoice_id"],
                "credit_reference": credit_result["credit_reference"],
                "payment_method": "credit",
                "billing_type": "credit",
                "paid_at": None,
            })
        except Exception:
            await db.food_orders.delete_one({"id": order["id"]})
            for deducted_id, deducted_quantity in deducted_stock:
                await db.snacks.update_one(
                    {"id": deducted_id},
                    {"$inc": {"stock_quantity": deducted_quantity}}
                )
            raise

    await record_activity(user, "food_order.created", "food", f'Created food order {order["id"]} for {order.get("customer_name") or "Walk-in"}', {"record_type":"food_order", "record_id":order["id"], "new":{k:v for k,v in order.items() if k not in {"credit_reference"}}})
    return order

def _session_snacks_billable_amount(snacks):
    """Only accepted items contribute to the bill; rejected/pending items never do."""
    total = 0.0
    for item in snacks or []:
        if item.get("approval_status") in ("pending_approval", "rejected"):
            continue
        subtotal = item.get("subtotal")
        if subtotal is None:
            subtotal = float(item.get("price", 0) or 0) * int(item.get("quantity", 0) or 0)
        total += float(subtotal or 0)
    return round(total, 2)


async def _session_with_details(s):
    table = await db.tables.find_one({"id": s["table_id"]}, {"_id": 0})
    s["table"] = table
    s["snacks_total"] = _session_snacks_billable_amount(s.get("snacks", []))
    return s


async def _activity_table_label(session: dict) -> str:
    """Return a human-readable table label for audit descriptions, never a session UUID."""
    session = session or {}
    table = session.get("table") if isinstance(session.get("table"), dict) else None
    if not table and session.get("table_id"):
        table = await db.tables.find_one(
            {"id": session["table_id"]},
            {"_id": 0, "table_number": 1, "table_name": 1, "name": 1},
        )
    table = table or {}
    number = table.get("table_number") or session.get("table_number")
    name = table.get("table_name") or table.get("name")
    if number and name and str(number).casefold() not in str(name).casefold():
        return f"Table {number} — {name}"
    if number:
        return f"Table {number}"
    if name:
        return str(name)
    return "Unknown table"

@api.get("/food-orders/pending")
async def list_pending_food_orders(
    user=Depends(require_permission("view_food_orders"))
):
    orders = await db.food_orders.find(
        {"status": "pending"},
        {"_id": 0}
    ).sort("created_at", -1).to_list(200)

    return orders

@api.get("/sessions/food-approvals/pending")
async def list_pending_session_food_approvals(user=Depends(require_any_permission("view_kitchen", "view_food_orders"))):
    sessions = await db.sessions.find(
        {"status": "active", "snacks": {"$elemMatch": {"approval_status": "pending_approval"}}},
        {"_id": 0, "id": 1, "table_id": 1, "table_number": 1, "customer_name": 1, "snacks": 1, "started_at": 1, "created_at": 1}
    ).sort("started_at", 1).to_list(300)
    table_ids = list({s.get("table_id") for s in sessions if s.get("table_id")})
    tables = await db.tables.find({"id": {"$in": table_ids}}, {"_id": 0, "id": 1, "table_number": 1, "table_name": 1}).to_list(len(table_ids)) if table_ids else []
    table_map = {t["id"]: t for t in tables}
    pending = []
    for session in sessions:
        table = table_map.get(session.get("table_id"), {})
        for item in session.get("snacks", []):
            if item.get("approval_status") != "pending_approval":
                continue
            pending.append({
                "session_id": session["id"], "line_id": item.get("line_id"),
                "table_number": table.get("table_number", session.get("table_number", "—")),
                "table_name": table.get("table_name", "Table"),
                "customer_name": session.get("customer_name") or "Walk-in",
                "name": item.get("name", "Food item"), "quantity": int(item.get("quantity", 1)),
                "subtotal": float(item.get("subtotal", 0) or 0),
                "preparation_station": item.get("preparation_station") or "Kitchen",
                "created_at": item.get("added_at") or session.get("started_at") or session.get("created_at"),
                "requested_by_name": item.get("requested_by_name") or "",
            })
    pending.sort(key=lambda item: item.get("created_at") or "")
    return pending


@api.patch("/sessions/{session_id}/snacks/{line_id}/approval")
async def decide_session_food_approval(session_id: str, line_id: str, body: dict, user=Depends(require_any_permission("kitchen_approve_orders", "food_orders_complete"))):
    decision = str(body.get("decision", "")).strip().lower()
    if decision not in ("accept", "reject"):
        raise HTTPException(status_code=400, detail="Decision must be accept or reject")
    session = await db.sessions.find_one({"id": session_id, "status": "active"}, {"_id": 0})
    if not session:
        raise HTTPException(status_code=404, detail="Active table session not found")
    item = next((x for x in session.get("snacks", []) if x.get("line_id") == line_id), None)
    if not item:
        raise HTTPException(status_code=404, detail="Food order item not found")
    if item.get("approval_status") != "pending_approval":
        raise HTTPException(status_code=409, detail="This food request has already been decided")
    new_approval = "accepted" if decision == "accept" else "rejected"
    updated_items = [dict(x) for x in session.get("snacks", [])]
    target = next(x for x in updated_items if x.get("line_id") == line_id)
    target.update({
        "approval_status": new_approval,
        # Instant items are ready immediately once approved; preparation items
        # enter the kitchen queue only after staff acceptance.
        "prep_status": ("preparing" if target.get("fulfillment_type") == "preparation" else "served") if decision == "accept" else "rejected",
        "approval_decided_at": iso(now_utc()),
        "approval_decided_by": user["id"],
        "approval_decided_by_name": user.get("name", ""),
    })
    billable_amount = _session_snacks_billable_amount(updated_items)
    result = await db.sessions.update_one(
        {"id": session_id, "status": "active", "snacks": {"$elemMatch": {"line_id": line_id, "approval_status": "pending_approval"}}},
        {"$set": {"snacks": updated_items, "snacks_amount": billable_amount}}
    )
    if result.modified_count == 0:
        raise HTTPException(status_code=409, detail="This food request was already handled. Refresh and try again.")
    if decision == "reject":
        await db.snacks.update_one({"id": item.get("snack_id")}, {"$inc": {"stock_quantity": int(item.get("quantity", 0) or 0)}})
    table_label = await _activity_table_label(s)
    await record_activity(user, "session.food_approval_decided", "food", f'{"Accepted" if decision == "accept" else "Rejected"} {item.get("name", "food item")} for {table_label}', {"record_type":"session", "record_id":session_id, "table_id": s.get("table_id"), "table_name": table_label, "line_id":line_id, "old":{"approval_status":"pending_approval"}, "new":{"approval_status":new_approval, "prep_status":target["prep_status"]}})
    return {"ok": True, "session_id": session_id, "line_id": line_id, "approval_status": new_approval, "prep_status": target["prep_status"], "snacks_amount": billable_amount}


@api.get("/food-orders/kitchen")
async def list_kitchen_orders(user=Depends(require_permission("view_kitchen"))):
    # Only completed Food Only sales belong directly in the kitchen queue.
    # Saved-for-later orders remain pending until attached to an active table;
    # attached table orders are served from the session snacks below to avoid duplicates.
    orders = await db.food_orders.find(
        {"items": {"$elemMatch": {"fulfillment_type": "preparation", "prep_status": {"$nin": ["served", "rejected"]}}}, "status": "completed"},
        {"_id": 0}
    ).sort("created_at", 1).to_list(300)
    result = [{**order, "source_type": "food_order", "items": [
        {**item, "prep_status": "preparing" if item.get("prep_status", "new") == "new" else item.get("prep_status")}
        for item in order.get("items", [])
        if item.get("fulfillment_type") == "preparation"
        and item.get("approval_status", "accepted") != "pending_approval"
        and item.get("prep_status", "new") not in ("served", "rejected")
    ]} for order in orders]

    # Items added directly to an active table session must also enter KDS.
    sessions = await db.sessions.find(
        {"status": "active", "snacks": {"$elemMatch": {"fulfillment_type": "preparation", "approval_status": {"$ne": "pending_approval"}, "prep_status": {"$nin": ["served", "rejected"]}}}},
        {"_id": 0, "id": 1, "table_id": 1, "customer_name": 1, "snacks": 1, "started_at": 1, "created_at": 1}
    ).to_list(300)
    for session in sessions:
        prep_items = [item for item in session.get("snacks", []) if item.get("fulfillment_type") == "preparation" and item.get("approval_status", "accepted") != "pending_approval" and item.get("prep_status", "new") not in ("served", "rejected")]
        if prep_items:
            result.append({
                "id": session["id"], "source_type": "session_snack",
                "customer_name": session.get("customer_name", "Table order"),
                "table_id": session.get("table_id"),
                "created_at": session.get("started_at") or session.get("created_at"),
                "items": prep_items,
            })
    return result

@api.patch("/food-orders/{order_id}/items/{line_id}/kitchen-status")
async def update_kitchen_item_status(order_id: str, line_id: str, body: dict, user=Depends(require_permission("kitchen_update_status"))):
    next_status = str(body.get("status", "")).strip().lower()
    source_type = str(body.get("source_type", "food_order")).strip().lower()
    allowed = {"new": {"preparing"}, "preparing": {"ready"}, "ready": {"served"}}
    if source_type == "session_snack":
        session = await db.sessions.find_one({"id": order_id}, {"_id": 0})
        if not session:
            raise HTTPException(status_code=404, detail="Table session not found")
        item = next((x for x in session.get("snacks", []) if x.get("line_id") == line_id), None)
        if not item or item.get("fulfillment_type") != "preparation":
            raise HTTPException(status_code=404, detail="Kitchen item not found")
        current = item.get("prep_status", "new")
        if next_status not in allowed.get(current, set()):
            raise HTTPException(status_code=400, detail=f"Cannot move item from {current} to {next_status}")
        result = await db.sessions.update_one(
            {"id": order_id, "snacks": {"$elemMatch": {"line_id": line_id, "prep_status": current}}},
            {"$set": {"snacks.$.prep_status": next_status, "snacks.$.prep_updated_at": iso(now_utc()), "snacks.$.prep_updated_by": user["id"]}}
        )
    else:
        order = await db.food_orders.find_one({"id": order_id}, {"_id": 0})
        if not order:
            raise HTTPException(status_code=404, detail="Food order not found")
        item = next((x for x in order.get("items", []) if x.get("line_id") == line_id), None)
        if not item or item.get("fulfillment_type") != "preparation":
            raise HTTPException(status_code=404, detail="Kitchen item not found")
        current = item.get("prep_status", "new")
        if next_status not in allowed.get(current, set()):
            raise HTTPException(status_code=400, detail=f"Cannot move item from {current} to {next_status}")
        result = await db.food_orders.update_one(
            {"id": order_id, "items": {"$elemMatch": {"line_id": line_id, "prep_status": current}}},
            {"$set": {"items.$.prep_status": next_status, "items.$.prep_updated_at": iso(now_utc()), "items.$.prep_updated_by": user["id"]}}
        )
    if result.modified_count == 0:
        raise HTTPException(status_code=409, detail="Kitchen item changed. Refresh and try again.")
    await record_activity(user, "food_order.kitchen_status_changed", "food", f'Changed kitchen item status from {current} to {next_status}', {"record_type":source_type, "record_id":order_id, "line_id":line_id, "old":{"prep_status":current}, "new":{"prep_status":next_status}})
    return {"ok": True, "line_id": line_id, "status": next_status}

@api.get("/food-orders/{order_id}")
async def get_food_order(
    order_id: str,
    user=Depends(require_permission("view_food_orders"))
):
    order = await db.food_orders.find_one(
        {"id": order_id},
        {"_id": 0}
    )

    if not order:
        raise HTTPException(
            status_code=404,
            detail="Food order not found"
        )

    return order

@api.post("/food-orders/{order_id}/complete")
async def complete_food_order(
    order_id: str,
    body: dict,
    user=Depends(require_permission("food_orders_complete"))
):
    order = await db.food_orders.find_one(
        {"id": order_id},
        {"_id": 0}
    )

    if not order:
        raise HTTPException(
            status_code=404,
            detail="Food order not found"
        )

    if order.get("status") != "pending":
        raise HTTPException(
            status_code=400,
            detail=f"Food order is already {order.get('status')}"
        )

    subtotal = float(order.get("total", 0))
    discount = max(
        0,
        min(float(body.get("discount", 0) or 0), subtotal)
    )

    final_total = round(subtotal - discount, 2)

    payment_method = (
        body.get("payment_method")
        or "Cash"
    )
    is_credit_sale = str(payment_method).strip().lower() == "credit"
    credit_result = None
    if is_credit_sale:
        await _assert_club_module_enabled(user, "credit_management")
        customer_id = body.get("customer_id")
        if not customer_id:
            raise HTTPException(status_code=400, detail="Select a credit customer for this sale")
        credit_result = await _khata_add_food_order_credit(
            {**order, "final_total": final_total},
            customer_id,
            user,
        )

    result = await db.food_orders.update_one(
    {
        "id": order_id,
        "status": "pending"
    },
    {
        "$set": {
            "status": "completed",
            "discount": round(discount, 2),
            "final_total": final_total,
            "payment_method": "credit" if is_credit_sale else payment_method,
            "customer_id": body.get("customer_id") if is_credit_sale else None,
            "credit_customer_name": credit_result.get("customer_name") if credit_result else None,
            "credit_invoice_id": credit_result.get("invoice_id") if credit_result else None,
            "credit_reference": credit_result.get("credit_reference") if credit_result else None,
            "billing_type": "credit" if is_credit_sale else None,
            "paid_at": None if is_credit_sale else iso(now_utc()),
            "invoice_no": credit_result.get("invoice_no") if credit_result else await _generate_invoice_no(),
            "completed_by": user["id"],
            "completed_by_name": user.get("name", ""),
        }
    }
)

    if result.modified_count == 0:
        raise HTTPException(
            status_code=409,
            detail="Order was already completed or changed"
        )

    updated_order = await db.food_orders.find_one(
        {"id": order_id},
        {"_id": 0}
    )
    await record_activity(user, "food_order.completed", "billing", f'Completed food order {order.get("invoice_no") or order_id} — {final_total:.2f}', {"record_type":"food_order", "record_id":order_id, "old":{"status":"pending"}, "new":{"status":"completed", "discount":round(discount,2), "final_total":final_total, "payment_method":"credit" if is_credit_sale else payment_method, "invoice_no":updated_order.get("invoice_no")}})
    return updated_order

@api.delete("/food-orders/{order_id}")
async def cancel_food_order(
    order_id: str,
    user=Depends(require_permission("food_orders_cancel"))
):
    order = await db.food_orders.find_one(
        {"id": order_id},
        {"_id": 0}
    )

    if not order:
        raise HTTPException(
            status_code=404,
            detail="Food order not found"
        )

    if order.get("status") != "pending":
        raise HTTPException(
            status_code=400,
            detail="Only pending food orders can be cancelled"
        )

    # Atomically claim the pending order before restoring stock.
    result = await db.food_orders.update_one(
        {
            "id": order_id,
            "status": "pending"
        },
        {
            "$set": {
                "status": "cancelled",
                "cancelled_at": iso(now_utc()),
                "cancelled_by": user["id"],
                "cancelled_by_name": user.get("name", ""),
            }
        }
    )

    if result.modified_count == 0:
        raise HTTPException(
            status_code=409,
            detail="Order was already cancelled or processed."
        )

    await record_activity(user, "food_order.cancelled", "food", f'Cancelled food order {order.get("invoice_no") or order_id}', {"record_type":"food_order", "record_id":order_id, "old":order, "new":{"status":"cancelled"}})

    # Restore inventory only after successfully claiming cancellation.
    for item in order.get("items", []):
        quantity = int(item.get("quantity", 0))

        if quantity > 0:
            await db.snacks.update_one(
                {"id": item["snack_id"]},
                {"$inc": {"stock_quantity": quantity}}
            )

    return {
        "ok": True,
        "message": "Food order cancelled",
        "order_id": order_id
    }

@api.post("/food-orders/{order_id}/attach")
async def attach_food_order(
    order_id: str,
    session_id: str = Query(...),
    user=Depends(require_permission("food_orders_attach"))
):
    order = await db.food_orders.find_one(
        {"id": order_id},
        {"_id": 0}
    )

    if not order:
        raise HTTPException(
            status_code=404,
            detail="Food order not found"
        )

    if order.get("status") != "pending":
        raise HTTPException(
            status_code=400,
            detail="Only pending food orders can be attached"
        )

    session = await db.sessions.find_one(
        {"id": session_id},
        {"_id": 0}
    )

    if not session:
        raise HTTPException(
            status_code=404,
            detail="Session not found"
        )

    if session.get("status") != "active":
        raise HTTPException(
            status_code=400,
            detail="Session is not active"
        )

    existing_snacks = session.get("snacks", [])
    order_items = order.get("items", [])

    for item in order_items:
        existing_snacks.append({
            "line_id": item.get("line_id") or str(uuid.uuid4()),
            "snack_id": item["snack_id"], "name": item["name"],
            "price": item["price"], "quantity": item["quantity"], "subtotal": item["subtotal"],
            "added_at": order.get("created_at", iso(now_utc())),
            "source": "pre_table_order", "food_order_id": order_id,
            "fulfillment_type": item.get("fulfillment_type", "instant"),
            "preparation_station": item.get("preparation_station") or "Kitchen",
            "approval_status": "pending_approval" if item.get("fulfillment_type") == "preparation" else "accepted",
            "prep_status": "preparing" if item.get("fulfillment_type") == "preparation" else "served",
        })

    snacks_amount = _session_snacks_billable_amount(existing_snacks)

    await db.sessions.update_one(
        {"id": session_id},
        {
            "$set": {
                "snacks": existing_snacks,
                "snacks_amount": round(snacks_amount, 2),
            }
        }
    )

    await db.food_orders.update_one(
        {"id": order_id},
        {
            "$set": {
                "status": "attached",
                "session_id": session_id,
                "attached_at": iso(now_utc()),
                "attached_by": user["id"],
                "attached_by_name": user.get("name", ""),
            }
        }
    )

    updated_session = await db.sessions.find_one(
        {"id": session_id},
        {"_id": 0}
    )

    await _session_with_details(updated_session)
    table_label = await _activity_table_label(updated_session)
    await record_activity(user, "food_order.attached_to_session", "food", f'Attached food order {order.get("invoice_no") or order_id} to {table_label}', {"record_type":"food_order", "record_id":order_id, "session_id":session_id, "table_id": updated_session.get("table_id"), "table_name": table_label, "items":order_items})

    return {
        "ok": True,
        "message": "Food order attached successfully",
        "order_id": order_id,
        "session": updated_session,
    }

@api.post("/food-orders/{order_id}/start-table")
async def start_table_from_food_order(
    order_id: str,
    body: FoodOrderAttach,
    user=Depends(require_permission("food_orders_start_table"))
):
    # 1. Find the food order
    order = await db.food_orders.find_one(
        {"id": order_id},
        {"_id": 0}
    )

    if not order:
        raise HTTPException(
            status_code=404,
            detail="Food order not found"
        )

    # 2. Only pending orders can start a table
    if order.get("status") != "pending":
        raise HTTPException(
            status_code=400,
            detail=f"Food order is already {order.get('status')}"
        )

    # 3. Verify table exists and is available
    table = await db.tables.find_one(
        {"id": body.table_id},
        {"_id": 0}
    )

    if not table:
        raise HTTPException(
            status_code=404,
            detail="Table not found"
        )

    if table["status"] != "available":
        raise HTTPException(
            status_code=400,
            detail=f"Table is {table['status']}"
        )

    # 4. Start a normal session
    session = await start_session(
        SessionStart(
            table_id=body.table_id,
            game_type=body.game_type,
            billing_mode=body.billing_mode,
            customer_name=body.customer_name or order.get("customer_name", ""),
            customer_phone=body.customer_phone or order.get("customer_phone", ""),
            player_names=body.player_names,
            notes="",
            billing_type=body.billing_type,
            membership_id=body.membership_id,
            player_count=body.player_count,
            rd_selected=body.rd_selected,
            duration_minutes=body.duration_minutes,
            happy_hours_decision=body.happy_hours_decision,
        ),
        user
    )

    # 5. Convert food-order items into session snacks
    snacks = []

    for item in order.get("items", []):
        snacks.append({
            "line_id": item.get("line_id") or str(uuid.uuid4()),
            "snack_id": item["snack_id"], "name": item["name"],
            "price": float(item["price"]), "quantity": int(item["quantity"]),
            "subtotal": float(item["subtotal"]),
            "fulfillment_type": item.get("fulfillment_type", "instant"),
            "preparation_station": item.get("preparation_station") or "Kitchen",
            "approval_status": "pending_approval" if item.get("fulfillment_type") == "preparation" else "accepted",
            "prep_status": "preparing" if item.get("fulfillment_type") == "preparation" else "served",
        })

    snacks_amount = _session_snacks_billable_amount(snacks)

    # 6. Attach snacks to the newly-created session
    await db.sessions.update_one(
        {"id": session["id"]},
        {
            "$set": {
                "snacks": snacks,
                "snacks_amount": snacks_amount
            }
        }
    )

    # 7. Mark food order as attached
    await db.food_orders.update_one(
        {"id": order_id},
        {
            "$set": {
                "status": "attached",
                "session_id": session["id"],
                "attached_at": iso(now_utc()),
                "attached_by": user["id"],
                "attached_by_name": user.get("name", ""),
                "table_id": table["id"],
                "table_number": table["table_number"]
            }
        }
    )

    # 8. Return updated session
    updated_session = await db.sessions.find_one(
        {"id": session["id"]},
        {"_id": 0}
    )

    await _session_with_details(updated_session)
    # Pass the one-time PIN back only in this authenticated staff response.
    if has_permission(user, "view_qr_pin"):
        updated_session["qr_access_pin"] = session.get("qr_access_pin")

    await _record_endpoint_activity(user, "food_order.table_started", "sessions", "Started table session from food order", locals())
    return updated_session

@api.get("/sessions")
async def list_sessions(
    status: Optional[str] = None,
    user=Depends(require_permission("view_sessions"))
):
    q = {}

    if status:
        q["status"] = status

    rows = await db.sessions.find(
        q,
        {"_id": 0}
    ).sort(
        "start_time",
        -1
    ).to_list(2000)

    if not rows:
        return []

    table_ids = list({
        r["table_id"]
        for r in rows
        if r.get("table_id")
    })

    tables = await db.tables.find(
        {"id": {"$in": table_ids}},
        {"_id": 0}
    ).to_list(len(table_ids))

    table_map = {
        t["id"]: t
        for t in tables
    }

    for r in rows:
        if r.get("billing_type") == "membership":
            r = await _settle_membership_usage(r, now_utc())
        if r.get("billing_type") == "membership":
            membership = await db.memberships.find_one({"id": r.get("membership_id")}, {"_id": 0})
            if membership:
                r["membership_state"] = await _membership_status(membership, game_id=r.get("membership_game_id") or r.get("game_id"))
        r["table"] = table_map.get(r.get("table_id"))
        r["snacks_total"] = _session_snacks_billable_amount(r.get("snacks", []))

    return rows
def _membership_local_now():
    return now_utc().astimezone(get_club_timezone())


def _membership_expiry(activated_at, validity_days=30):
    """Return expiry using the package validity; legacy memberships default to 30 days."""
    return activated_at + timedelta(days=max(1, int(validity_days or 30)))

def _membership_day_key(dt):
    return dt.astimezone(get_club_timezone()).date().isoformat()


def _membership_total_hours(membership):
    if membership.get("total_hours"):
        return int(membership["total_hours"])
    legacy = {"bronze": 10, "silver": 20, "gold": 30, "platinum": 40}
    return legacy.get(str(membership.get("plan", "")).lower(), 0)


def _membership_plan(plan):
    plans = {
        "bronze": {"monthly_fee": 1099, "total_hours": 10, "daily_minutes": 120},
        "silver": {"monthly_fee": 2199, "total_hours": 20, "daily_minutes": 120},
        "gold": {"monthly_fee": 3199, "total_hours": 30, "daily_minutes": 120},
        "platinum": {"monthly_fee": 4199, "total_hours": 40, "daily_minutes": 120},
    }
    return plans[plan]


async def _settle_membership_usage(session, until=None):
    """Accrue membership play time against the selected game's allowance."""
    if session.get("billing_type") != "membership" or session.get("status") != "active":
        return session
    membership_id = session.get("membership_id")
    cursor_raw = session.get("membership_usage_cursor") or session.get("start_time")
    if not membership_id or not cursor_raw:
        return session
    membership = await db.memberships.find_one({"id": membership_id})
    if not membership:
        raise HTTPException(status_code=409, detail="Membership record not found")
    game_id = session.get("membership_game_id") or session.get("game_id")
    if game_id and game_id not in (membership.get("game_ids") or []):
        raise HTTPException(status_code=409, detail="Membership is not eligible for this game")
    cursor = datetime.fromisoformat(cursor_raw)
    end = until or now_utc()
    requested_end = end
    expiry = datetime.fromisoformat(membership["expires_at"])
    if session.get("is_paused"):
        if now_utc() >= expiry and not session.get("membership_exhausted"):
            await db.sessions.update_one({"id": session["id"]}, {"$set": {"membership_exhausted": True, "pause_reason": "MEMBERSHIP_EXPIRED"}})
            session.update({"membership_exhausted": True, "pause_reason": "MEMBERSHIP_EXPIRED"})
        return session
    if cursor >= expiry:
        updates = {"is_paused": True, "pause_started_at": iso(expiry), "pause_reason": "MEMBERSHIP_EXPIRED", "membership_exhausted": True, "membership_usage_cursor": iso(expiry)}
        await db.sessions.update_one({"id": session["id"]}, {"$set": updates}); session.update(updates); return session
    end = min(end, expiry)
    if end <= cursor:
        return session

    usage = dict(membership.get("daily_usage") or {})
    game_usage = dict(membership.get("game_daily_usage") or {})
    game_days = dict(game_usage.get(game_id, {})) if game_id else {}
    total_mode = membership.get("total_credit_mode", "shared")
    daily_mode = membership.get("daily_limit_mode", "shared")
    if total_mode == "per_game":
        total_cap = int((membership.get("game_total_hours") or {}).get(game_id, 0)) * 3600
        total_used = sum(float(v or 0) for v in game_days.values())
    else:
        total_cap = int(membership.get("shared_total_hours") or membership.get("total_hours") or _membership_total_hours(membership)) * 3600
        total_used = sum(float(v or 0) for v in usage.values())
    if daily_mode == "per_game":
        daily_cap = int((membership.get("game_daily_minutes") or {}).get(game_id, 0)) * 60
        daily_bucket = game_days
    else:
        daily_cap = int(membership.get("shared_daily_minutes") or membership.get("daily_minutes") or 120) * 60
        daily_bucket = usage
    # Developer timing also accelerates membership-credit consumption during testing.
    # The cursor remains a real timestamp; only the credited play duration is scaled.
    test_multiplier = max(1.0, min(120.0, float(session.get("test_time_multiplier", 1) or 1)))
    remaining_seconds = (end - cursor).total_seconds() * test_multiplier; point = cursor
    exhausted_at = expiry if requested_end > expiry else None
    total_available = max(0.0, total_cap - total_used)
    if total_available <= 0: exhausted_at = cursor
    while remaining_seconds > 0 and total_available > 0 and not exhausted_at:
        local_point = point.astimezone(get_club_timezone())
        midnight = (local_point.replace(hour=0, minute=0, second=0, microsecond=0) + timedelta(days=1)).astimezone(timezone.utc)
        segment_end = min(end, midnight)
        segment_seconds = max(0, (segment_end - point).total_seconds()) * test_multiplier
        key = _membership_day_key(point)
        already = float(daily_bucket.get(key, 0) or 0)
        credited = min(segment_seconds, max(0.0, daily_cap - already), total_available)
        daily_bucket[key] = already + credited
        usage[key] = float(usage.get(key, 0) or 0) + credited
        if total_mode == "per_game" and daily_mode != "per_game":
            game_days[key] = float(game_days.get(key, 0) or 0) + credited
        total_available -= credited
        if credited < segment_seconds or total_available <= 0:
            exhausted_at = point + timedelta(seconds=credited / test_multiplier); break
        point = segment_end; remaining_seconds -= segment_seconds
    if game_id and (total_mode == "per_game" or daily_mode == "per_game"):
        game_usage[game_id] = game_days
    updates = {"daily_usage": usage}
    if game_usage: updates["game_daily_usage"] = game_usage
    await db.memberships.update_one({"id": membership_id}, {"$set": updates})
    cursor_to_store = exhausted_at or end
    session_update = {"membership_usage_cursor": iso(cursor_to_store)}
    if exhausted_at:
        reason = "MEMBERSHIP_EXPIRED" if exhausted_at == expiry else "MEMBERSHIP_EXHAUSTED"
        session_update.update({"is_paused": True, "pause_started_at": iso(exhausted_at), "pause_reason": reason, "membership_exhausted": True})
    await db.sessions.update_one({"id": session["id"]}, {"$set": session_update}); session.update(session_update)
    return session


async def _membership_status(membership, at=None, game_id=None):
    at = at or now_utc(); local = at.astimezone(get_club_timezone()); key = local.date().isoformat()
    usage = membership.get("daily_usage") or {}
    game_usage = membership.get("game_daily_usage") or {}
    game_days = game_usage.get(game_id, {}) if game_id else {}
    total_mode = membership.get("total_credit_mode", "shared")
    daily_mode = membership.get("daily_limit_mode", "shared")
    if total_mode == "per_game":
        if game_id:
            total_hours = int((membership.get("game_total_hours") or {}).get(game_id, 0))
            total_used = sum(float(v or 0) for v in game_days.values())
        else:
            total_hours = sum(int(v or 0) for v in (membership.get("game_total_hours") or {}).values())
            total_used = sum(float(v or 0) for days in game_usage.values() for v in days.values())
    else:
        total_hours = int(membership.get("shared_total_hours") or membership.get("total_hours") or _membership_total_hours(membership))
        total_used = sum(float(v or 0) for v in usage.values())
    if daily_mode == "per_game":
        if game_id:
            daily_minutes = int((membership.get("game_daily_minutes") or {}).get(game_id, 0))
            used = float(game_days.get(key, 0) or 0)
        else:
            daily_minutes = sum(int(v or 0) for v in (membership.get("game_daily_minutes") or {}).values())
            used = sum(float(days.get(key, 0) or 0) for days in game_usage.values())
    else:
        daily_minutes = int(membership.get("shared_daily_minutes") or membership.get("daily_minutes") or 120)
        used = float(usage.get(key, 0) or 0)
    total_remaining = max(0, int(total_hours * 3600 - total_used))
    expiry = datetime.fromisoformat(membership["expires_at"])
    expired = at >= expiry or membership.get("status") != "active"
    return {
        "membership_id": membership["id"], "member_name": membership.get("member_name", ""),
        "phone": membership.get("phone", ""), "plan": membership.get("plan", "").title(),
        "package_name": membership.get("package_name") or membership.get("plan", "").title(),
        "monthly_fee": membership.get("monthly_fee", 0), "total_hours": total_hours,
        "total_credit_mode": total_mode, "daily_limit_mode": daily_mode,
        "total_used_seconds": int(total_used), "remaining_total_seconds": total_remaining,
        "daily_minutes": max(0, daily_minutes), "expires_at": membership["expires_at"],
        "is_expired": expired, "used_seconds_today": int(used),
        "remaining_seconds_today": max(0, int(daily_minutes * 60 - used)),
        "game_id": game_id,"game_total_hours": ((membership.get("game_total_hours") or {}).get(game_id) if game_id
    else dict(membership.get("game_total_hours") or {})),
"game_daily_minutes": (
    (membership.get("game_daily_minutes") or {}).get(game_id)
    if game_id
    else dict(membership.get("game_daily_minutes") or {})
),
        "game_daily_minutes": (
    (membership.get("game_daily_minutes") or {}).get(game_id)
    if game_id
    else dict(membership.get("game_daily_minutes") or {})
),
        "as_of": iso(at),
    }


@api.get("/memberships")
async def list_memberships(game_id: Optional[str] = None, user=Depends(require_permission("view_memberships"))):
    await _assert_club_module_enabled(user, "memberships")
    rows = await db.memberships.find({"status": "active"}, {"_id": 0}).sort("created_at", -1).to_list(1000)
    result = []
    for membership in rows:
        if game_id and game_id not in (membership.get("game_ids") or []):
            continue
        result.append({**membership, **(await _membership_status(membership, game_id=game_id))})
    return result


@api.post("/memberships")
async def create_membership(body: MembershipCreate, user=Depends(require_permission("memberships_create_member"))):
    name = body.member_name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="Member name is required")
    now = _membership_local_now()
    plan = _membership_plan(body.plan)
    membership = {
        "id": str(uuid.uuid4()), "member_name": name, "phone": (body.phone or "").strip(),
        "plan": body.plan, **plan, "activated_at": iso(now),
        "expires_at": iso(_membership_expiry(now)), "status": "active",
        "daily_usage": {}, "created_at": iso(now_utc()), "created_by": user["id"],
    }
    await db.memberships.insert_one(membership.copy())
    membership.pop("_id", None)
    await _record_endpoint_activity(user, "membership.created", "memberships", "Created membership", locals())
    return {**membership, **(await _membership_status(membership))}


# ---- Membership administration ----

async def _ensure_membership_packages():
    """Mark package setup initialized without creating game-specific legacy plans."""
    marker = await db.settings.find_one({"key": "membership_packages_seeded_v3"})
    if marker:
        return

    await db.settings.update_one(
        {"key": "membership_packages_seeded_v3"},
        {"$set": {
            "key": "membership_packages_seeded_v3",
            "completed_at": iso(now_utc()),
        }},
        upsert=True,
    )


@api.get("/membership-admin/overview")
async def membership_admin_overview(user=Depends(require_permission("view_memberships"))):
    members = await db.memberships.find({}, {"_id": 0}).to_list(5000)
    now = now_utc()
    active = [m for m in members if m.get("status") == "active" and datetime.fromisoformat(m["expires_at"]) >= now]
    expired = [m for m in members if m.get("status") != "active" or datetime.fromisoformat(m["expires_at"]) < now]
    month_prefix = _membership_local_now().strftime("%Y-%m")
    collected = sum(float(m.get("monthly_fee", 0)) for m in members if str(m.get("activated_at", "")).startswith(month_prefix))
    recent = sorted(members, key=lambda m: m.get("created_at", ""), reverse=True)[:6]
    expiring = sorted([m for m in active if (datetime.fromisoformat(m["expires_at"]) - now).days <= 7], key=lambda m: m.get("expires_at", ""))[:6]
    return {"total_members": len(members), "active_members": len(active), "expired_members": len(expired),
            "monthly_collection": round(collected, 2), "recent_members": recent, "expiring_soon": expiring}

@api.get("/membership-admin/eligible-games")
async def membership_eligible_games(
    user=Depends(require_permission("view_memberships"))
):
    return await db.games.find(
        {"status": "active", "membership_enabled": True},
        {"_id": 0, "id": 1, "name": 1}
    ).sort("created_at", 1).to_list(1000)


async def _normalize_membership_package(body: MembershipPackageIn):
    game_ids = list(dict.fromkeys(body.game_ids))
    eligible_games = await db.games.find(
        {
            "id": {"$in": game_ids},
            "status": "active",
            "membership_enabled": True,
        },
        {"_id": 0, "id": 1, "name": 1}
    ).to_list(len(game_ids))
    game_names = {game["id"]: game["name"] for game in eligible_games}

    if len(game_names) != len(game_ids):
        raise HTTPException(
            status_code=400,
            detail="One or more selected games are inactive or do not have Membership enabled"
        )

    values = body.dict()
    values["game_ids"] = game_ids
    values["game_names"] = game_names

    if body.total_credit_mode == "shared":
        if not body.shared_total_hours or body.shared_total_hours <= 0:
            raise HTTPException(status_code=400, detail="Enter valid shared total hours")
        values["game_total_hours"] = {}
    else:
        if any(
            isinstance(body.game_total_hours.get(game_id), bool)
            or not isinstance(body.game_total_hours.get(game_id), int)
            or body.game_total_hours[game_id] <= 0
            for game_id in game_ids
        ):
            raise HTTPException(status_code=400, detail="Enter positive total hours for every selected game")
        values["shared_total_hours"] = None
        values["game_total_hours"] = {
            game_id: body.game_total_hours[game_id] for game_id in game_ids
        }

    if body.daily_limit_mode == "shared":
        if not body.shared_daily_minutes or body.shared_daily_minutes <= 0:
            raise HTTPException(status_code=400, detail="Enter a valid shared daily limit")
        values["game_daily_minutes"] = {}
    else:
        if any(
            isinstance(body.game_daily_minutes.get(game_id), bool)
            or not isinstance(body.game_daily_minutes.get(game_id), int)
            or body.game_daily_minutes[game_id] <= 0
            for game_id in game_ids
        ):
            raise HTTPException(status_code=400, detail="Enter a positive daily limit for every selected game")
        values["shared_daily_minutes"] = None
        values["game_daily_minutes"] = {
            game_id: body.game_daily_minutes[game_id] for game_id in game_ids
        }

    values["name"] = body.name.strip()
    if not values["name"]:
        raise HTTPException(status_code=400, detail="Package name is required")
    return values


@api.get("/membership-admin/packages")
async def membership_packages(
    user=Depends(require_permission("view_memberships"))
):
    return await db.membership_packages.find(
        {"game_ids": {"$exists": True}},
        {"_id": 0}
    ).sort("created_at", -1).to_list(500)


@api.post("/membership-admin/packages")
async def create_membership_package(body: MembershipPackageIn, user=Depends(require_permission("memberships_manage_packages"))):
    values = await _normalize_membership_package(body)
    name = values["name"]
    if await db.membership_packages.find_one({
        "game_ids": {"$exists": True},
        "name": {"$regex": f"^{re.escape(name)}$", "$options": "i"}
    }):
        raise HTTPException(status_code=409, detail="A package with this name already exists")
    now = iso(now_utc())
    item = {"id": str(uuid.uuid4()), **values, "created_at": now, "updated_at": now}
    await db.membership_packages.insert_one(item.copy())
    item.pop("_id", None)
    await record_activity(user, "membership_package.created", "memberships", f'Created membership package {item.get("name")}', {"record_type": "membership_package", "record_id": item["id"], "new": {k:v for k,v in item.items() if k not in {"created_at", "updated_at"}}})
    return item

@api.put("/membership-admin/packages/{package_id}")
async def update_membership_package(package_id: str, body: MembershipPackageIn, user=Depends(require_permission("memberships_manage_packages"))):
    item = await db.membership_packages.find_one({"id": package_id})
    if not item:
        raise HTTPException(status_code=404, detail="Package not found")
    values = await _normalize_membership_package(body)
    duplicate = await db.membership_packages.find_one({
        "id": {"$ne": package_id},
        "game_ids": {"$exists": True},
        "name": {"$regex": f"^{re.escape(values['name'])}$", "$options": "i"}
    })
    if duplicate:
        raise HTTPException(status_code=409, detail="A package with this name already exists")
    values["updated_at"] = iso(now_utc())
    await db.membership_packages.update_one({"id": package_id}, {"$set": values})
    updated_package = await db.membership_packages.find_one({"id": package_id}, {"_id": 0})
    await record_activity(user, "membership_package.updated", "memberships", f'Updated membership package {updated_package.get("name", package_id)}', {"record_type": "membership_package", "record_id": package_id, "old": {k:v for k,v in item.items() if k != "_id"}, "new": {k:v for k,v in updated_package.items() if k != "_id"}})
    return updated_package

@api.post("/membership-admin/packages/{package_id}/activate")
async def activate_membership_package(
    package_id: str,
    user=Depends(require_permission("memberships_manage_packages"))
):
    result = await db.membership_packages.update_one(
        {"id": package_id},
        {
            "$set": {
                "is_active": True,
                "updated_at": iso(now_utc())
            }
        }
    )

    if not result.matched_count:
        raise HTTPException(status_code=404, detail="Package not found")

    package = await db.membership_packages.find_one({"id": package_id}, {"_id": 0})
    await record_activity(user, "membership_package.activated", "memberships", f'Activated membership package {package.get("name", package_id)}', {"record_type": "membership_package", "record_id": package_id, "old": {"is_active": False}, "new": {"is_active": True}})
    return {
        "ok": True,
        "message": "Package activated"
    }


@api.post("/membership-admin/packages/{package_id}/deactivate")
async def deactivate_membership_package(
    package_id: str,
    user=Depends(require_permission("memberships_manage_packages"))
):
    result = await db.membership_packages.update_one(
        {"id": package_id},
        {
            "$set": {
                "is_active": False,
                "updated_at": iso(now_utc())
            }
        }
    )

    if not result.matched_count:
        raise HTTPException(
            status_code=404,
            detail="Package not found"
        )

    package = await db.membership_packages.find_one({"id": package_id}, {"_id": 0})
    await record_activity(user, "membership_package.deactivated", "memberships", f'Deactivated membership package {package.get("name", package_id)}', {"record_type": "membership_package", "record_id": package_id, "old": {"is_active": True}, "new": {"is_active": False}})
    return {
        "ok": True,
        "message": "Package deactivated"
    }

@api.delete("/membership-admin/packages/{package_id}")
async def delete_membership_package(
    package_id: str,
    user=Depends(require_permission("memberships_manage_packages"))
):
    package = await db.membership_packages.find_one({"id": package_id})

    if not package:
        raise HTTPException(
            status_code=404,
            detail="Package not found"
        )

    # Keep historical inactive membership records, but only active members
    # should prevent a package from being permanently deleted.
    member_count = await db.memberships.count_documents({
        "package_id": package_id,
        "status": {"$ne": "inactive"}
    })

    if member_count > 0:
        raise HTTPException(
            status_code=409,
            detail=f"Cannot delete this package. {member_count} membership record(s) are linked to it. Deactivate it instead."
        )

    await db.membership_packages.delete_one({"id": package_id})
    await record_activity(user, "membership_package.deleted", "memberships", f'Deleted membership package {package.get("name", package_id)}', {"record_type": "membership_package", "record_id": package_id, "old": {k:v for k,v in package.items() if k != "_id"}, "new": {"deleted": True}})

    return {
        "ok": True,
        "message": "Package deleted successfully"
    }

@api.get("/membership-admin/members")
async def managed_members(user=Depends(require_permission("view_memberships"))):
    rows = await db.memberships.find({}, {"_id": 0}).sort("created_at", -1).to_list(5000)
    result = []
    for m in rows:
        state = await _membership_status(m)
        result.append({**m, **state, "member_id": m.get("member_id", m.get("id"))})
    return result

@api.post("/membership-admin/members")
async def create_managed_member(
    body: ManagedMemberIn,
    user=Depends(require_permission("memberships_create_member"))
):
    package = await db.membership_packages.find_one(
        {"id": body.package_id, "is_active": True},
        {"_id": 0}
    )

    if not package:
        raise HTTPException(status_code=404, detail="Active package not found")

    name = body.member_name.strip()

    if not name:
        raise HTTPException(status_code=400, detail="Member name is required")

    # Guarantee unique member codes at database level
    await db.memberships.create_index(
        "member_id",
        unique=True,
        partialFilterExpression={"member_id": {"$type": "string"}}
    )
    now = _membership_local_now()
    validity_days = int(package.get("validity_days", 30) or 30)
    expiry = _membership_expiry(now, validity_days)

    total_credit_mode = package.get("total_credit_mode", "shared")
    daily_limit_mode = package.get("daily_limit_mode", "shared")
    game_total_hours = package.get("game_total_hours") or {}
    game_daily_minutes = package.get("game_daily_minutes") or {}
    total_hours = (
        int(package.get("shared_total_hours") or 0)
        if total_credit_mode == "shared"
        else sum(int(game_total_hours.get(game_id) or 0) for game_id in package.get("game_ids", []))
    )
    if total_hours <= 0:
        raise HTTPException(status_code=400, detail="The selected package has an invalid total credit configuration")

    member = {
        "id": str(uuid.uuid4()),
        "member_name": name,
        "phone": body.phone.strip(),
        "package_id": package["id"],
        "package_name": package["name"],
        "plan": package["name"].lower(),
        "monthly_fee": float(package["price"]),
        "game_ids": package.get("game_ids", []),
        "game_names": package.get("game_names", {}),
        "total_credit_mode": total_credit_mode,
        "shared_total_hours": package.get("shared_total_hours"),
        "game_total_hours": game_total_hours,
        "daily_limit_mode": daily_limit_mode,
        "shared_daily_minutes": package.get("shared_daily_minutes"),
        "game_daily_minutes": game_daily_minutes,
        "daily_minutes": int(package.get("shared_daily_minutes") or 0) if daily_limit_mode == "shared" else 0,
        "total_hours": total_hours,
        "validity_days": validity_days,
        "payment_method": body.payment_method,
        "payment_amount": round(float(package["price"]), 2),
        "activated_at": iso(now),
        "expires_at": iso(expiry),
        "status": "active",
        "daily_usage": {},
        "created_at": iso(now_utc()),
        "created_by": user["id"]
    }

    # Retry if a randomly generated code already exists
    for attempt in range(20):
        member["member_id"] = f"M{secrets.randbelow(90000) + 10000}"

        try:
            await db.memberships.insert_one(member.copy())
            break
        except DuplicateKeyError:
            if attempt == 19:
                raise HTTPException(
                    status_code=500,
                    detail="Could not generate a unique member ID. Please try again."
                )

    # Record the membership purchase in the same payments collection used by
    # session and food-order payments.
    payment_amount = round(float(package["price"]), 2)
    payment_id = None
    if payment_amount > 0:
        payment_id = str(uuid.uuid4())
        payment_invoice = await _generate_invoice_no()
        payment_doc = {
            "id": payment_id,
            "membership_id": member["id"],
            "source_type": "membership",
            "source_id": member["id"],
            "invoice_no": payment_invoice,
            "amount": payment_amount,
            "method": body.payment_method,
            "table_number": "Membership",
            "customer_name": name,
            "package_name": package["name"],
            "created_at": iso(now_utc()),
        }
        try:
            await db.payments.insert_one(payment_doc.copy())
        except Exception:
            # Do not leave a newly-created membership without its payment record.
            await db.memberships.delete_one({"id": member["id"]})
            logger.exception("Failed to record membership payment")
            raise HTTPException(
                status_code=500,
                detail="Membership was not created because its payment could not be recorded. Please try again."
            )
        await db.memberships.update_one(
            {"id": member["id"]},
            {"$set": {
                "payment_id": payment_id,
                "payment_invoice": payment_invoice,
                "paid_at": payment_doc["created_at"],
            }}
        )
        member.update({
            "payment_id": payment_id,
            "payment_invoice": payment_invoice,
            "paid_at": payment_doc["created_at"],
        })

    member.pop("_id", None)

    await record_activity(user, "membership.created", "memberships", f'Created membership for {member.get("member_name")} ({member.get("member_id")})', {"record_type": "membership", "record_id": member["id"], "new": {
        "member_id": member.get("member_id"), "member_name": member.get("member_name"),
        "package_id": member.get("package_id"), "package_name": member.get("package_name"),
        "monthly_fee": member.get("monthly_fee"), "payment_method": member.get("payment_method"),
        "expires_at": member.get("expires_at"), "status": member.get("status")
    }})
    return {
        **member,
        **(await _membership_status(member))
    }

@api.put("/membership-admin/members/{member_id}")
async def update_managed_member(
    member_id: str,
    body: ManagedMemberUpdate,
    user=Depends(require_permission("memberships_edit_member"))
):
    values = {
        k: v
        for k, v in body.dict(exclude_unset=True).items()
        if v is not None
    }

    if not values:
        raise HTTPException(status_code=400, detail="No changes supplied")

    if "member_name" in values:
        values["member_name"] = values["member_name"].strip()

        if not values["member_name"]:
            raise HTTPException(status_code=400, detail="Member name is required")

    if "phone" in values:
        values["phone"] = values["phone"].strip()

    # Update package details together
    if "package_id" in values:
        package = await db.membership_packages.find_one(
            {"id": values["package_id"], "is_active": True},
            {"_id": 0}
        )

        if not package:
            raise HTTPException(status_code=404, detail="Active package not found")

        existing_member = await db.memberships.find_one(
            {"id": member_id},
            {"_id": 0, "activated_at": 1}
        )
        if not existing_member:
            raise HTTPException(status_code=404, detail="Member not found")
        activated_at = datetime.fromisoformat(existing_member["activated_at"])
        validity_days = int(package.get("validity_days", 30) or 30)
        total_credit_mode = package.get("total_credit_mode", "shared")
        daily_limit_mode = package.get("daily_limit_mode", "shared")
        game_total_hours = package.get("game_total_hours") or {}
        game_daily_minutes = package.get("game_daily_minutes") or {}
        total_hours = (
            int(package.get("shared_total_hours") or 0)
            if total_credit_mode == "shared"
            else sum(int(game_total_hours.get(game_id) or 0) for game_id in package.get("game_ids", []))
        )
        if total_hours <= 0:
            raise HTTPException(status_code=400, detail="The selected package has an invalid total credit configuration")
        values.update({
            "package_name": package["name"],
            "plan": package["name"].lower(),
            "monthly_fee": float(package["price"]),
            "game_ids": package.get("game_ids", []),
            "game_names": package.get("game_names", {}),
            "total_credit_mode": total_credit_mode,
            "shared_total_hours": package.get("shared_total_hours"),
            "game_total_hours": game_total_hours,
            "daily_limit_mode": daily_limit_mode,
            "shared_daily_minutes": package.get("shared_daily_minutes"),
            "game_daily_minutes": game_daily_minutes,
            "daily_minutes": int(package.get("shared_daily_minutes") or 0) if daily_limit_mode == "shared" else 0,
            "total_hours": total_hours,
            "validity_days": validity_days,
            "expires_at": iso(_membership_expiry(activated_at, validity_days)),
        })

    before_member = await db.memberships.find_one({"id": member_id}, {"_id": 0})
    if not before_member:
        raise HTTPException(status_code=404, detail="Member not found")
    result = await db.memberships.update_one(
        {"id": member_id},
        {"$set": values}
    )

    if not result.matched_count:
        raise HTTPException(status_code=404, detail="Member not found")

    member = await db.memberships.find_one(
        {"id": member_id},
        {"_id": 0}
    )

    await record_activity(user, "membership.updated", "memberships", f'Updated membership for {member.get("member_name", member_id)}', {"record_type": "membership", "record_id": member_id, "old": before_member, "new": member})
    return {
        **member,
        **(await _membership_status(member))
    }

@api.delete("/membership-admin/members/{member_id}")
async def delete_managed_member(
    member_id: str,
    user=Depends(require_permission("memberships_delete_member"))
):
    result = await db.memberships.update_one(
        {"id": member_id, "status": {"$ne": "inactive"}},
        {
            "$set": {
                "status": "inactive",
                "deactivated_at": iso(now_utc()),
                "deactivated_by": user["id"]
            }
        }
    )

    if not result.matched_count:
        raise HTTPException(status_code=404, detail="Member not found")
    member = await db.memberships.find_one({"id": member_id}, {"_id": 0})
    await record_activity(user, "membership.deactivated", "memberships", f'Deactivated membership for {(member or {}).get("member_name", member_id)}', {"record_type": "membership", "record_id": member_id, "old": {"status": "active"}, "new": {"status": "inactive"}})

    return {"message": "Member deactivated successfully"}


@api.get("/membership-admin/game-records")
async def membership_game_records(
    user=Depends(require_permission("view_memberships")),
    limit: int = Query(500, ge=1, le=2000)
):
    # Fetch actual membership gameplay sessions
    sessions = await db.sessions.find(
        {"billing_type": "membership"},
        {"_id": 0}
    ).sort(
        "start_time", -1
    ).limit(limit).to_list(limit)

    if not sessions:
        return []

    # Fetch all linked membership records in one query
    membership_ids = list({
        s.get("membership_id")
        for s in sessions
        if s.get("membership_id")
    })

    members = await db.memberships.find(
        {"id": {"$in": membership_ids}},
        {"_id": 0}
    ).to_list(len(membership_ids))

    member_map = {
        m["id"]: m
        for m in members
    }

    output = []

    for session in sessions:
        membership = member_map.get(
            session.get("membership_id"), {}
        )

        output.append({
            "id": session.get("id"),
            "membership_id": session.get("membership_id"),

            "member_name": membership.get(
                "member_name",
                session.get("customer_name", "Member")
            ),

            "member_id": membership.get("member_id", ""),

            "plan": session.get(
                "membership_plan",
                membership.get("plan", "")
            ),

            "game_type": session.get("game_type", ""),
            "game_name": (
                "PS5"
                if str(session.get("game_type", "")).lower() == "ps5"
                else str(session.get("game_type", "")).replace("_", " ").title()
            ),
            "table_number": session.get("table_number", ""),

            "start_time": session.get("start_time"),
            "end_time": session.get("end_time"),

            "status": session.get("status", "unknown"),

            "duration_minutes": session.get(
                "duration_minutes", 0
            ),

            "membership_exhausted": session.get(
                "membership_exhausted", False
            ),

        })

    return output

# ---- Realtime staff alerts (shared Snooker/PS5 behavior) ----
_timer_alert_task = None


class StaffAlertConnections:
    """In-process WebSocket fanout isolated by club in SaaS mode."""
    def __init__(self):
        self.connections = defaultdict(set)

    def connect(self, websocket: WebSocket, club_id: str):
        self.connections[club_id].add(websocket)

    def disconnect(self, websocket: WebSocket, club_id: str):
        self.connections[club_id].discard(websocket)
        if not self.connections[club_id]:
            self.connections.pop(club_id, None)

    async def broadcast(self, payload: dict, club_id: str):
        stale = []
        for connection in tuple(self.connections.get(club_id, set())):
            try:
                await connection.send_json(payload)
            except Exception:
                stale.append(connection)
        for connection in stale:
            self.disconnect(connection, club_id)


staff_alert_connections = StaffAlertConnections()


async def _current_alert_club_id():
    if not SAAS_MODE:
        return "legacy"
    metadata = await db.settings.find_one({"key": "saas_club_metadata"}, {"_id": 0, "club_id": 1})
    club_id = (metadata or {}).get("club_id")
    if not club_id:
        raise RuntimeError("Tenant metadata missing while broadcasting an alert")
    return club_id


async def _send_timer_alert(alert: dict):
    club_id = await _current_alert_club_id()
    await staff_alert_connections.broadcast({"type": "timer_warning", "alert": alert}, club_id)


async def _send_session_ended_alert(session: dict):
    payload = {
        "type": "session_ended",
        "alert": {
            "id": f"session-ended-{session.get('id')}",
            "session_id": session.get("id"),
            "game_type": "PS5" if (session.get("game_type") or "").lower() == "ps5" else (session.get("game_type") or "snooker").replace("_", " ").title(),
            "table_number": session.get("table_number") or "Unknown",
            "customer_name": session.get("customer_name") or "Customer",
            "grand_total": session.get("grand_total", 0),
            "ended_at": session.get("ended_at") or session.get("end_time") or iso(now_utc()),
        },
    }
    club_id = await _current_alert_club_id()
    await staff_alert_connections.broadcast(payload, club_id)


@api.websocket("/ws/alerts")
async def staff_alerts_websocket(websocket: WebSocket):
    if SAAS_MODE:
        origin = (websocket.headers.get("origin") or "").rstrip("/")
        allowed_origins = {
            item.strip().rstrip("/")
            for item in os.getenv("SAAS_ALLOWED_ORIGINS", "").split(",")
            if item.strip()
        }
        if not origin or origin not in allowed_origins:
            await websocket.close(code=4403, reason="Origin not allowed")
            return
    await websocket.accept()
    tenant_token = None
    timezone_token = None
    club_id = "legacy"
    try:
        auth_message = await asyncio.wait_for(websocket.receive_json(), timeout=10)
        token = auth_message.get("token") if isinstance(auth_message, dict) and auth_message.get("type") == "authenticate" else None
        if not token:
            raise jwt.InvalidTokenError("Missing access token")

        if SAAS_MODE:
            from saas_core.config import SaaSSettings
            settings = SaaSSettings.from_env()
            payload = jwt.decode(token, settings.jwt_secret, algorithms=[settings.jwt_algorithm])
            if payload.get("type") != "access" or payload.get("scope") != "club":
                raise jwt.InvalidTokenError("Invalid SaaS token scope")
            club_id, user_id = payload.get("club_id"), payload.get("sub")
            if not isinstance(club_id, str) or not isinstance(user_id, str):
                raise jwt.InvalidTokenError("Missing tenant claims")
            tenant_db = await get_database_for_club(club_id)
            tenant_token = set_tenant_database(tenant_db)
            from saas_core.database import get_platform_db
            platform_db = get_platform_db()
            global_maintenance = await platform_db.platform_settings.find_one({"_id": "global_maintenance"}, {"_id": 0})
            current_utc = now_utc()
            if global_maintenance and global_maintenance.get("enabled") is True:
                ends_at = global_maintenance.get("ends_at")
                if not ends_at or ends_at > current_utc:
                    await websocket.close(code=1013, reason="CueOps is under maintenance")
                    if tenant_token is not None:
                        reset_tenant_database(tenant_token)
                        tenant_token = None
                    return
            club_record = await platform_db.clubs.find_one({"_id": club_id}, {"_id": 0, "timezone": 1, "maintenance_enabled": 1, "maintenance_ends_at": 1})
            if club_record and club_record.get("maintenance_enabled") is True:
                ends_at = club_record.get("maintenance_ends_at")
                if not ends_at or ends_at > current_utc:
                    await websocket.close(code=1013, reason="This club is under maintenance")
                    if tenant_token is not None:
                        reset_tenant_database(tenant_token)
                        tenant_token = None
                    return
            timezone_token = set_current_timezone((club_record or {}).get("timezone") or "Asia/Kolkata")
        else:
            payload = jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALG])
            if payload.get("type") != "access":
                raise jwt.InvalidTokenError("Invalid token type")
            user_id = payload.get("sub")

        user = await db.users.find_one({"id": user_id}, {"_id": 0, "password_hash": 0})
        if not user or user.get("status", "active") != "active":
            raise jwt.InvalidTokenError("User not found or inactive")
    except (jwt.PyJWTError, asyncio.TimeoutError, ValueError, TypeError, LookupError, PermissionError, RuntimeError):
        if tenant_token is not None:
            reset_tenant_database(tenant_token)
        if timezone_token is not None:
            reset_current_timezone(timezone_token)
        await websocket.close(code=4401, reason="Not authenticated")
        return

    if not has_permission(user, "view_sessions"):
        if tenant_token is not None:
            reset_tenant_database(tenant_token)
        if timezone_token is not None:
            reset_current_timezone(timezone_token)
        await websocket.close(code=4403, reason="Permission denied")
        return

    staff_alert_connections.connect(websocket, club_id)
    try:
        cutoff = iso(now_utc() - timedelta(minutes=10))
        recent_timer_alerts = await db.timer_alerts.find(
            {"created_at": {"$gte": cutoff}}, {"_id": 0}
        ).sort("created_at", -1).to_list(100)
        for alert in reversed(recent_timer_alerts):
            await websocket.send_json({"type": "timer_warning", "alert": alert})

        recent_ended_sessions = await db.sessions.find(
            {"status": "completed", "session_ended_alert_sent": True, "ended_at": {"$gte": cutoff}},
            {"_id": 0, "id": 1, "game_type": 1, "table_number": 1, "customer_name": 1, "grand_total": 1, "ended_at": 1, "end_time": 1},
        ).sort("ended_at", -1).to_list(100)
        for session in reversed(recent_ended_sessions):
            await websocket.send_json({
                "type": "session_ended",
                "alert": {
                    "id": f"session-ended-{session.get('id')}",
                    "session_id": session.get("id"),
                    "game_type": "PS5" if (session.get("game_type") or "").lower() == "ps5" else (session.get("game_type") or "snooker").replace("_", " ").title(),
                    "table_number": session.get("table_number") or "Unknown",
                    "customer_name": session.get("customer_name") or "Customer",
                    "grand_total": session.get("grand_total", 0),
                    "ended_at": session.get("ended_at") or session.get("end_time"),
                },
            })
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        pass
    except Exception:
        logger.exception("Staff alerts WebSocket failed")
    finally:
        staff_alert_connections.disconnect(websocket, club_id)
        if tenant_token is not None:
            reset_tenant_database(tenant_token)
        if timezone_token is not None:
            reset_current_timezone(timezone_token)



def _timer_alert_remaining(session, segment, now):
    """Return remaining seconds for the active fixed timer block."""
    duration = int(segment.get("duration_seconds") or int(segment.get("duration_minutes") or 0) * 60)
    if duration <= 0:
        return None, None
    elapsed = float(segment.get("played_seconds", 0) or 0)
    if segment.get("started_at") and not session.get("is_paused"):
        elapsed += _dt_seconds_since(
            segment.get("started_at"), now, session.get("test_time_multiplier", 1)
        )
    remaining = max(0, int(math.ceil(duration - elapsed)))
    return remaining, 5 * 60


async def _membership_timer_alert_remaining(session, now):
    """Predict usable membership time without settling or mutating membership credits."""
    if session.get("is_paused") or not session.get("membership_id"):
        return None
    membership = await db.memberships.find_one(
        {"id": session["membership_id"]}, {"_id": 0}
    )
    if not membership or not membership.get("expires_at"):
        return None
    game_id = session.get("membership_game_id") or session.get("game_id")
    try:
        state = await _membership_status(membership, at=now, game_id=game_id)
        cursor = datetime.fromisoformat(
            session.get("membership_usage_cursor") or session.get("start_time")
        )
        multiplier = max(1.0, min(120.0, float(session.get("test_time_multiplier", 1) or 1)))
        elapsed = _dt_seconds_since(iso(cursor), now, multiplier)
        local_now_value = now.astimezone(get_club_timezone())
        local_midnight = local_now_value.replace(hour=0, minute=0, second=0, microsecond=0)
        day_start_utc = local_midnight.astimezone(timezone.utc)
        current_day_cursor = max(cursor, day_start_utc)
        daily_elapsed = _dt_seconds_since(iso(current_day_cursor), now, multiplier)
        expiry_remaining = max(
            0, int((datetime.fromisoformat(membership["expires_at"]) - now).total_seconds())
        )
        daily_remaining = max(0, int(state.get("remaining_seconds_today", 0)) - int(daily_elapsed))
        total_remaining = max(0, int(state.get("remaining_total_seconds", 0)) - int(elapsed))
        return min(daily_remaining, total_remaining, expiry_remaining)
    except (TypeError, ValueError, KeyError):
        logger.exception("Could not calculate membership timer alert for session %s", session.get("id"))
        return None


async def _scan_timer_alerts_once_for_current_tenant():
    now = now_utc()
    cursor = db.sessions.find(
        {
            "status": "active",
            "$or": [
                {"game_timer_enabled": True, "timer_mode": {"$in": ["countdown", "awaiting_decision"]}},
                {"billing_type": "membership"},
            ],
        },
        {
            "_id": 0, "id": 1, "game_type": 1, "table_number": 1,
            "is_paused": 1, "game_timer_enabled": 1, "timer_mode": 1,
            "game_billing_segments": 1, "billing_type": 1, "membership_id": 1,
            "membership_game_id": 1, "game_id": 1, "membership_usage_cursor": 1,
            "start_time": 1, "test_time_multiplier": 1,
        },
    )
    async for session in cursor:
        if session.get("is_paused"):
            continue

        timer_block_id = None
        remaining = None
        if session.get("billing_type") == "membership":
            timer_block_id = f"membership-session-{session['id']}"
            remaining = await _membership_timer_alert_remaining(session, now)
            if remaining is None or remaining > 5 * 60:
                continue
        elif session.get("game_timer_enabled"):
            segments = session.get("game_billing_segments") or []
            segment = next(
                (x for x in reversed(segments) if x.get("kind") == "fixed" and x.get("id")),
                None,
            )
            if not segment:
                continue
            timer_block_id = segment["id"]
            remaining, threshold = _timer_alert_remaining(session, segment, now)
            if remaining is None or remaining > threshold:
                continue
        else:
            continue

        alert = {
            "id": str(uuid.uuid4()),
            "timer_block_id": timer_block_id,
            "session_id": session["id"],
            "alert_type": "membership" if session.get("billing_type") == "membership" else "fixed_timer",
            "game_type": "PS5" if (session.get("game_type") or "").lower() == "ps5" else (session.get("game_type") or "snooker").replace("_", " ").title(),
            "table_number": session.get("table_number") or "Unknown",
            "remaining_seconds": max(0, int(remaining)),
            "remaining_display": f"{max(0, int(remaining)) // 60:02d}:{max(0, int(remaining)) % 60:02d}",
            "message": "Please inform the customer.",
            "created_at": iso(now),
        }
        try:
            await db.timer_alerts.insert_one(alert)
        except DuplicateKeyError:
            continue
        await _send_timer_alert(alert)


async def _scan_timer_alerts_once():
    if not SAAS_MODE:
        return await _scan_timer_alerts_once_for_current_tenant()
    for club_id, tenant_db, timezone_name in await get_active_tenant_databases():
        token = set_tenant_database(tenant_db)
        timezone_token = set_current_timezone(timezone_name)
        try:
            await _scan_timer_alerts_once_for_current_tenant()
        except Exception:
            logger.exception("Timer alert scan failed for club %s", club_id)
        finally:
            reset_tenant_database(token)
            reset_current_timezone(timezone_token)


async def _timer_alert_worker():

    while True:
        lease_acquired = False
        try:
            lease_acquired = await _acquire_background_worker_lease("timer-alerts")
            if lease_acquired:
                await _scan_timer_alerts_once()
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("Timer alert worker failed")
        finally:
            if lease_acquired:
                try:
                    await _release_background_worker_lease("timer-alerts")
                except Exception:
                    logger.exception("Could not release timer-alert worker lease")
        await asyncio.sleep(5)


@api.get("/timer-alerts/pending")
async def pending_timer_alerts(user=Depends(require_permission("view_sessions"))):
    delivered = await db.timer_alert_deliveries.find({"user_id": user["id"]}, {"_id": 0, "alert_id": 1}).to_list(5000)
    delivered_ids = [x["alert_id"] for x in delivered]
    return await db.timer_alerts.find({"id": {"$nin": delivered_ids}}, {"_id": 0}).sort("created_at", 1).to_list(100)


@api.post("/timer-alerts/{alert_id}/claim")
async def claim_timer_alert(alert_id: str, user=Depends(require_permission("view_sessions"))):
    alert = await db.timer_alerts.find_one({"id": alert_id}, {"_id": 0})
    if not alert:
        raise HTTPException(status_code=404, detail="Timer alert not found")
    try:
        await db.timer_alert_deliveries.insert_one({"alert_id": alert_id, "user_id": user["id"], "claimed_at": iso(now_utc())})
    except DuplicateKeyError:
        return {"claimed": False, "alert": None}
    await _record_endpoint_activity(user, "timer_alert.claimed", "sessions", "Claimed timer alert", locals())
    return {"claimed": True, "alert": alert}


@api.get("/sessions/active")
async def active_sessions(user=Depends(require_permission("view_sessions"))):
    rows = await db.sessions.find(
        {"status": "active"},
        {
            "_id": 0,
            "id": 1,
            "table_id": 1,
            "table_number": 1,
            "customer_name": 1,
            "start_time": 1,
            "status": 1,
            "is_paused": 1,
            "pause_started_at": 1,
            "paused_seconds": 1,
            "pause_reason": 1,
            "snacks": 1,
            "duration_minutes": 1,
            "rate_used": 1,
            "table_amount": 1,
            "discount": 1,
            "tax_percent": 1,
            "tax_amount": 1,
            "grand_total": 1,
            "billing_type": 1,
            "membership_id": 1,
            "membership_game_id": 1,
            "game_id": 1,
            "membership_extra_player_charge": 1,
            "membership_converted": 1,
            "game_management_pricing": 1,
            "billing_mode": 1,
            "pricing_snapshot": 1,
            "membership_usage_cursor": 1,
            "membership_exhausted": 1,
            "game_type": 1,
            "game_timer_enabled": 1,
            "test_time_multiplier": 1,
            "player_count": 1,
            "rd_selected": 1,
            "rd_amount": 1,
            "game_billing_segments": 1,
            "timer_mode": 1,
            "timer_remaining_seconds": 1,
            "timer_started_at": 1,
            "timer_expired_at": 1,
            "qr_pin_encrypted": 1
        }
    ).to_list(1000)

    if not rows:
        return []

    table_ids = list({
        r["table_id"]
        for r in rows
        if r.get("table_id")
    })

    tables = await db.tables.find(
        {"id": {"$in": table_ids}},
        {"_id": 0}
    ).to_list(len(table_ids))

    table_map = {
        t["id"]: t
        for t in tables
    }
    active_game_names = list({(r.get("game_type") or "").replace("_", " ").casefold() for r in rows if r.get("game_type")})
    managed_games = await db.games.find(
        {"status": "active", "normalized_name": {"$in": active_game_names}},
        {"_id": 0},
    ).to_list(len(active_game_names)) if active_game_names else []
    managed_game_map = {g.get("normalized_name"): g for g in managed_games if g.get("normalized_name")}

    for r in rows:
        encrypted_pin = r.pop("qr_pin_encrypted", None)
        if has_permission(user, "view_qr_pin"):
            r["qr_access_pin"] = _decrypt_qr_pin(encrypted_pin)
        if r.get("game_timer_enabled"):
            r = await _sync_game_timer(r, now_utc())
        if r.get("billing_type") == "membership" and not r.get("is_paused"):
            r = await _settle_membership_usage(r, now_utc())
        if r.get("billing_type") == "membership":
            membership = await db.memberships.find_one({"id": r.get("membership_id")}, {"_id": 0})
            if membership:
                r["membership_state"] = await _membership_status(membership, game_id=r.get("membership_game_id") or r.get("game_id"))
        r["table"] = table_map.get(r.get("table_id"))
        managed_game = managed_game_map.get((r.get("game_type") or "").replace("_", " ").casefold())
        if managed_game:
            r["managed_game_name"] = managed_game.get("name") or managed_game.get("normalized_name")
            managed_options = _enabled_game_options(managed_game, int(r.get("player_count") or r.get("membership_player_count") or 1))
            time_option = next((option for option in managed_options if option.get("type") == "time_based"), None)
            r["managed_time_based_enabled"] = bool(time_option)
            if time_option:
                r["managed_time_based_billing_unit"] = time_option.get("billing_unit", "per_minute")
                r["managed_time_based_rate_per_minute"] = float(time_option.get("minute_rate", 0) or 0)
                r["managed_time_based_rate_per_hour"] = float(time_option.get("hour_rate", 0) or 0)
            r["managed_fixed_options"] = [
                {"duration_minutes": int(option.get("duration_minutes") or 0), "price": float(option.get("price", 0) or 0)}
                for option in managed_options if option.get("type") == "fixed_duration"
            ]
        # Older session snack rows may not contain a persisted subtotal.
        # Derive it from the saved unit price and quantity instead of silently
        # reporting zero in the live Sessions screen.
        r["snacks_total"] = _session_snacks_billable_amount(r.get("snacks", []))

        rate = float(r.get("rate_used", 0))
        now = now_utc()
        start_dt = datetime.fromisoformat(r["start_time"])
        paused_seconds = float(r.get("paused_seconds", 0) or 0)
        if r.get("is_paused") and r.get("pause_started_at"):
            paused_seconds += max(
                0,
                (now - datetime.fromisoformat(r["pause_started_at"])).total_seconds(),
            )
        elapsed_seconds = max(
            0,
            (now - start_dt).total_seconds() - paused_seconds,
        )
        table_amount = (elapsed_seconds / 3600.0) * rate

        if r.get("game_timer_enabled"):
            r["table_amount"] = _game_timer_amount(r, now_utc())
            r["timer_played_seconds"] = _game_timer_played_seconds(r, now_utc())
        else:
            r["table_amount"] = float(r.get("membership_extra_player_charge", 0)) if r.get("billing_type") == "membership" else round(table_amount, 2)

    return rows


@api.get("/sessions/{session_id}")
async def get_session(session_id: str, user=Depends(require_permission("view_sessions"))):
    s = await db.sessions.find_one({"id": session_id}, {"_id": 0})
    if not s:
        raise HTTPException(status_code=404, detail="Session not found")

    # Settle membership usage before returning an active invoice/preview so the
    # invoice reads the same persisted credit ledger as the membership module.
    if s.get("billing_type") == "membership" and s.get("status") == "active" and not s.get("is_paused"):
        s = await _settle_membership_usage(s, now_utc())

    encrypted_pin = s.pop("qr_pin_encrypted", None)
    if s.get("status") == "active" and has_permission(user, "view_qr_pin"):
        s["qr_access_pin"] = _decrypt_qr_pin(encrypted_pin)

    await _session_with_details(s)

    if s.get("billing_type") == "membership" and s.get("membership_id"):
        membership = await db.memberships.find_one(
            {"id": s["membership_id"]},
            {"_id": 0},
        )
        if membership:
            s["membership_state"] = await _membership_status(membership, game_id=s.get("membership_game_id") or s.get("game_id"))

    return s

@api.delete("/sessions/{session_id}")
async def clear_session(
    session_id: str,
    user=Depends(require_permission("sessions_clear"))
):
    # Separate permission required to permanently clear sessions
    if not has_permission(user, "sessions_clear"):
        raise HTTPException(
            status_code=403,
            detail="You don't have permission to clear sessions"
        )
    # Find the session
    s = await db.sessions.find_one(
        {"id": session_id},
        {"_id": 0}
    )

    if not s:
        raise HTTPException(
            status_code=404,
            detail="Session not found"
        )

    # Only active sessions can be cleared
    if s.get("status") != "active":
        raise HTTPException(
            status_code=400,
            detail="Only active sessions can be cleared"
        )

    # -----------------------------------------
    # 1. Restore snacks back to inventory
    # -----------------------------------------
    # Atomically claim the active session before restoring inventory.
    result = await db.sessions.delete_one({
        "id": session_id,
        "status": "active"
    })

    if result.deleted_count == 0:
        raise HTTPException(
            status_code=409,
            detail="Session was already cleared or changed"
        )

    # Restore snacks only after successfully claiming the session.
    for item in s.get("snacks", []):
        snack_id = item.get("snack_id")
        quantity = int(item.get("quantity", 0))

        if snack_id and quantity > 0 and item.get("approval_status") != "rejected":
            await db.snacks.update_one(
                {"id": snack_id},
                {"$inc": {"stock_quantity": quantity}}
            )
    # -----------------------------------------
    # 2. Make the table available again
    # -----------------------------------------
    await db.tables.update_one(
        {"id": s["table_id"]},
        {"$set": {"status": "available"}}
    )

    # -----------------------------------------
    # 4. Delete any payment records if they exist
    # -----------------------------------------
    await db.payments.delete_many({
        "session_id": session_id
    })
    await record_activity(user, "session.cleared", "sessions", f'Cleared active session on table {s.get("table_number", s.get("table_id"))}', {
        "record_type": "session", "record_id": session_id, "table_id": s.get("table_id"),
        "table_number": s.get("table_number"), "old": {"status": s.get("status"), "snacks": s.get("snacks", [])},
        "new": {"status": "cleared", "table_status": "available"}
    })

    return {
    "ok": True,
    "message": "Session cleared successfully",
    "session_id": session_id,
    "table_id": s["table_id"],
    "table_number": s["table_number"]
}

async def _happy_hours_match(game_type: str, at: Optional[datetime] = None):
    """Return the single active Happy Hours package matching the local start time."""
    managed_game = await db.games.find_one(
        {"normalized_name": game_type.replace("_", " ").casefold(), "status": "active"},
        {"_id": 0, "id": 1},
    )
    if not managed_game:
        return None
    local_at = (at or now_utc()).astimezone(get_club_timezone())
    weekday = local_at.weekday()
    local_time = local_at.strftime("%H:%M")
    matches = await db.happy_hours.find({
        "is_active": True,
        "game_ids": managed_game["id"],
        "weekdays": weekday,
        "start_time": {"$lte": local_time},
        "end_time": {"$gt": local_time},
    }, {"_id": 0}).sort("created_at", 1).to_list(20)
    if len(matches) > 1:
        raise HTTPException(
            status_code=409,
            detail="More than one Happy Hours package matches this game and time. Adjust the package schedules so they do not overlap.",
        )
    return matches[0] if matches else None


@api.post("/happy-hours/eligibility")
async def happy_hours_eligibility(body: dict, user=Depends(get_current_user)):
    game_type = str(body.get("game_type") or "").strip().lower()
    if not game_type or game_type == "ps5":
        return {"eligible": False}
    package = await _happy_hours_match(game_type)
    if not package:
        return {"eligible": False}
    return {
        "eligible": True,
        "package": {
            "id": package["id"],
            "name": package["name"],
            "discount_type": package["discount_type"],
            "discount_value": package["discount_value"],
        },
    }


@api.post("/sessions/start")
async def start_session(body: SessionStart, user=Depends(require_permission("sessions_start"))):
    if body.player_names and len(body.player_names) != int(body.player_count or 1):
        raise HTTPException(status_code=400, detail="Enter a name field for each selected player.")
    if body.billing_type == "membership":
        await _assert_club_module_enabled(user, "memberships")
    table = await db.tables.find_one(
    {"id": body.table_id},
    {"_id": 0}
)

    if not table:
        raise HTTPException(
            status_code=404,
            detail="Table not found"
        )

    
    is_ps5_table = table.get("game_type") == "ps5"
    if is_ps5_table:
        game_type = "ps5"
    else:
        table_size = table.get("table_size") or ("small" if table.get("game_type") in ("pool", "mini_snooker") else "large")
        supported_games = table.get("supported_games") or (["pool", "mini_snooker"] if table_size == "small" else ["snooker"])
        game_type = body.game_type or ("snooker" if table_size == "large" else "pool")
        if game_type not in supported_games:
            raise HTTPException(status_code=400, detail=f"{game_type.replace('_', ' ').title()} is not supported on this table")
    linked_booking = None
    ps5_auto_end_at = None
    ps5_auto_end_booking_id = None
    if game_type != "ps5" and body.booking_id:
        # Resolve by reservation ID so it can be reassigned to a compatible station.
        linked_booking = await db.ps5_bookings.find_one({
            "id": body.booking_id, "status": "confirmed", "game_type": game_type
        }, {"_id": 0})
        if not linked_booking:
            raise HTTPException(status_code=404, detail="Confirmed booking not found for this game")
        body.duration_minutes = int(linked_booking.get("duration_minutes") or body.duration_minutes or 60)
    if game_type == "ps5":
        await _ps5_mark_no_shows()
        if body.booking_id:
            # Allow the reservation to move to another compatible PS5 station.
            linked_booking = await db.ps5_bookings.find_one(
                {"id": body.booking_id, "status": "confirmed", "game_type": "ps5"},
                {"_id": 0}
            )
            if not linked_booking:
                raise HTTPException(status_code=404, detail="Confirmed PS5 booking not found for this station")
            # Early starts are allowed. Starting the booked session consumes
            # membership only from this actual start timestamp.
            body.duration_minutes = int(linked_booking.get("duration_minutes") or body.duration_minutes or 60)
            if linked_booking.get("membership_id"):
                if body.billing_type != "membership":
                    raise HTTPException(status_code=400, detail="This reservation is linked to a membership")
                if body.membership_id and body.membership_id != linked_booking["membership_id"]:
                    raise HTTPException(status_code=400, detail="Selected membership does not match this booking")
                body.membership_id = linked_booking["membership_id"]
        else:
            # Walk-ins are allowed until the exact start time of the earliest confirmed reservation.
            now_for_cutoff = now_utc()
            future_bookings = await db.ps5_bookings.find({
                "table_id": table["id"], "status": "confirmed",
                "start_at": {"$gt": iso(now_for_cutoff)}
            }, {"_id": 0}).sort("start_at", 1).to_list(100)
            if future_bookings:
                next_booking = future_bookings[0]
                reservation_start = _ps5_parse_datetime(next_booking["start_at"])
                ps5_auto_end_at = reservation_start
                if ps5_auto_end_at <= now_for_cutoff:
                    reservation_label = reservation_start.astimezone(get_club_timezone()).strftime("%I:%M %p").lstrip("0")
                    raise HTTPException(status_code=409, detail=f"Walk-ins are closed for this station because the next reservation starts at {reservation_label}.")
                ps5_auto_end_booking_id = next_booking["id"]
    pricing = await _get_game_pricing()
    managed_game = await db.games.find_one({"normalized_name": game_type.replace("_", " ").casefold(), "status": "active"}, {"_id": 0})
    managed_player = _game_management_player(managed_game, int(body.player_count or 1)) if managed_game else None
    managed_options = _enabled_game_options(managed_game, int(body.player_count or 1)) if managed_game else []
    selected_managed_option = None
    if managed_game and body.billing_type == "normal":
        if linked_booking:
            # A reservation already contains the customer's chosen duration and
            # the booking price. Starting it must not ask staff to choose a
            # second billing mode or silently switch to the walk-in price list.
            duration = int(linked_booking.get("duration_minutes") or body.duration_minutes or 0)
            booked_amount = linked_booking.get("amount")
            if booked_amount is None:
                booked_amount = (
                    float(linked_booking.get("base_amount", 0) or 0)
                    + float(linked_booking.get("booking_extra_charge", 0) or 0)
                )
            mode = "fixed_duration"
            selected_managed_option = {
                "type": "fixed_duration",
                "duration_minutes": duration,
                "price": round(float(booked_amount or 0), 2),
                "source": "booking_snapshot",
            }
        else:
            if not managed_player or not managed_options:
                raise HTTPException(status_code=400, detail="This game has no enabled pricing for the selected player count. Configure it in Game Management.")
            mode = body.billing_mode
            available_modes = {o.get("type") for o in managed_options}
            if mode not in ("fixed_duration", "time_based"):
                if len(available_modes) == 1:
                    mode = next(iter(available_modes))
                else:
                    raise HTTPException(status_code=400, detail="Select Fixed Timing or Continue Normally.")
            if mode == "fixed_duration":
                # Select the exact enabled package for this player count.
                duration = int(body.duration_minutes or 0)
                selected_managed_option = next(
                    (
                        option for option in managed_options
                        if option.get("type") == "fixed_duration"
                        and int(option.get("duration_minutes") or 0) == duration
                    ),
                    None,
                )
                if not selected_managed_option:
                    raise HTTPException(
                        status_code=400,
                        detail="Selected fixed duration is not configured for this game and player count.",
                    )
            else:
                selected_managed_option = next(
                    (option for option in managed_options if option.get("type") == mode),
                    None,
                )
                if not selected_managed_option:
                    raise HTTPException(
                        status_code=400,
                        detail="Selected billing mode is not enabled for this player count.",
                    )
                duration = 0
    else:
        mode = "fixed_duration" if body.billing_type == "normal" else None
        duration = int(body.duration_minutes or 30)

    game_timer_enabled = body.billing_type == "normal" and (bool(managed_game) or game_type in ("snooker", "mini_snooker", "pool", "ps5"))
    if game_timer_enabled and not managed_game:
        duration = int(body.duration_minutes or 30)
        if game_type == "pool" and duration not in (30, 60):
            raise HTTPException(status_code=400, detail="Pool packages are 30 or 60 minutes")
        if game_type in ("snooker", "mini_snooker") and not 2 <= int(body.player_count or 0) <= 6:
            raise HTTPException(status_code=400, detail="Choose 2 to 6 players")
        if game_type == "ps5":
            if duration not in (30, 60, 90, 120):
                raise HTTPException(status_code=400, detail="PS5 sessions must be 30, 60, 90, or 120 minutes")
            if not 1 <= int(body.player_count or 1) <= 4:
                raise HTTPException(status_code=400, detail="PS5 supports 1 to 4 players")
    membership = None
    if body.billing_type == "membership":
        if not managed_game or managed_game.get("membership_enabled") is not True:
            raise HTTPException(status_code=403, detail="Memberships are not enabled for this game")
        if not body.membership_id:
            raise HTTPException(status_code=400, detail="Select a membership")
        membership = await db.memberships.find_one({"id": body.membership_id, "status": "active"}, {"_id": 0})
        if not membership:
            raise HTTPException(status_code=404, detail="Active membership not found")
        if managed_game.get("id") not in (membership.get("game_ids") or []):
            raise HTTPException(status_code=403, detail="This membership package does not include the selected game")
        membership_state = await _membership_status(membership, game_id=managed_game.get("id"))
        if membership_state["is_expired"]:
            raise HTTPException(status_code=400, detail="Membership has expired")
        if membership_state["remaining_seconds_today"] <= 0:
            raise HTTPException(status_code=400, detail="Today's membership daily limit is exhausted")
        if membership_state["remaining_total_seconds"] <= 0:
            raise HTTPException(status_code=400, detail="All membership hours for this game have been used")
        if await db.sessions.find_one({"membership_id": body.membership_id, "status": "active"}):
            raise HTTPException(status_code=409, detail="This member already has an active session")
    membership_player_charge = ({1: 0, 2: 70, 3: 170, 4: 240}.get(int(body.player_count or 1), 0) if membership and game_type == "ps5" else 0)
    session_started_at = now_utc()
    happy_hours_package = await _happy_hours_match(game_type, session_started_at) if body.billing_type == "normal" else None
    happy_hours_decision = body.happy_hours_decision or "none"
    if happy_hours_package and happy_hours_decision not in ("apply", "skip"):
        raise HTTPException(status_code=409, detail="Happy Hours confirmation is required. Refresh the start form and choose Apply or Skip.")
    if not happy_hours_package and happy_hours_decision == "apply":
        raise HTTPException(status_code=409, detail="Happy Hours eligibility changed. Please retry starting the session.")
    happy_hours_snapshot = None
    if happy_hours_package:
        happy_hours_snapshot = {
            "package_id": happy_hours_package["id"],
            "package_name": happy_hours_package["name"],
            "discount_type": happy_hours_package["discount_type"],
            "discount_value": float(happy_hours_package["discount_value"]),
            "decision": happy_hours_decision,
            "eligible_at": iso(session_started_at),
            "applied": happy_hours_decision == "apply",
            "discount_amount": 0.0,
        }
    effective_timer_seconds = int(duration * 60) if game_timer_enabled else 0
    initial_billing_segments = []
    timer_mode = None
    if game_timer_enabled:
        if managed_game and mode == "time_based":
            initial_billing_segments = [{
                "id": str(uuid.uuid4()), "kind": "countup", "elapsed_seconds": 0,
                "started_at": iso(session_started_at), "status": "active",
                "rate_per_minute": _game_time_rate(selected_managed_option),
                "billing_unit": selected_managed_option.get("billing_unit", "per_minute"),
                "configured_minute_rate": float(selected_managed_option.get("minute_rate", 0)),
                "configured_hour_rate": float(selected_managed_option.get("hour_rate", 0)),
            }]
            timer_mode = "countup"
            effective_timer_seconds = 0
            duration = 0
        elif managed_game and mode == "fixed_duration":
            amount = float(selected_managed_option.get("price", 0))
            initial_billing_segments = [{
                "id": str(uuid.uuid4()), "kind": "fixed", "duration_minutes": duration,
                "duration_seconds": duration * 60, "played_seconds": 0,
                "amount": amount, "rate_per_minute": 0,
                "started_at": iso(session_started_at), "status": "active",
            }]
            timer_mode = "countdown"
            effective_timer_seconds = duration * 60
        elif game_type == "ps5" and ps5_auto_end_at:
            available_seconds = max(1, int((ps5_auto_end_at - session_started_at).total_seconds()))
            effective_timer_seconds = min(effective_timer_seconds, available_seconds)
            effective_minutes = max(1, math.ceil(effective_timer_seconds / 60))
            segment = _new_fixed_segment(game_type, int(body.player_count or 1), effective_minutes, session_started_at, pricing)
            segment["duration_seconds"] = effective_timer_seconds
            segment["duration_minutes"] = effective_minutes
            segment["amount"] = round(float(pricing["ps5"]["players"][str(int(body.player_count or 1))]) * effective_timer_seconds / 3600.0, 2)
            initial_billing_segments = [segment]
            duration = effective_minutes
        else:
            initial_billing_segments = [_new_fixed_segment(game_type, int(body.player_count or 2), duration, session_started_at, pricing)]
        if timer_mode is None:
            timer_mode = "countdown"
    developer_timing = await db.settings.find_one({"key": "developer_timing"}, {"_id": 0})
    developer_timing_value = (developer_timing or {}).get("value") or {}
    developer_access_allowed = await _developer_mode_is_allowed(user)
    test_time_multiplier = (
        int(developer_timing_value.get("multiplier", 1) or 1)
        if developer_access_allowed and developer_timing_value.get("enabled")
        else 1
    )
    table_qr_pin = f"{secrets.randbelow(10000):04d}"
    session_id_for_pin = str(uuid.uuid4())
    session = {
        "id": session_id_for_pin,
        "qr_pin_hash": hashlib.sha256(f"{session_id_for_pin}:{table_qr_pin}".encode("utf-8")).hexdigest(),
        "qr_pin_encrypted": _encrypt_qr_pin(table_qr_pin),
        "qr_pin_attempts": 0,
        "qr_pin_locked_until": None,
        "test_time_multiplier": test_time_multiplier,
        "test_time_accumulated_seconds": 0.0,
        "table_id": table["id"],
        "table_number": table["table_number"],
        "customer_name": (
            (body.customer_name or ", ".join(name for name in body.player_names if name))
            if body.billing_type == "membership"
            else (body.customer_name or ", ".join(name for name in body.player_names if name))
        ),
        "customer_phone": (body.customer_phone or "").strip(),
        "player_names": list(body.player_names or []),
        "notes": body.notes or "",
        "billing_type": body.billing_type,
        "membership_id": body.membership_id if body.billing_type == "membership" else None,
        "membership_game_id": managed_game.get("id") if membership and managed_game else None,
        "booking_id": linked_booking["id"] if linked_booking else None,
        "ps5_booking_id": linked_booking["id"] if linked_booking and game_type == "ps5" else None,
        "membership_plan": membership.get("plan") if membership else None,
        "membership_player_count": int(body.player_count or 1) if membership else None,
        "membership_extra_player_charge": membership_player_charge,
        "membership_usage_cursor": iso(now_utc()) if membership else None,
        "start_time": iso(session_started_at),
        "happy_hours": happy_hours_snapshot,
        "happy_hours_discount": 0.0,
        "end_time": None,
        "ps5_auto_end_at": iso(ps5_auto_end_at) if ps5_auto_end_at else None,
        "ps5_auto_end_booking_id": ps5_auto_end_booking_id,
        "ps5_auto_end_reason": "UPCOMING_RESERVATION" if ps5_auto_end_at else None,
        # Pause information
        "is_paused": False,
        "pause_started_at": None,
        "paused_seconds": 0,
        "pause_reason": None,
        "duration_minutes": duration if game_timer_enabled else 0,
        "rate_used": float((pricing["ps5"].get("hourly_rate") if pricing["ps5"].get("hourly_rate") is not None else table.get("hourly_rate", 0)) if game_type == "ps5" and body.billing_type == "normal" else table.get("hourly_rate", 0)),
        "game_type": game_type,
        "game_timer_enabled": game_timer_enabled,
        "player_count": int(body.player_count or (1 if game_type == "ps5" else 2)) if (managed_game or game_type in ("snooker", "mini_snooker", "ps5")) else None,
        "rd_selected": bool(body.rd_selected) if game_type in ("snooker", "mini_snooker") else False,
        "rd_amount": float(pricing["rd_price"]) if (game_type in ("snooker", "mini_snooker") and body.rd_selected) else 0.0,
        "pricing_snapshot": pricing,
        "game_billing_segments": initial_billing_segments,
        "timer_mode": timer_mode if game_timer_enabled else None,
        "timer_remaining_seconds": effective_timer_seconds if game_timer_enabled else 0,
        "timer_started_at": iso(session_started_at) if game_timer_enabled else None,
        "game_management_pricing": selected_managed_option if managed_game else None,
        "billing_mode": mode if managed_game else None,
        "timer_expired_at": None,
        "table_amount": float(membership_player_charge),
        "snacks": [],
        "snacks_amount": 0.0,
        "discount": 0.0,
        "tax_percent": 0.0,
        "tax_amount": 0.0,
        "grand_total": 0.0,
        "status": "active",
        "started_by": user["id"],
        "started_by_name": user.get("name", ""),
        "payment_method": None,
        "payment_notes": "",
    }
    # A replacement station must not have another reservation overlapping
    # the session's actual start and booked duration.
    if linked_booking and linked_booking.get("table_id") != table["id"]:
        reassignment_end = session_started_at + timedelta(
            minutes=max(1, int(linked_booking.get("duration_minutes") or duration or 60))
        )
        if not await _ps5_station_is_available(table["id"], session_started_at, reassignment_end):
            raise HTTPException(
                status_code=409,
                detail="The selected replacement station has an overlapping reservation. Choose another station.",
            )

    # Atomically reserve the table so only one request can start it.
    claim = await db.tables.update_one(
        {
            "id": body.table_id,
            "status": "available"
        },
        {
            "$set": {"status": "starting"}
        }
    )

    if claim.modified_count == 0:
        raise HTTPException(
            status_code=409,
            detail="Table is no longer available. Please refresh."
        )
    try:
        await db.sessions.insert_one(session.copy())
    except Exception:
        await db.tables.update_one(
            {
                "id": table["id"],
                "status": "starting"
            },
            {
                "$set": {"status": "available"}
            }
        )
        raise   

    if linked_booking:
        booking_result = await db.ps5_bookings.update_one(
            {"id": linked_booking["id"], "status": "confirmed"},
            {
                "$set": {
                    "status": "started",
                    "started_at": iso(now_utc()),
                    "session_id": session["id"],
                    "table_id": table["id"],
                    "table_number": table.get("table_number", ""),
                    "table_name": table.get("table_name", ""),
                }
            }
        )

        if booking_result.modified_count == 0:
            await db.sessions.delete_one({"id": session["id"]})

            await db.tables.update_one(
                {"id": table["id"], "status": "starting"},
                {"$set": {"status": "available"}}
            )

            raise HTTPException(
                status_code=409,
                detail="This booking was already started or changed. Please refresh."
            )
    table_result = await db.tables.update_one(
    {
        "id": table["id"],
        "status": "starting"
    },
    {
        "$set": {"status": "running"}
    }
)

    if table_result.modified_count == 0:
        await db.sessions.delete_one({"id": session["id"]})

        if linked_booking:
            await db.ps5_bookings.update_one(
                {
                    "id": linked_booking["id"],
                    "status": "started",
                    "session_id": session["id"]
                },
                {
                    "$set": {
                        "status": "confirmed",
                        "started_at": None,
                        "session_id": None
                    }
                }
            )

        raise HTTPException(
            status_code=409,
            detail="Table status changed while starting the session. Please refresh."
        )
    # Record the successful session start only after both the session and table
    # have been committed to their active states. Never include QR PIN material.
    try:
        await record_activity(
            user,
            action="session_started",
            category="sessions",
            description=(
                f"Started {game_type.replace('_', ' ').title()} on "
                f"Table {table.get('table_number', table.get('name', table['id']))}"
            ),
            details={
                "record_type": "session",
                "record_id": session["id"],
                "table_id": table["id"],
                "table_number": table.get("table_number"),
                "game_type": game_type,
                "customer_name": session.get("customer_name") or None,
                "player_names": session.get("player_names") or [],
                "player_count": session.get("player_count"),
                "billing_type": session.get("billing_type"),
                "booking_id": session.get("booking_id"),
                "started_at": session.get("start_time"),
                "new_values": {
                    "table_status": "running",
                    "session_status": "active",
                },
            },
        )
    except Exception as audit_error:
        # Do not turn a successful table start into an apparent failure (which
        # could cause a retry). The audit failure remains visible in server logs.
        print(f"[ACTIVITY_AUDIT_ERROR] session_started {session.get('id')}: {audit_error}")

    session.pop("_id", None)
    session.pop("qr_pin_hash", None)
    session.pop("qr_pin_attempts", None)
    session.pop("qr_pin_locked_until", None)
    session["table"] = table
    # The PIN is returned once to the authenticated staff member who starts
    # the session. It is never persisted in plaintext or exposed by QR status.
    if has_permission(user, "view_qr_pin"):
        session["qr_access_pin"] = table_qr_pin
    return session

@api.post("/sessions/{session_id}/timer/continue")
async def continue_game_timer(session_id: str, user=Depends(require_permission("sessions_resume"))):
    s = await db.sessions.find_one({"id": session_id}, {"_id": 0})
    if not s or s.get("status") != "active" or not s.get("game_timer_enabled"):
        raise HTTPException(status_code=400, detail="Active game timer session not found")
    s = await _sync_game_timer(s, now_utc())
    if s.get("timer_mode") != "awaiting_decision":
        raise HTTPException(status_code=409, detail="The current timer has not expired")
    if _game_type(s) in ("pool", "ps5"):
        raise HTTPException(status_code=400, detail="This game uses fixed timer extensions. Choose a new block or end the session.")
    now = now_utc()
    segments = list(s.get("game_billing_segments", []))
    pricing = s.get("pricing_snapshot") or await _get_game_pricing()
    game_type = _game_type(s)
    managed_game = await db.games.find_one(
        {"normalized_name": game_type.replace("_", " ").casefold(), "status": "active"},
        {"_id": 0},
    )
    managed_options = _enabled_game_options(managed_game, int(s.get("player_count") or 1)) if managed_game else []
    time_option = next((option for option in managed_options if option.get("type") == "time_based"), None)
    if managed_game and not time_option:
        raise HTTPException(status_code=400, detail="Continue Normally is not configured for this game and player count. Choose a fixed package instead.")
    if time_option:
        countup_segment = {
            "id": str(uuid.uuid4()), "kind": "countup", "elapsed_seconds": 0,
            "started_at": iso(now), "status": "active",
            "rate_per_minute": _game_time_rate(time_option),
            "billing_unit": time_option.get("billing_unit", "per_minute"),
            "configured_minute_rate": float(time_option.get("minute_rate", 0) or 0),
            "configured_hour_rate": float(time_option.get("hour_rate", 0) or 0),
        }
    else:
        countup_segment = {
            "id": str(uuid.uuid4()), "kind": "countup", "elapsed_seconds": 0,
            "started_at": iso(now), "status": "active",
            "rate_per_minute": float(pricing.get(game_type, {}).get("extra_minute", 5)),
        }
    segments.append(countup_segment)
    result = await db.sessions.update_one(
        {"id": session_id, "status": "active", "timer_mode": "awaiting_decision"},
        {
            "$push": {"game_billing_segments": segments[-1]},
            "$set": {"timer_mode": "countup", "timer_started_at": iso(now), "timer_remaining_seconds": 0, "timer_expired_at": None},
        },
    )
    if result.modified_count != 1:
        raise HTTPException(status_code=409, detail="Timer state changed. Refresh the session and try again.")
    await _record_endpoint_activity(user, "session.timer_continued", "sessions", "Continued game timer", locals())
    return await _session_with_details(await db.sessions.find_one({"id": session_id}, {"_id": 0}))


@api.post("/sessions/{session_id}/timer/extend")
async def extend_game_timer(session_id: str, body: TimerExtend, user=Depends(require_permission("sessions_extend"))):
    s = await db.sessions.find_one({"id": session_id}, {"_id": 0})
    if not s or s.get("status") != "active" or not s.get("game_timer_enabled"):
        raise HTTPException(status_code=400, detail="Active game timer session not found")
    s = await _sync_game_timer(s, now_utc())
    if s.get("timer_mode") != "awaiting_decision":
        raise HTTPException(status_code=409, detail="The current timer has not expired")
    duration = int(body.duration_minutes)
    game_type = _game_type(s)
    # Non-PS5 games use the active Game Management fixed-duration packages
    # validated below. Do not hardcode 30/60-minute limits here: clubs may
    # configure other durations (for example 90 or 120 minutes).
    if game_type == "ps5" and duration not in (30, 60, 90, 120):
        raise HTTPException(status_code=400, detail="PS5 extensions must be 30, 60, 90, or 120 minutes")
    now = now_utc()
    segments = list(s.get("game_billing_segments", []))
    pricing = s.get("pricing_snapshot") or await _get_game_pricing()
    extension_seconds = duration * 60
    delayed_setting = await db.settings.find_one({"key": "delayed_timer_extension"}, {"_id": 0})
    delayed_value = (delayed_setting or {}).get("value") or {}
    enabled_by_game = delayed_value.get("enabled_by_game")
    if isinstance(enabled_by_game, dict):
        game_setting_key = game_type.replace("_", " ").casefold()
        delayed_enabled = bool(enabled_by_game.get(game_setting_key, delayed_value.get("enabled", True)))
    else:
        # Backward compatibility for clubs that still have the former global setting.
        delayed_enabled = bool(delayed_value.get("enabled", True))
    elapsed_after_expiry = 0
    expiry_anchor = None
    if delayed_enabled and s.get("timer_expired_at"):
        try:
            expiry_anchor = datetime.fromisoformat(s["timer_expired_at"])
            elapsed_after_expiry = int(_dt_seconds_since(
                s["timer_expired_at"], now, s.get("test_time_multiplier", 1)
            ))
        except (TypeError, ValueError):
            expiry_anchor = None
            elapsed_after_expiry = 0
    extension_remaining_seconds = extension_seconds - elapsed_after_expiry
    if extension_remaining_seconds <= 0:
        raise HTTPException(status_code=409, detail="The selected extension duration has already elapsed. Choose a new duration or continue normally.")
    if game_type == "ps5" and s.get("ps5_auto_end_at"):
        cutoff = _ps5_parse_datetime(s["ps5_auto_end_at"])
        remaining_to_cutoff = int((cutoff - now).total_seconds())
        if remaining_to_cutoff <= 0:
            raise HTTPException(status_code=409, detail="The next reservation start time has been reached. This session will end automatically.")
        extension_seconds = min(extension_remaining_seconds, remaining_to_cutoff)
        extension_minutes = max(1, math.ceil(extension_seconds / 60))
        segment = _new_fixed_segment(game_type, int(s.get("player_count") or 1), extension_minutes, now, pricing)
        segment["duration_seconds"] = extension_seconds + elapsed_after_expiry
        segment["duration_minutes"] = max(1, math.ceil((extension_seconds + elapsed_after_expiry) / 60))
        segment["played_seconds"] = elapsed_after_expiry
        segment["amount"] = round(float(pricing["ps5"]["players"][str(int(s.get("player_count") or 1))]) * (extension_seconds + elapsed_after_expiry) / 3600.0, 2)
        segments.append(segment)
    else:
        managed_game = await db.games.find_one(
            {"normalized_name": game_type.replace("_", " ").casefold(), "status": "active"},
            {"_id": 0},
        )
        managed_options = _enabled_game_options(managed_game, int(s.get("player_count") or 1)) if managed_game else []
        managed_fixed = next((option for option in managed_options
                              if option.get("type") == "fixed_duration"
                              and int(option.get("duration_minutes") or 0) == duration), None)
        if managed_game:
            if not managed_fixed:
                raise HTTPException(status_code=400, detail="This fixed-duration package is not configured for the selected game and player count.")
            segment = {
                "id": str(uuid.uuid4()), "kind": "fixed",
                "duration_minutes": duration, "duration_seconds": extension_seconds,
                "played_seconds": elapsed_after_expiry, "amount": float(managed_fixed.get("price", 0) or 0),
                "rate_per_minute": 0, "started_at": iso(now), "status": "active",
            }
        else:
            segment = _new_fixed_segment(game_type, int(s.get("player_count") or 2), duration, now, pricing)
            segment["played_seconds"] = elapsed_after_expiry
        segments.append(segment)
    # Append atomically so a simultaneous timer sync/alert request cannot replace
    # earlier completed billing blocks with only the newest extension.
    new_segment = segments[-1]
    result = await db.sessions.update_one(
        {"id": session_id, "status": "active", "timer_mode": "awaiting_decision"},
        {
            "$push": {"game_billing_segments": new_segment},
            "$set": {
                "timer_mode": "countdown",
                "timer_remaining_seconds": extension_remaining_seconds if not (game_type == "ps5" and s.get("ps5_auto_end_at")) else extension_seconds,
                "timer_started_at": iso(now),
                "timer_expired_at": None,
            },
        },
    )
    if result.modified_count != 1:
        raise HTTPException(status_code=409, detail="Timer state changed. Refresh the session and try again.")
    await _record_endpoint_activity(user, "session.timer_extended", "sessions", "Extended game timer", locals())
    return await _session_with_details(await db.sessions.find_one({"id": session_id}, {"_id": 0}))


@api.post("/sessions/{session_id}/snacks")
async def add_snack_to_session(session_id: str, body: SnackOrderItem, user=Depends(require_permission("sessions_add_snacks"))):
    s = await db.sessions.find_one({"id": session_id}, {"_id": 0})
    if not s or s["status"] != "active":
        raise HTTPException(status_code=400, detail="Session is not active")
    snack = await db.snacks.find_one({"id": body.snack_id}, {"_id": 0})
    if not snack:
        raise HTTPException(status_code=404, detail="Snack not found")
    
    if body.quantity <= 0:
        raise HTTPException(status_code=400, detail="Quantity must be positive")
    stock = int(snack.get("stock_quantity", 0))

    if stock <= 0:
        raise HTTPException(
            status_code=400,
            detail="This item is out of stock"
        )

    if body.quantity > stock:
        raise HTTPException(
            status_code=400,
            detail=f"Only {stock} item(s) available"
        )
    fulfillment_type = snack.get("fulfillment_type", "instant")
    if fulfillment_type not in ("instant", "preparation"):
        fulfillment_type = "instant"
    # QR customer orders always require staff approval, including instant items.
    customer_order = user.get("id") == "table-customer"
    requires_approval = customer_order or fulfillment_type == "preparation"
    item = {
        "line_id": str(uuid.uuid4()),
        "snack_id": snack["id"],
        "name": snack["name"],
        "price": float(snack["price"]),
        "quantity": body.quantity,
        "subtotal": float(snack["price"]) * body.quantity,
        "added_at": iso(now_utc()),
        "fulfillment_type": fulfillment_type,
        "preparation_station": snack.get("preparation_station") or "Kitchen",
        "requested_by": user["id"],
        "requested_by_name": user.get("name", ""),
        "approval_status": "pending_approval" if requires_approval else "accepted",
        "prep_status": "awaiting_approval" if requires_approval else ("preparing" if fulfillment_type == "preparation" else "served"),
    }
    snacks = s.get("snacks", [])

    # Keep preparation items as separate lines so each kitchen ticket has
    # an independently trackable lifecycle. Instant items can still merge.
    existing = None if requires_approval or fulfillment_type == "preparation" else next(
        (snack_item for snack_item in snacks
         if snack_item.get("snack_id") == item["snack_id"]
         and snack_item.get("fulfillment_type", "instant") == "instant"),
        None
    )

    if existing:
        existing["quantity"] += item["quantity"]
        existing["subtotal"] = existing["quantity"] * existing["price"]
    else:
        snacks.append(item)
    snacks_amount = _session_snacks_billable_amount(snacks)
    # Deduct stock atomically before updating the session.
    stock_result = await db.snacks.update_one(
        {
            "id": snack["id"],
            "stock_quantity": {"$gte": body.quantity}
        },
        {
            "$inc": {"stock_quantity": -body.quantity}
        }
    )

    if stock_result.modified_count == 0:
        raise HTTPException(
            status_code=409,
            detail="Insufficient stock. Please refresh and try again."
        )

    # Update the session only after stock deduction succeeds.
    try:
        session_result = await db.sessions.update_one(
            {
                "id": session_id,
                "status": "active"
            },
            {
                "$set": {
                    "snacks": snacks,
                    "snacks_amount": snacks_amount
                }
            }
        )

        if session_result.modified_count == 0:
            raise HTTPException(
                status_code=409,
                detail="Session is no longer active. Please refresh."
            )

    except Exception:
        # Restore stock if the session update fails.
        await db.snacks.update_one(
            {"id": snack["id"]},
            {"$inc": {"stock_quantity": body.quantity}}
        )
        raise
    s["snacks_total"] = snacks_amount
    table_label = await _activity_table_label(s)
    await record_activity(user, "session.snack_added", "food", f'Added {body.quantity} × {snack["name"]} to {table_label}', {"record_type":"session", "record_id":session_id, "table_id":s.get("table_id"), "table_name": table_label, "snack_id":snack["id"], "item":item, "snacks_amount":snacks_amount})
    return s

@api.delete("/sessions/{session_id}/snacks/{index}")
async def remove_snack_from_session(
    session_id: str,
    index: int,
    user=Depends(require_permission("sessions_remove_snacks"))
):
    s = await db.sessions.find_one(
        {"id": session_id, "status": "active"},
        {"_id": 0}
    )

    if not s:
        raise HTTPException(
            status_code=400,
            detail="Session is not active"
        )

    snacks = s.get("snacks", [])

    if index < 0 or index >= len(snacks):
        raise HTTPException(
            status_code=404,
            detail="Item not found"
        )

    item = snacks[index]
    snack_id = item["snack_id"]

    # Remove one unit from the session cart.
    if item["quantity"] > 1:
        item["quantity"] -= 1
        item["subtotal"] = item["quantity"] * item["price"]
    else:
        snacks.pop(index)

    snacks_amount = _session_snacks_billable_amount(snacks)

    # Save the session first, only if it is still active
    result = await db.sessions.update_one(
        {
            "id": session_id,
            "status": "active"
        },
        {
            "$set": {
                "snacks": snacks,
                "snacks_amount": snacks_amount
            }
        }
    )

    if result.modified_count == 0:
        raise HTTPException(
            status_code=409,
            detail="Session changed. Please refresh and try again."
        )

    # Rejected items already restored their full reserved quantity at rejection.
    if item.get("approval_status") != "rejected":
        await db.snacks.update_one(
            {"id": snack_id},
            {"$inc": {"stock_quantity": 1}}
        )

    updated_session = await db.sessions.find_one(
        {"id": session_id},
        {"_id": 0}
    )

    await _session_with_details(updated_session)
    table_label = await _activity_table_label(s)
    await record_activity(user, "session.snack_removed", "food", f'Removed {item.get("name", "snack")} from {table_label}', {"record_type":"session", "record_id":session_id, "table_id":s.get("table_id"), "table_name": table_label, "snack_id":snack_id, "removed_item":item, "snacks_amount":snacks_amount})
    return updated_session

@api.post("/sessions/{session_id}/pause")
async def pause_session(
    session_id: str,
    reason: str = "MANUAL",
    user=Depends(require_permission("sessions_pause")),
):
    s = await db.sessions.find_one({"id": session_id}, {"_id": 0})

    if not s:
        raise HTTPException(status_code=404, detail="Session not found")

    if s.get("game_timer_enabled"):
        s = await _sync_game_timer(s, now_utc())

    if s["status"] != "active":
        raise HTTPException(status_code=400, detail="Session is not active")

    if s.get("is_paused"):
        raise HTTPException(
            status_code=400,
            detail="Session is already paused"
            )

    if reason not in ["MANUAL", "BILLING"]:
        raise HTTPException(
            status_code=400,
            detail="Invalid pause reason"
    )

    if s.get("billing_type") == "membership":
        s = await _settle_membership_usage(s, now_utc())
        if s.get("membership_exhausted"):
            raise HTTPException(status_code=409, detail="Membership daily allowance exhausted")

    pause_now = now_utc()
    timer_updates = _pause_game_timer(s, pause_now) if s.get("game_timer_enabled") else {}
    await db.sessions.update_one(
        {"id": session_id},
        {
            "$set": {
                "is_paused": True,
                "pause_started_at": iso(pause_now),
                "pause_reason": reason,
                **timer_updates,
            }
        },
    )

    s.update(timer_updates)
    s["is_paused"] = True
    s["pause_started_at"] = iso(pause_now)
    s["pause_reason"] = reason
    s["table"] = await db.tables.find_one(
        {"id": s["table_id"]},
        {"_id": 0}
    )
    await record_activity(user, "session.paused", "sessions", f'Paused session on table {s.get("table_number", s.get("table_id"))}', {
        "record_type": "session", "record_id": session_id, "table_id": s.get("table_id"),
        "old": {"is_paused": False}, "new": {"is_paused": True, "pause_reason": reason}
    })

    return s

@api.post("/sessions/{session_id}/resume")
async def resume_session(
    session_id: str,
    user=Depends(require_permission("sessions_resume")),
):
    s = await db.sessions.find_one({"id": session_id}, {"_id": 0})

    if not s:
        raise HTTPException(status_code=404, detail="Session not found")

    if s["status"] != "active":
        raise HTTPException(status_code=400, detail="Session is not active")

    if not s.get("is_paused"):
        raise HTTPException(status_code=400, detail="Session is not paused")
    if s.get("membership_exhausted"):
        raise HTTPException(status_code=409, detail="Membership allowance is exhausted. End this session or continue with normal billing.")
    if s.get("billing_type") == "membership":
        membership = await db.memberships.find_one({"id": s.get("membership_id")}, {"_id": 0})
        if not membership:
            raise HTTPException(status_code=409, detail="Membership record not found")
            
        state = await _membership_status(membership)
        if state["is_expired"] or state["remaining_seconds_today"] <= 0:
            raise HTTPException(status_code=409, detail="Membership has no remaining time today")

    pause_started_at = datetime.fromisoformat(s["pause_started_at"])
    paused_seconds = s.get("paused_seconds", 0)

    paused_seconds += (now_utc() - pause_started_at).total_seconds()

    resume_now = now_utc()
    timer_updates = _resume_game_timer(s, resume_now) if s.get("game_timer_enabled") else {}
    await db.sessions.update_one(
        {"id": session_id},
        {
            "$set": {
                "is_paused": False,
                "pause_started_at": None,
                "paused_seconds": paused_seconds,
                "pause_reason": None,
                **timer_updates,
                **({"membership_usage_cursor": iso(resume_now)} if s.get("billing_type") == "membership" else {}),
            }
        },
    )

    s["is_paused"] = False
    s["pause_started_at"] = None
    s["paused_seconds"] = paused_seconds
    s["pause_reason"] = None
    s.update(timer_updates)
    s["table"] = await db.tables.find_one(
        {"id": s["table_id"]},
        {"_id": 0}
    )
    await record_activity(user, "session.resumed", "sessions", f'Resumed session on table {s.get("table_number", s.get("table_id"))}', {
        "record_type": "session", "record_id": session_id, "table_id": s.get("table_id"),
        "old": {"is_paused": True}, "new": {"is_paused": False}
    })

    return s

@api.post("/sessions/{session_id}/finalize-preview")
async def finalize_preview(session_id: str, user=Depends(require_permission("sessions_end"))):
    """Build a fresh, session-level billing snapshot without persisting a freeze."""
    s = await db.sessions.find_one({"id": session_id}, {"_id": 0})
    if not s or s["status"] != "active":
        raise HTTPException(status_code=400, detail="Session is not active")

    now = now_utc()
    if s.get("game_timer_enabled"):
        s = await _sync_game_timer(s, now)
    if s.get("billing_type") == "membership" and not s.get("is_paused"):
        s = await _settle_membership_usage(s, now)

    end = now
    start = datetime.fromisoformat(s["start_time"])
    paused_seconds = float(s.get("paused_seconds", 0) or 0)
    if s.get("is_paused") and s.get("pause_started_at"):
        paused_seconds += max(
            0,
            (end - datetime.fromisoformat(s["pause_started_at"])).total_seconds(),
        )

    duration_seconds = _session_billable_elapsed_seconds(s, end)
    duration_minutes = int(duration_seconds / 60)
    rate = float(s.get("rate_used", 0))

    timer_summary = None
    if s.get("game_timer_enabled"):
        timer_summary = _game_timer_segment_summary(s, end)
        duration_seconds = timer_summary["duration_seconds"]
        duration_minutes = timer_summary["duration_minutes"]
        table_amount = timer_summary["table_amount"]
    elif s.get("billing_type") == "membership":
        table_amount = float(s.get("membership_extra_player_charge", 0))
    else:
        table_amount = round((duration_seconds / 3600.0) * rate, 2)

    snacks_amount = _session_snacks_billable_amount(s.get("snacks", []))
    rd_amount = (
        round(float(s.get("rd_amount") or 0), 2)
        if s.get("rd_selected") and _game_type(s) in ("snooker", "mini_snooker")
        else 0.0
    )
    rd_additional = 0.0 if s.get("game_timer_enabled") else rd_amount
    grand_total_exact = round(table_amount + rd_additional + snacks_amount, 2)
    grand_total = int(round(grand_total_exact))

    await _session_with_details(s)
    return {
        **s,
        "freeze_snapshot": {
            "end_time": iso(end),
            "duration_seconds": int(duration_seconds),
            "duration_minutes": duration_minutes,
            "table_amount": table_amount,
            "rd_amount": rd_amount,
            "snacks_amount": snacks_amount,
            "grand_total_exact": grand_total_exact,
            "grand_total": grand_total,
            "billing_segments": (timer_summary or {}).get("segments", []),
        },
    }

@api.post("/sessions/{session_id}/end")
async def end_session(session_id: str, body: SessionEnd, user=Depends(require_permission("sessions_end"))):
    s = await db.sessions.find_one({"id": session_id}, {"_id": 0})
    if not s:
        raise HTTPException(status_code=404, detail="Session not found")

    if s.get("status") != "active":
        raise HTTPException(status_code=400, detail="Session is not active")
    automatic_end = bool(body.automatic_end and s.get("game_type") == "ps5" and s.get("ps5_auto_end_at"))
    end = _ps5_parse_datetime(s["ps5_auto_end_at"]) if automatic_end else now_utc()
    if automatic_end and end > now_utc():
        raise HTTPException(status_code=409, detail="PS5 reservation cutoff has not been reached yet")
    if s.get("game_timer_enabled"):
        s = await _sync_game_timer(s, end)
    if s.get("billing_type") == "membership" and not s.get("is_paused"):
        s = await _settle_membership_usage(s, end)

    # Use the exact reservation cutoff timestamp even if the worker wakes late.
    start_dt = datetime.fromisoformat(s["start_time"])

    paused_seconds = float(s.get("paused_seconds", 0))

    if s.get("is_paused") and s.get("pause_started_at"):
        pause_started = datetime.fromisoformat(
            s["pause_started_at"]
        )
        paused_seconds += max(
            0,
            (end - pause_started).total_seconds()
        )

    duration_seconds = _session_billable_elapsed_seconds(s, end)

    duration_minutes = int(duration_seconds / 60)
    rate = float(s.get("rate_used", 0))

    # Calculate table amount using the same billing logic as finalize-preview.
    timer_summary = None
    if s.get("game_timer_enabled"):
        timer_summary = _game_timer_segment_summary(s, end)
        duration_seconds = timer_summary["duration_seconds"]
        duration_minutes = timer_summary["duration_minutes"]
        table_amount = timer_summary["table_amount"]

    elif s.get("billing_type") == "membership":
        table_amount = float(s.get("membership_extra_player_charge", 0))

    else:
        table_amount = round(
            (duration_seconds / 3600.0) * rate, 2
        )

    payment_method = "credit" if automatic_end else (body.payment_method or "cash").lower()
    if payment_method not in PAYMENT_METHODS:
        raise HTTPException(status_code=400, detail=f"Invalid payment_method. Allowed: {', '.join(PAYMENT_METHODS)}")
    # Use freeze_snapshot from the modal if provided; otherwise compute fresh from now.

    snacks_amount = _session_snacks_billable_amount(s.get("snacks", []))
    
    rd_amount = (
        round(float(s.get("rd_amount") or 0), 2)
        if s.get("rd_selected") and _game_type(s) in ("snooker", "mini_snooker")
        else 0.0
    )

    rd_additional = 0.0 if s.get("game_timer_enabled") else rd_amount

    gross_subtotal = (
        table_amount + rd_additional + snacks_amount
    )

    manual_discount = float(body.discount or 0)
    happy_hours_discount = 0.0
    happy_hours_snapshot = dict(s.get("happy_hours") or {})
    if happy_hours_snapshot.get("applied"):
        if happy_hours_snapshot.get("discount_type") == "percent":
            happy_hours_discount = round(table_amount * float(happy_hours_snapshot.get("discount_value") or 0) / 100, 2)
        else:
            happy_hours_discount = min(table_amount, round(float(happy_hours_snapshot.get("discount_value") or 0), 2))
    discount = round(happy_hours_discount + manual_discount, 2)
    tax_percent = float(body.tax_percent or 0)

    # Validate the combined discount against the complete bill subtotal.
    if not 0 <= discount <= gross_subtotal:
        raise HTTPException(
            status_code=400,
            detail="Invalid discount amount"
        )

    # Validate tax
    if not 0 <= tax_percent <= 100:
        raise HTTPException(
            status_code=400,
            detail="Invalid tax percentage"
        )

    subtotal = gross_subtotal - discount

    tax_amount = round(
        subtotal * tax_percent / 100,
        2
    )

    grand_total_exact = round(subtotal + tax_amount, 2)
    grand_total = int(round(grand_total_exact))  # nearest whole rupee — frozen
    invoice_no = await _generate_invoice_no()

    # Auto-ended sessions are invoiced as credit/outstanding, never as collected cash.
    split_payments = []
    if automatic_end:
        split_payments = [{"method": "credit", "amount": grand_total}] if grand_total > 0 else []
    elif body.payments:
        for p in body.payments:
            m = (p.get("method") or "").lower()
            amt = float(p.get("amount") or 0)
            if m not in PAYMENT_METHODS:
                raise HTTPException(status_code=400, detail=f"Invalid payment method '{m}'")
            if amt > 0:
                split_payments.append({"method": m, "amount": round(amt, 2)})
    if not split_payments and not automatic_end:
        split_payments = [{"method": payment_method, "amount": grand_total}]
    total_paid = round(sum(p["amount"] for p in split_payments), 2)
    if not automatic_end and abs(total_paid - grand_total) > 0.5:
        raise HTTPException(status_code=400, detail=f"Payments ({total_paid}) don't match total ({grand_total})")
    primary_method = "credit" if automatic_end else (split_payments[0]["method"] if len(split_payments) == 1 else "split")

    update = {
        "end_time": iso(end),
        "duration_minutes": duration_minutes,
        "duration_seconds": int(duration_seconds),
        "table_amount": table_amount,
        "billed_timer_segments": (timer_summary or {}).get("segments", []),
        "rd_amount": rd_amount,
        "discount": discount,
        "manual_discount": manual_discount,
        "happy_hours_discount": happy_hours_discount,
        "happy_hours": {**happy_hours_snapshot, "discount_amount": happy_hours_discount},
        "tax_percent": tax_percent,
        "tax_amount": tax_amount,
        "grand_total": grand_total,
        "grand_total_exact": grand_total_exact,
        "status": "completed",
        "rd_selected": bool(s.get("rd_selected")),
        "invoice_no": invoice_no,
        "ended_at": iso(end),
        "payment_method": primary_method,
        "payments": split_payments,
        "payment_notes": ("Automatically ended at the next PS5 reservation start time. Payment pending as credit." if automatic_end else (body.payment_notes or "")),
        "automatic_end_reason": "UPCOMING_RESERVATION" if automatic_end else None,
        "ended_by": user["id"],
        "ended_by_name": user.get("name", ""),
    }
    payment_docs = [
    {
        "id": str(uuid.uuid4()),
        "session_id": session_id,
        "invoice_no": invoice_no,
        "amount": p["amount"],
        "method": p["method"],
        "notes": body.payment_notes or "",
        "table_number": s["table_number"],
        "customer_name": s.get("customer_name") or "",
        "created_at": iso(end),
    }
    for p in split_payments
    ]

    # Finalize exactly once. The conditional active->completed transition is
    # the checkout gate; invoice/payment/table writes commit in the same
    # transaction so concurrent requests cannot create duplicate financial rows.
    for attempt in range(3):
        try:
            async with await client.start_session() as mongo_session:
                async with mongo_session.start_transaction():
                    finalized = await db.sessions.update_one(
                        {"id": session_id, "status": "active"},
                        {"$set": update},
                        session=mongo_session,
                    )
                    if finalized.modified_count != 1:
                        raise HTTPException(
                            status_code=409,
                            detail="Session was already finalized by another request",
                        )

                    await db.tables.update_one(
                        {"id": s["table_id"]},
                        {"$set": {"status": "available"}},
                        session=mongo_session,
                    )
                    for payment in payment_docs:
                        await db.payments.insert_one(payment, session=mongo_session)

                    completed_booking_id = s.get("booking_id") or s.get("ps5_booking_id")
                    if completed_booking_id:
                        await db.ps5_bookings.update_one(
                            {"id": completed_booking_id, "status": "started"},
                            {"$set": {"status": "completed", "completed_at": iso(end)}},
                            session=mongo_session,
                        )
            break
        except HTTPException:
            raise
        except Exception as exc:
            retryable = (
                (hasattr(exc, "has_error_label") and (
                    exc.has_error_label("TransientTransactionError")
                    or exc.has_error_label("UnknownTransactionCommitResult")
                ))
                or getattr(exc, "code", None) in (112, 251)
            )
            if retryable and attempt < 2:
                continue
            if retryable:
                raise HTTPException(
                    status_code=409,
                    detail="Session checkout conflicted with another request. Refresh and verify the invoice.",
                ) from exc
            raise
    s = await db.sessions.find_one(
        {"id": session_id},
        {"_id": 0}
    )
    # Atomic marker guarantees the realtime event is broadcast once even if
    # the end request is retried or two staff devices submit close together.
    alert_marker = await db.sessions.update_one(
        {"id": session_id, "status": "completed", "session_ended_alert_sent": {"$ne": True}},
        {"$set": {"session_ended_alert_sent": True}},
    )
    if alert_marker.modified_count:
        s["session_ended_alert_sent"] = True
        await _send_session_ended_alert(s)
    await _session_with_details(s)
    await record_activity(user, "session.ended", "billing", f'Ended session on table {s.get("table_number", s.get("table_id"))} — invoice {s.get("invoice_no") or "created"} — {float(s.get("grand_total", 0) or 0):.2f}', {
        "record_type": "session", "record_id": session_id, "table_id": s.get("table_id"),
        "table_number": s.get("table_number"), "invoice_no": s.get("invoice_no"),
        "old": {"status": "active"}, "new": {
            "status": "completed", "duration_minutes": s.get("duration_minutes"),
            "table_amount": s.get("table_amount"), "snacks_amount": s.get("snacks_amount"),
            "discount": s.get("discount"), "tax_amount": s.get("tax_amount"),
            "grand_total": s.get("grand_total"), "payment_method": s.get("payment_method"),
            "payments": s.get("payments", [])
        }
    })
    return s

# ---- Digital Khata / Customer Credit Management ----
class CustomerCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    mobile: str = Field(min_length=10, max_length=10, pattern=r"^[6-9][0-9]{9}$")
    initial_amount: float = Field(default=0, ge=0, le=100000000)
    initial_balance_type: Literal["advance", "outstanding"] = "advance"
    initial_method: Literal["cash", "upi", "card", "bank"] = "cash"

class CustomerUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=120)
    mobile: Optional[str] = Field(default=None, max_length=20)
    status: Optional[Literal["active", "inactive"]] = None

class CustomerPaymentCreate(BaseModel):
    amount: float = Field(gt=0)
    method: Literal["cash", "upi", "card", "bank"] = "cash"
    notes: Optional[str] = ""
    idempotency_key: str = Field(min_length=8, max_length=100)

class EndSessionToCredit(BaseModel):
    customer_id: str
    discount: float = Field(default=0, ge=0)
    tax_percent: float = Field(default=0, ge=0, le=100)
    payment_received: float = Field(default=0, ge=0)
    payment_method: Literal["cash", "upi", "card", "bank"] = "cash"
    payment_notes: Optional[str] = ""
    freeze_snapshot: Optional[FreezeSnapshot] = None
    idempotency_key: str = Field(min_length=8, max_length=100)


def _money_to_paise(value) -> int:
    return int(round(float(value or 0) * 100))


def _paise_to_money(value) -> float:
    return round(int(value or 0) / 100, 2)


def _khata_ref(prefix="KHT"):
    return f"{prefix}-{local_now().strftime('%Y%m%d')}-{uuid.uuid4().hex[:8].upper()}"


async def _khata_customer_or_404(customer_id, mongo_session=None):
    customer = await db.customers.find_one({"id": customer_id}, {"_id": 0}, session=mongo_session)
    if not customer:
        raise HTTPException(status_code=404, detail="Customer not found")
    return customer


async def _khata_refresh_account(customer_id, mongo_session=None):
    invoices = db.customer_credit_invoices.find({"customer_id": customer_id}, {"_id": 0}, session=mongo_session)
    outstanding_paise = 0
    lifetime_credit_paise = 0
    invoice_count = 0
    async for invoice in invoices:
        outstanding_paise += int(invoice.get("remaining_paise", invoice.get("amount_paise", 0)) or 0)
        lifetime_credit_paise += int(invoice.get("amount_paise", 0) or 0)
        invoice_count += 1

    ledger = db.customer_ledger.find({"customer_id": customer_id}, {"_id": 0}, session=mongo_session)
    advance_created = 0
    advance_applied = 0
    lifetime_payments = 0
    last_payment_at = None
    last_transaction_at = None
    async for entry in ledger:
        kind = entry.get("type")
        if kind == "advance_created":
            advance_created += int(entry.get("amount_paise", 0) or 0)
        elif kind == "advance_applied":
            advance_applied += int(entry.get("amount_paise", 0) or 0)
        elif kind == "payment_received":
            lifetime_payments += int(entry.get("amount_paise", 0) or 0)
            if not last_payment_at or entry.get("created_at", "") > last_payment_at:
                last_payment_at = entry.get("created_at")
        if not last_transaction_at or entry.get("created_at", "") > last_transaction_at:
            last_transaction_at = entry.get("created_at")

    advance_paise = max(0, advance_created - advance_applied)
    update = {
        "outstanding_paise": max(0, outstanding_paise),
        "advance_paise": advance_paise,
        "lifetime_credit_paise": lifetime_credit_paise,
        "lifetime_payments_paise": lifetime_payments,
        "last_payment_at": last_payment_at,
        "last_transaction_at": last_transaction_at,
        "updated_at": iso(now_utc()),
    }
    await db.customers.update_one({"id": customer_id}, {"$set": update}, session=mongo_session)
    return update


async def _khata_apply_existing_advance_to_invoice(
    customer_id: str,
    invoice_id: str,
    user: dict,
    mongo_session,
    source_type: str,
    created_at=None,
):
    """Apply available customer advance to a newly-created credit invoice."""
    account = await _khata_refresh_account(customer_id, mongo_session)
    advance_available = int(account.get("advance_paise", 0) or 0)
    if advance_available <= 0:
        return 0

    invoice = await db.customer_credit_invoices.find_one(
        {"id": invoice_id, "customer_id": customer_id},
        {"_id": 0},
        session=mongo_session,
    )
    if not invoice:
        raise HTTPException(status_code=404, detail="Credit invoice not found")

    invoice_due = int(invoice.get("remaining_paise", invoice.get("amount_paise", 0)) or 0)
    applied_paise = min(advance_available, invoice_due)
    if applied_paise <= 0:
        return 0

    remaining_paise = invoice_due - applied_paise
    await db.customer_credit_invoices.update_one(
        {"id": invoice_id, "customer_id": customer_id},
        {"$set": {
            "remaining_paise": remaining_paise,
            "status": "settled" if remaining_paise == 0 else "partial",
            "advance_applied_paise": int(invoice.get("advance_applied_paise", 0) or 0) + applied_paise,
        }},
        session=mongo_session,
    )

    now_iso = iso(created_at or now_utc())
    await db.customer_ledger.insert_one({
        "id": str(uuid.uuid4()),
        "transaction_id": _khata_ref("ADV"),
        "customer_id": customer_id,
        "type": "advance_applied",
        "amount_paise": applied_paise,
        "invoice_id": invoice_id,
        "credit_reference": invoice.get("credit_reference"),
        "source_type": source_type,
        "created_at": now_iso,
        "created_by": user.get("id"),
        "created_by_name": user.get("name", ""),
    }, session=mongo_session)

    await db.customer_ledger.update_one(
        {"invoice_id": invoice_id, "type": "credit_add"},
        {"$inc": {"advance_applied_paise": applied_paise}},
        session=mongo_session,
    )
    return applied_paise


async def _khata_apply_payment(customer_id, amount_paise, method, notes, user, mongo_session,
                               current_invoice_id=None, idempotency_key=None, created_at=None, session_id=None, sequence=1):
    """Allocate payment to today's invoice first, then oldest debt; excess is advance."""
    amount_paise = int(amount_paise)
    remaining = amount_paise
    allocations = []
    before_rows = await db.customer_credit_invoices.find(
        {"customer_id": customer_id, "remaining_paise": {"$gt": 0}},
        {"_id": 0, "remaining_paise": 1}, session=mongo_session,
    ).to_list(10000)
    outstanding_before_paise = sum(int(row.get("remaining_paise", 0) or 0) for row in before_rows)
    query = {"customer_id": customer_id, "remaining_paise": {"$gt": 0}}
    invoices = []
    cursor = db.customer_credit_invoices.find(query, {"_id": 0}, session=mongo_session).sort("created_at", 1)
    async for invoice in cursor:
        invoices.append(invoice)
    if current_invoice_id:
        invoices.sort(key=lambda item: (0 if item.get("id") == current_invoice_id else 1, item.get("created_at", "")))

    for invoice in invoices:
        if remaining <= 0:
            break
        due = int(invoice.get("remaining_paise", 0) or 0)
        allocated = min(due, remaining)
        if allocated <= 0:
            continue
        new_due = due - allocated
        await db.customer_credit_invoices.update_one(
            {"id": invoice["id"], "remaining_paise": due},
            {"$set": {"remaining_paise": new_due, "status": "settled" if new_due == 0 else "partial"}},
            session=mongo_session,
        )
        allocations.append({"invoice_id": invoice["id"], "credit_reference": invoice.get("credit_reference"), "amount_paise": allocated})
        remaining -= allocated

    now_iso = iso(created_at or now_utc())
    payment_id = str(uuid.uuid4())
    payment_entry = {
        "id": payment_id,
        "transaction_id": _khata_ref("PAY"),
        "customer_id": customer_id,
        "type": "payment_received",
        "amount_paise": amount_paise,
        "outstanding_before_paise": outstanding_before_paise,
        "method": method,
        "notes": notes or "",
        "allocations": allocations,
        # Keep the full amount in payment_received. These fields only explain
        # how that same payment was allocated; advance is not another payment.
        "applied_paise": amount_paise - remaining,
        "advance_created_paise": remaining,
        "idempotency_key": idempotency_key,
        "session_id": session_id,
        "sequence": sequence,
        "created_at": now_iso,
        "created_by": user.get("id"),
        "created_by_name": user.get("name", ""),
    }
    await db.customer_ledger.insert_one(payment_entry, session=mongo_session)
    # PyMongo/Motor adds the inserted MongoDB _id to the same dict.
    # Remove it before returning this object through FastAPI JSON serialization.
    payment_entry.pop("_id", None)
    customer_doc = await db.customers.find_one({"id": customer_id}, {"_id": 0, "name": 1}, session=mongo_session)
    await db.payments.insert_one({
        "id": payment_id,
        "source_type": "customer_credit_payment",
        "source_id": payment_id,
        "customer_credit_transaction_id": payment_entry["transaction_id"],
        "session_id": session_id,
        "invoice_no": payment_entry["transaction_id"],
        "amount": _paise_to_money(amount_paise),
        "method": method,
        "notes": notes or "",
        "table_number": "Customer Khata",
        "customer_name": (customer_doc or {}).get("name", ""),
        "created_at": now_iso,
    }, session=mongo_session)
    if remaining > 0:
        await db.customer_ledger.insert_one({
            "id": str(uuid.uuid4()),
            "transaction_id": _khata_ref("ADV"),
            "customer_id": customer_id,
            "type": "advance_created",
            "amount_paise": remaining,
            "payment_id": payment_id,
            "method": method,
            "created_at": now_iso,
            "sequence": sequence + 1,
            "created_by": user.get("id"),
            "created_by_name": user.get("name", ""),
        }, session=mongo_session)
    return payment_entry


@api.get("/credit/overview")
async def khata_overview(user=Depends(require_module_permission("view_credit", "credit_management"))):
    customers = db.customers.find({"status": {"$ne": "deleted"}}, {"_id": 0})
    total_outstanding = total_advance = outstanding_customers = 0
    async for customer in customers:
        # Net each customer's account independently. Never offset one
        # customer's advance against another customer's dues.
        gross_due = int(customer.get("outstanding_paise", 0) or 0)
        available_advance = int(customer.get("advance_paise", 0) or 0)
        net_balance = gross_due - available_advance
        if net_balance > 0:
            total_outstanding += net_balance
            outstanding_customers += 1
        elif net_balance < 0:
            total_advance += abs(net_balance)

    today_start, tomorrow_start = local_day_range()
    today_start_iso, tomorrow_start_iso = iso(today_start), iso(tomorrow_start)
    today_credit = await db.customer_ledger.aggregate([
        {"$match": {"type": "credit_add", "created_at": {"$gte": today_start_iso, "$lt": tomorrow_start_iso}}},
        {"$group": {"_id": None, "total": {"$sum": "$amount_paise"}}},
    ]).to_list(1)
    today_payments = await db.customer_ledger.aggregate([
        {"$match": {"type": "payment_received", "created_at": {"$gte": today_start_iso, "$lt": tomorrow_start_iso}}},
        {"$group": {"_id": None, "total": {"$sum": "$amount_paise"}}},
    ]).to_list(1)
    month_start_local = local_now().replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    month_start = iso(month_start_local.astimezone(timezone.utc))
    month_credit = await db.customer_ledger.aggregate([
        {"$match": {"type": "credit_add", "created_at": {"$gte": month_start}}},
        {"$group": {"_id": None, "total": {"$sum": "$amount_paise"}}},
    ]).to_list(1)
    month_payments = await db.customer_ledger.aggregate([
        {"$match": {"type": "payment_received", "created_at": {"$gte": month_start}}},
        {"$group": {"_id": None, "total": {"$sum": "$amount_paise"}}},
    ]).to_list(1)
    # Show a payment once in the overview. Advance created/applied entries are
    # allocation details of that payment, not additional money received.
    recent = await db.customer_ledger.find(
        {"type": {"$nin": ["advance_created", "advance_applied"]}},
        {"_id": 0},
    ).sort("created_at", -1).limit(8).to_list(8)
    customer_ids = list({entry.get("customer_id") for entry in recent if entry.get("customer_id")})
    customer_docs = await db.customers.find({"id": {"$in": customer_ids}}, {"_id": 0, "id": 1, "name": 1, "mobile": 1}).to_list(len(customer_ids)) if customer_ids else []
    customer_map = {c["id"]: c for c in customer_docs}
    for entry in recent:
        entry["customer"] = customer_map.get(entry.get("customer_id"), {})
        if not has_permission(user, "view_customer_sensitive_data"):
            entry["customer"].pop("mobile", None)
        entry["amount"] = _paise_to_money(entry.get("amount_paise", 0))
        if entry.get("type") == "payment_received":
            advance_added_paise = int(entry.get("advance_created_paise", 0) or 0)
            applied_paise = int(entry.get("applied_paise", int(entry.get("amount_paise", 0) or 0) - advance_added_paise) or 0)
            entry["applied_amount"] = _paise_to_money(applied_paise)
            entry["advance_added"] = _paise_to_money(advance_added_paise)
    return {
        # One net balance per customer; these totals never cross-offset customers.
        "total_outstanding": _paise_to_money(total_outstanding),
        "gross_outstanding": _paise_to_money(total_outstanding),
        "total_advance": _paise_to_money(total_advance),
        "net_outstanding": _paise_to_money(total_outstanding),
        "outstanding_customers": outstanding_customers,
        "customer_count": await db.customers.count_documents({"status": {"$ne": "deleted"}}),
        "credit_added_today": _paise_to_money((today_credit[0] if today_credit else {}).get("total", 0)),
        "payments_received_today": _paise_to_money((today_payments[0] if today_payments else {}).get("total", 0)),
        "credit_added_month": _paise_to_money((month_credit[0] if month_credit else {}).get("total", 0)),
        "payments_received_month": _paise_to_money((month_payments[0] if month_payments else {}).get("total", 0)),
        "recent_transactions": recent,
    }


@api.get("/credit/customers")
async def khata_list_customers(search: str = Query(default="", max_length=100), limit: int = Query(default=100, ge=1, le=250), user=Depends(require_module_permission("view_credit", "credit_management"))):
    query = {"status": {"$ne": "deleted"}}
    if search.strip():
        import re
        escaped = re.escape(search.strip())
        query["$or"] = [{"name": {"$regex": escaped, "$options": "i"}}, {"mobile": {"$regex": escaped, "$options": "i"}}, {"customer_code": {"$regex": escaped, "$options": "i"}}]
    rows = await db.customers.find(query, {"_id": 0}).sort("name", 1).limit(limit).to_list(limit)
    for row in rows:
        if not has_permission(user, "view_customer_sensitive_data"):
            row["mobile"] = None
            row["email"] = None
            row["address"] = None
        due_paise = int(row.get("outstanding_paise", 0) or 0)
        advance_paise = int(row.get("advance_paise", 0) or 0)
        net_paise = due_paise - advance_paise
        row["balance"] = _paise_to_money(abs(net_paise))
        row["balance_type"] = "outstanding" if net_paise > 0 else "advance" if net_paise < 0 else "clear"
        # Keep these internal-compatible fields for existing flows; UI should
        # display only balance/balance_type.
        row["outstanding"] = _paise_to_money(due_paise)
        row["advance"] = _paise_to_money(advance_paise)
        row["lifetime_credit"] = _paise_to_money(row.get("lifetime_credit_paise", 0))
        row["lifetime_payments"] = _paise_to_money(row.get("lifetime_payments_paise", 0))
    return rows


CREDIT_CUSTOMER_EXPORT_FIELDS = {
    "name": ("Customer Name", lambda row: row.get("name", "")),
    "mobile": ("Mobile Number", lambda row: row.get("mobile", "")),
    "customer_code": ("Customer ID", lambda row: row.get("customer_code", "")),
    "balance": ("Net Balance", lambda row: row.get("balance", 0)),
    "balance_type": ("Balance Type", lambda row: row.get("balance_type", "clear").title()),
    "outstanding": ("Outstanding Due", lambda row: row.get("outstanding", 0)),
    "advance": ("Available Advance", lambda row: row.get("advance", 0)),
    "created_at": ("Created Date", lambda row: row.get("created_at", "")),
    "lifetime_credit": ("Lifetime Credit", lambda row: row.get("lifetime_credit", 0)),
    "lifetime_payments": ("Lifetime Payments", lambda row: row.get("lifetime_payments", 0)),
}


def _credit_customer_rows_for_sheet(rows, fields):
    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "Customers"
    sheet.append([CREDIT_CUSTOMER_EXPORT_FIELDS[field][0] for field in fields])
    for cell in sheet[1]:
        cell.font = Font(bold=True, color="FFFFFF")
        cell.fill = PatternFill("solid", fgColor="166534")
        cell.alignment = Alignment(vertical="center")
    for row in rows:
        sheet.append([CREDIT_CUSTOMER_EXPORT_FIELDS[field][1](row) for field in fields])
    sheet.freeze_panes = "A2"
    sheet.auto_filter.ref = sheet.dimensions
    for column in sheet.columns:
        letter = column[0].column_letter
        width = min(max(max(len(str(cell.value or "")) for cell in column) + 2, 14), 32)
        sheet.column_dimensions[letter].width = width
    output = io.BytesIO()
    workbook.save(output)
    return output.getvalue()


@api.get("/credit/customers/export")
async def khata_export_customers(
    fields: str = Query(default="name,mobile,customer_code,balance"),
    search: str = Query(default="", max_length=100),
    user=Depends(require_module_permission("credit_export", "credit_management")),
):
    selected = list(dict.fromkeys(part.strip() for part in fields.split(",") if part.strip()))
    if not selected or any(field not in CREDIT_CUSTOMER_EXPORT_FIELDS for field in selected):
        raise HTTPException(status_code=400, detail="Select at least one valid export column.")
    query = {"status": {"$ne": "deleted"}}
    if search.strip():
        escaped = re.escape(search.strip())
        query["$or"] = [
            {"name": {"$regex": escaped, "$options": "i"}},
            {"mobile": {"$regex": escaped, "$options": "i"}},
            {"customer_code": {"$regex": escaped, "$options": "i"}},
        ]
    rows = await db.customers.find(query, {"_id": 0}).sort("name", 1).to_list(None)
    for row in rows:
        due = int(row.get("outstanding_paise", 0) or 0)
        advance = int(row.get("advance_paise", 0) or 0)
        net = due - advance
        row["balance"] = _paise_to_money(abs(net))
        row["balance_type"] = "outstanding" if net > 0 else "advance" if net < 0 else "clear"
        row["outstanding"] = _paise_to_money(due)
        row["advance"] = _paise_to_money(advance)
        row["lifetime_credit"] = _paise_to_money(row.get("lifetime_credit_paise", 0))
        row["lifetime_payments"] = _paise_to_money(row.get("lifetime_payments_paise", 0))
    content = _credit_customer_rows_for_sheet(rows, selected)
    filename = f"cueops-customers-{local_now().strftime('%Y%m%d-%H%M%S')}.xlsx"
    return Response(
        content=content,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@api.get("/credit/customers/import-template")
async def khata_customer_import_template(
    user=Depends(require_module_permission("credit_import", "credit_management")),
):
    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "Customers"
    sheet.append(["Customer Name", "Mobile Number", "Balance Type", "Amount"])
    sheet.freeze_panes = "A2"
    sheet.auto_filter.ref = "A1:D1"

    for cell in sheet[1]:
        cell.font = Font(bold=True, color="FFFFFF")
        cell.fill = PatternFill("solid", fgColor="166534")
        cell.alignment = Alignment(horizontal="center")

    sheet.column_dimensions["A"].width = 28
    sheet.column_dimensions["B"].width = 20
    sheet.column_dimensions["C"].width = 20
    sheet.column_dimensions["D"].width = 16

    # Preserve phone numbers as text and format amounts as INR.
    for row in range(2, 5002):
        sheet.cell(row=row, column=2).number_format = "@"
        sheet.cell(row=row, column=4).number_format = '₹#,##0.00'

    from openpyxl.worksheet.datavalidation import DataValidation
    balance_type_validation = DataValidation(
        type="list", formula1='"Advance,Outstanding"', allow_blank=False
    )
    balance_type_validation.error = "Choose Advance or Outstanding."
    balance_type_validation.errorTitle = "Invalid balance type"
    balance_type_validation.prompt = "Advance = money received; Outstanding = money owed."
    balance_type_validation.promptTitle = "Balance type"
    sheet.add_data_validation(balance_type_validation)
    balance_type_validation.add("C2:C5001")

    sheet["F1"] = "Instructions"
    sheet["F1"].font = Font(bold=True, color="FFFFFF")
    sheet["F1"].fill = PatternFill("solid", fgColor="166534")
    instructions = [
        "Fill one customer per row. Do not change the column headers.",
        "Customer Name: required, maximum 120 characters.",
        "Mobile Number: required, valid 10-digit Indian mobile number.",
        "Balance Type: choose Advance or Outstanding.",
        "Amount: required; enter 0 if there is no opening balance.",
        "Customer IDs are generated automatically by CueOps.",
        "Advance entries are recorded as cash received.",
        "Existing/duplicate mobile numbers are skipped.",
    ]
    for row, instruction in enumerate(instructions, start=2):
        sheet.cell(row=row, column=6, value=instruction).alignment = Alignment(wrap_text=True, vertical="top")
    sheet.column_dimensions["F"].width = 68

    output = io.BytesIO()
    workbook.save(output)
    return Response(
        content=output.getvalue(),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="cueops-customer-import-template.xlsx"'},
    )


@api.post("/credit/customers/import")
async def khata_preview_customer_import(
    request: Request,
    user=Depends(require_module_permission("credit_import", "credit_management")),
):
    """Parse and validate an Excel upload without writing any customer data."""
    raw = await request.body()
    if not raw:
        raise HTTPException(status_code=400, detail="Upload an Excel file.")
    if len(raw) > 5 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="Excel file must be 5 MB or smaller.")

    try:
        workbook = load_workbook(io.BytesIO(raw), read_only=True, data_only=True)
        sheet = workbook.active
        iterator = sheet.iter_rows(values_only=True)
        headers = [str(value or "").strip().lower() for value in next(iterator, ())]
        name_index = next((i for i, value in enumerate(headers) if value in {"customer name", "name"}), None)
        mobile_index = next((i for i, value in enumerate(headers) if value in {"mobile number", "mobile", "phone"}), None)
        balance_type_index = next((i for i, value in enumerate(headers) if value in {"balance type", "type"}), None)
        amount_index = next((i for i, value in enumerate(headers) if value in {"amount", "opening amount", "balance amount"}), None)

        missing = [label for label, index in (
            ("Customer Name", name_index), ("Mobile Number", mobile_index),
            ("Balance Type", balance_type_index), ("Amount", amount_index),
        ) if index is None]
        if missing:
            raise HTTPException(status_code=400, detail=f"Excel must contain these columns: {', '.join(missing)}.")

        parsed_rows = []
        for row_number, values in enumerate(iterator, start=2):
            if not values or not any(value is not None and str(value).strip() for value in values):
                continue
            name = str(values[name_index] or "").strip() if name_index < len(values) else ""
            mobile_value = values[mobile_index] if mobile_index < len(values) else ""
            if isinstance(mobile_value, (int, float)) and not isinstance(mobile_value, bool) and float(mobile_value).is_integer():
                mobile = str(int(mobile_value))
            else:
                mobile = str(mobile_value or "").strip()
            mobile = re.sub(r"^\+91", "", mobile, flags=re.IGNORECASE)
            mobile = re.sub(r"[\s-]", "", mobile)

            raw_type = values[balance_type_index] if balance_type_index < len(values) else ""
            balance_type = str(raw_type or "").strip().lower()
            if balance_type in {"adv", "advance"}:
                balance_type = "advance"
            elif balance_type in {"outstanding", "due"}:
                balance_type = "outstanding"

            raw_amount = values[amount_index] if amount_index < len(values) else None
            try:
                if isinstance(raw_amount, bool) or raw_amount is None or str(raw_amount).strip() == "":
                    raise ValueError
                amount = float(str(raw_amount).replace(",", "").replace("₹", "").strip())
                if not math.isfinite(amount) or amount < 0:
                    raise ValueError
                amount = round(amount, 2)
            except (TypeError, ValueError, OverflowError):
                amount = None

            parsed_rows.append({
                "row": row_number, "name": name, "mobile": mobile,
                "balance_type": balance_type, "amount": amount,
            })
            if len(parsed_rows) > 5000:
                raise HTTPException(status_code=400, detail="A maximum of 5,000 customers can be imported at once.")
        workbook.close()
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Could not read this Excel file. Please use the CueOps customer import template.") from exc

    candidate_mobiles = [
        row["mobile"] for row in parsed_rows
        if re.fullmatch(r"[6-9][0-9]{9}", row["mobile"])
    ]
    existing_mobiles = {
        str(item.get("mobile") or "")
        for item in await db.customers.find(
            {"status": {"$ne": "deleted"}, "mobile": {"$in": candidate_mobiles}},
            {"_id": 0, "mobile": 1},
        ).to_list(None)
    } if candidate_mobiles else set()

    seen_mobiles = set()
    for row in parsed_rows:
        reason = None
        if not row["name"]:
            reason = "Customer name is required."
        elif len(row["name"]) > 120:
            reason = "Customer name must be 120 characters or fewer."
        elif not re.fullmatch(r"[6-9][0-9]{9}", row["mobile"]):
            reason = "Enter a valid 10-digit Indian mobile number."
        elif row["balance_type"] not in {"advance", "outstanding"}:
            reason = "Balance Type must be Advance or Outstanding."
        elif row["amount"] is None:
            reason = "Enter a valid non-negative Amount."
        elif _money_to_paise(row["amount"]) > 10_000_000_000:
            reason = "Amount exceeds the maximum allowed opening balance."
        elif row["mobile"] in seen_mobiles:
            reason = "Duplicate mobile number in this Excel file."
        elif row["mobile"] in existing_mobiles:
            reason = "A customer with this mobile number already exists. Edit the mobile number or remove this row."

        row["original_mobile"] = row["mobile"]
        row["existing"] = row["mobile"] in existing_mobiles
        row["valid"] = reason is None
        row["reason"] = reason
        if re.fullmatch(r"[6-9][0-9]{9}", row["mobile"]):
            seen_mobiles.add(row["mobile"])

    ready_count = sum(1 for row in parsed_rows if row["valid"])
    return {
        "rows": parsed_rows,
        "total_rows": len(parsed_rows),
        "ready": ready_count,
        "needs_review": len(parsed_rows) - ready_count,
        "message": "Preview only. No customer accounts or ledger entries have been created.",
    }


@api.post("/credit/customers/import/confirm")
async def khata_confirm_customer_import(
    payload: Dict = Body(...),
    user=Depends(require_module_permission("credit_create_customer", "credit_management")),
):
    """Create only reviewed rows, with each account and its opening ledger committed atomically."""
    rows = payload.get("rows") if isinstance(payload, dict) else None
    if not isinstance(rows, list) or not rows:
        raise HTTPException(status_code=400, detail="There are no customers ready to import.")
    if len(rows) > 5000:
        raise HTTPException(status_code=400, detail="A maximum of 5,000 customers can be imported at once.")

    normalized = []
    seen_mobiles = set()
    errors = []
    for index, item in enumerate(rows):
        row_number = item.get("row", index + 2) if isinstance(item, dict) else index + 2
        if not isinstance(item, dict):
            errors.append({"row": row_number, "reason": "Invalid customer row."})
            continue
        name = str(item.get("name") or "").strip()
        mobile = re.sub(r"[\s-]", "", str(item.get("mobile") or "").strip())
        balance_type = str(item.get("balance_type") or "").strip().lower()
        try:
            amount = float(item.get("amount"))
            if not math.isfinite(amount) or amount < 0:
                raise ValueError
            amount_paise = _money_to_paise(amount)
        except (TypeError, ValueError, OverflowError):
            amount_paise = None

        reason = None
        if not name:
            reason = "Customer name is required."
        elif len(name) > 120:
            reason = "Customer name must be 120 characters or fewer."
        elif not re.fullmatch(r"[6-9][0-9]{9}", mobile):
            reason = "Enter a valid 10-digit Indian mobile number."
        elif balance_type not in {"advance", "outstanding"}:
            reason = "Balance Type must be Advance or Outstanding."
        elif amount_paise is None:
            reason = "Enter a valid non-negative Amount."
        elif amount_paise > 10_000_000_000:
            reason = "Amount exceeds the maximum allowed opening balance."
        elif mobile in seen_mobiles:
            reason = "Duplicate mobile number in the reviewed list."
        if reason:
            errors.append({"row": row_number, "mobile": mobile, "reason": reason})
        else:
            seen_mobiles.add(mobile)
            normalized.append((row_number, name, mobile, balance_type, amount_paise))

    candidate_mobiles = [mobile for _, _, mobile, _, _ in normalized]
    existing_mobiles = {
        str(item.get("mobile") or "")
        for item in await db.customers.find(
            {"status": {"$ne": "deleted"}, "mobile": {"$in": candidate_mobiles}},
            {"_id": 0, "mobile": 1},
        ).to_list(None)
    } if candidate_mobiles else set()

    imported = 0
    for row_number, name, mobile, balance_type, amount_paise in normalized:
        if mobile in existing_mobiles:
            errors.append({"row": row_number, "mobile": mobile, "reason": "A customer with this mobile number already exists. Row skipped."})
            continue

        customer_id = str(uuid.uuid4())
        try:
            async with await client.start_session() as mongo_session:
                async with mongo_session.start_transaction():
                    customer_code = None
                    for _ in range(30):
                        candidate = f"C{secrets.randbelow(90000) + 10000}"
                        if not await db.customers.find_one({"customer_code": candidate}, {"_id": 1}, session=mongo_session):
                            customer_code = candidate
                            break
                    if not customer_code:
                        raise RuntimeError("Could not generate a unique customer ID.")

                    now = now_utc()
                    customer = {
                        "id": customer_id, "customer_code": customer_code,
                        "name": name, "mobile": mobile, "status": "active",
                        "created_at": iso(now), "created_by": user.get("id"),
                        "outstanding_paise": 0, "advance_paise": 0,
                        "lifetime_credit_paise": 0, "lifetime_payments_paise": 0,
                        "last_payment_at": None, "last_transaction_at": None,
                    }
                    await db.customers.insert_one(customer, session=mongo_session)

                    if amount_paise > 0 and balance_type == "advance":
                        opening_payment = await _khata_apply_payment(
                            customer_id, amount_paise, "cash",
                            "Opening advance imported from customer Excel",
                            user, mongo_session,
                            idempotency_key=f"opening-{customer_id}", created_at=now,
                        )
                        summary = await _khata_refresh_account(customer_id, mongo_session)
                        await db.customer_ledger.update_one(
                            {"id": opening_payment["id"]},
                            {"$set": {
                                "outstanding_after_paise": summary["outstanding_paise"],
                                "advance_after_paise": summary["advance_paise"],
                                "is_opening_payment": True,
                                "source_type": "opening_balance",
                            }},
                            session=mongo_session,
                        )
                    elif amount_paise > 0 and balance_type == "outstanding":
                        invoice_id = str(uuid.uuid4())
                        credit_reference = _khata_ref("CRD")
                        invoice_no = await _generate_invoice_no()
                        await db.customer_credit_invoices.insert_one({
                            "id": invoice_id, "invoice_no": invoice_no,
                            "credit_reference": credit_reference, "customer_id": customer_id,
                            "source_type": "opening_balance", "customer_name_at_time": name,
                            "amount_paise": amount_paise, "remaining_paise": amount_paise,
                            "status": "open",
                            "idempotency_key": f"opening-outstanding-{customer_id}",
                            "created_at": iso(now), "created_by": user.get("id"),
                            "created_by_name": user.get("name", ""),
                        }, session=mongo_session)
                        await db.customer_ledger.insert_one({
                            "id": str(uuid.uuid4()), "transaction_id": credit_reference,
                            "customer_id": customer_id, "type": "credit_add",
                            "amount_paise": amount_paise, "invoice_id": invoice_id,
                            "source_type": "opening_balance", "sequence": 1,
                            "created_at": iso(now), "created_by": user.get("id"),
                            "created_by_name": user.get("name", ""),
                        }, session=mongo_session)

                    if amount_paise > 0:
                        await _khata_refresh_account(customer_id, mongo_session)

            imported += 1
            existing_mobiles.add(mobile)
        except DuplicateKeyError:
            errors.append({"row": row_number, "mobile": mobile, "reason": "Customer already exists or a duplicate customer ID was generated. Row skipped."})
            existing_mobiles.add(mobile)

    await _record_endpoint_activity(user, "credit.customers_imported", "billing", "Imported credit customers", locals())
    return {
        "imported": imported, "skipped": len(errors),
        "total_rows": len(rows), "errors": errors,
    }


@api.post("/credit/customers")
async def khata_create_customer(body: CustomerCreate, user=Depends(require_module_permission("credit_create_customer", "credit_management"))):
    name = body.name.strip()
    mobile = (body.mobile or "").strip()
    if not name:
        raise HTTPException(status_code=400, detail="Customer name is required")
    if not re.fullmatch(r"[6-9][0-9]{9}", mobile):
        raise HTTPException(status_code=400, detail="Enter a valid 10-digit mobile number")
    initial_paise = _money_to_paise(body.initial_amount)
    if initial_paise < 0:
        raise HTTPException(status_code=400, detail="Opening balance cannot be negative")

    # Customer-facing ID is C followed by exactly five random digits.
    customer_code = None
    for _ in range(20):
        candidate = f"C{secrets.randbelow(90000) + 10000}"
        if not await db.customers.find_one({"customer_code": candidate}, {"_id": 1}):
            customer_code = candidate
            break
    if not customer_code:
        raise HTTPException(status_code=503, detail="Could not generate a unique customer ID. Please retry.")

    customer = {
        "id": str(uuid.uuid4()),
        "customer_code": customer_code,
        "name": name,
        "mobile": mobile,
        "status": "active",
        "created_at": iso(now_utc()),
        "created_by": user.get("id"),
        "outstanding_paise": 0,
        "advance_paise": 0,
        "lifetime_credit_paise": 0,
        "lifetime_payments_paise": 0,
        "last_payment_at": None,
        "last_transaction_at": None,
    }
    async with await client.start_session() as mongo_session:
        async with mongo_session.start_transaction():
            await db.customers.insert_one(customer, session=mongo_session)
            if initial_paise > 0:
                if body.initial_balance_type == "advance":
                    opening_payment = await _khata_apply_payment(
                        customer["id"], initial_paise, body.initial_method,
                        "Opening advance received while creating customer account",
                        user, mongo_session,
                        idempotency_key=f"opening-{customer['id']}",
                    )
                    summary = await _khata_refresh_account(customer["id"], mongo_session)
                    await db.customer_ledger.update_one(
                        {"id": opening_payment["id"]},
                        {"$set": {
                            "outstanding_after_paise": summary["outstanding_paise"],
                            "advance_after_paise": summary["advance_paise"],
                            "is_opening_payment": True,
                        }},
                        session=mongo_session,
                    )
                    customer["opening_payment_transaction_id"] = opening_payment["transaction_id"]
                else:
                    now = now_utc()
                    invoice_id = str(uuid.uuid4())
                    credit_reference = _khata_ref("CRD")
                    invoice_no = await _generate_invoice_no()
                    await db.customer_credit_invoices.insert_one({
                        "id": invoice_id,
                        "invoice_no": invoice_no,
                        "credit_reference": credit_reference,
                        "customer_id": customer["id"],
                        # Opening balances are not linked to a table session.
                        # Omit session_id so the unique sparse session index
                        # does not treat multiple opening invoices as duplicate nulls.
                        "source_type": "opening_balance",
                        "customer_name_at_time": name,
                        "amount_paise": initial_paise,
                        "remaining_paise": initial_paise,
                        "status": "open",
                        "idempotency_key": f"opening-outstanding-{customer['id']}",
                        "created_at": iso(now),
                        "created_by": user.get("id"),
                        "created_by_name": user.get("name", ""),
                    }, session=mongo_session)
                    await db.customer_ledger.insert_one({
                        "id": str(uuid.uuid4()),
                        "transaction_id": credit_reference,
                        "customer_id": customer["id"],
                        "type": "credit_add",
                        "amount_paise": initial_paise,
                        "invoice_id": invoice_id,
                        "source_type": "opening_balance",
                        "sequence": 1,
                        "created_at": iso(now),
                        "created_by": user.get("id"),
                        "created_by_name": user.get("name", ""),
                    }, session=mongo_session)
                summary = await _khata_refresh_account(customer["id"], mongo_session)
                customer.update(summary)
    customer.pop("_id", None)
    customer["outstanding"] = _paise_to_money(customer.get("outstanding_paise", 0))
    customer["advance"] = _paise_to_money(customer.get("advance_paise", 0))
    await _record_endpoint_activity(user, "credit.customer_created", "billing", "Created credit customer", locals())
    return customer


@api.get("/credit/customers/{customer_id}")
async def khata_customer_detail(customer_id: str, user=Depends(require_module_permission("view_credit", "credit_management"))):
    customer = await _khata_customer_or_404(customer_id)
    summary = await _khata_refresh_account(customer_id)
    customer.update(summary)
    invoices = await db.customer_credit_invoices.find({"customer_id": customer_id}, {"_id": 0}).sort("created_at", -1).to_list(None)
    ledger = await db.customer_ledger.find({"customer_id": customer_id}, {"_id": 0}).sort([("created_at", -1), ("sequence", -1)]).to_list(None)
    for invoice in invoices:
        invoice["amount"] = _paise_to_money(invoice.get("amount_paise", 0))
        invoice["remaining"] = _paise_to_money(invoice.get("remaining_paise", 0))
    for entry in ledger:
        entry["amount"] = _paise_to_money(entry.get("amount_paise", 0))
        if entry.get("type") == "payment_received":
            entry["applied_amount"] = _paise_to_money(entry.get("applied_paise", sum(int(a.get("amount_paise", 0) or 0) for a in entry.get("allocations", []))))
            entry["advance_added"] = _paise_to_money(entry.get("advance_created_paise", 0))
    net_balance_paise = int(summary["outstanding_paise"] or 0) - int(summary["advance_paise"] or 0)
    customer["balance"] = _paise_to_money(abs(net_balance_paise))
    customer["balance_type"] = "outstanding" if net_balance_paise > 0 else "advance" if net_balance_paise < 0 else "clear"
    customer["outstanding"] = _paise_to_money(summary["outstanding_paise"])
    customer["advance"] = _paise_to_money(summary["advance_paise"])
    customer["lifetime_credit"] = _paise_to_money(summary["lifetime_credit_paise"])
    customer["lifetime_payments"] = _paise_to_money(summary["lifetime_payments_paise"])
    if not has_permission(user, "view_customer_sensitive_data"):
        for field in ("mobile", "email", "address"):
            customer.pop(field, None)
    return {"customer": customer, "invoices": invoices, "ledger": ledger}


@api.patch("/credit/customers/{customer_id}")
async def khata_update_customer(customer_id: str, body: CustomerUpdate, user=Depends(require_module_permission("credit_edit_customer", "credit_management"))):
    await _khata_customer_or_404(customer_id)
    update = {}
    if body.name is not None:
        if not body.name.strip():
            raise HTTPException(status_code=400, detail="Customer name cannot be empty")
        update["name"] = body.name.strip()
    if body.mobile is not None:
        mobile = body.mobile.strip()
        if not re.fullmatch(r"[6-9][0-9]{9}", mobile):
            raise HTTPException(status_code=400, detail="Enter a valid 10-digit mobile number")
        update["mobile"] = mobile
    if body.status is not None:
        update["status"] = body.status
    if update:
        update["updated_at"] = iso(now_utc())
        await db.customers.update_one({"id": customer_id}, {"$set": update})
    await _record_endpoint_activity(user, "credit.customer_updated", "billing", "Updated credit customer", locals())
    return await _khata_customer_or_404(customer_id)


@api.delete("/credit/customers/{customer_id}")
async def khata_delete_customer(customer_id: str, user=Depends(require_module_permission("credit_delete_customer", "credit_management"))):
    """Soft-delete an account only when no debt or advance remains.

    Ledger and receipt history are retained for audit purposes.
    """
    customer = await _khata_customer_or_404(customer_id)
    summary = await _khata_refresh_account(customer_id)
    outstanding = int(summary.get("outstanding_paise", 0) or 0)
    advance = int(summary.get("advance_paise", 0) or 0)
    if outstanding > 0:
        raise HTTPException(status_code=409, detail="This account still has outstanding debt. Settle it before deleting.")
    if advance > 0:
        raise HTTPException(status_code=409, detail="This account still has an advance balance. Refund or reconcile it before deleting.")
    result = await db.customers.update_one(
        {"id": customer_id, "status": {"$ne": "deleted"}},
        {"$set": {
            "status": "deleted",
            "deleted_at": iso(now_utc()),
            "deleted_by": user.get("id"),
            "deleted_by_name": user.get("name", ""),
        }},
    )
    if result.modified_count != 1:
        raise HTTPException(status_code=409, detail="Customer account was already deleted.")
    await _record_endpoint_activity(user, "credit.customer_deleted", "billing", "Deleted credit customer", locals())
    return {"success": True, "customer_id": customer_id}


@api.get("/credit/transactions")
async def khata_transactions(customer_id: Optional[str] = None, customer_search: Optional[str] = None,
                             transaction_type: Optional[str] = None, start: Optional[str] = None,
                             end: Optional[str] = None, staff: Optional[str] = None,
                             limit: int = Query(default=250, ge=1, le=500), user=Depends(require_module_permission("view_credit", "credit_management"))):
    query = {}
    if customer_id:
        query["customer_id"] = customer_id
    elif customer_search and customer_search.strip():
        import re
        pattern = re.escape(customer_search.strip())
        matched_customers = await db.customers.find(
            {"$or": [{"name": {"$regex": pattern, "$options": "i"}}, {"mobile": {"$regex": pattern, "$options": "i"}}, {"customer_code": {"$regex": pattern, "$options": "i"}}]},
            {"_id": 0, "id": 1},
        ).to_list(1000)
        matched_ids = [item["id"] for item in matched_customers]
        if not matched_ids:
            return []
        query["customer_id"] = {"$in": matched_ids}
    if transaction_type and transaction_type != "all":
        query["type"] = transaction_type
    if staff and staff.strip():
        query["created_by_name"] = {"$regex": staff.strip(), "$options": "i"}
    if start or end:
        query["created_at"] = {}
        if start:
            query["created_at"]["$gte"] = iso(_parse_date(start))
        if end:
            end_day = date.fromisoformat(end[:10]) + timedelta(days=1)
            end_local = datetime.combine(end_day, datetime.min.time(), tzinfo=get_club_timezone())
            query["created_at"]["$lt"] = iso(end_local.astimezone(timezone.utc))
    rows = await db.customer_ledger.find(query, {"_id": 0}).sort("created_at", -1).limit(limit).to_list(limit)
    ids = list({row.get("customer_id") for row in rows if row.get("customer_id")})
    customers = await db.customers.find({"id": {"$in": ids}}, {"_id": 0, "id": 1, "name": 1, "mobile": 1}).to_list(len(ids)) if ids else []
    customer_map = {c["id"]: c for c in customers}
    for row in rows:
        row["amount"] = _paise_to_money(row.get("amount_paise", 0))
        if row.get("type") == "payment_received":
            row["applied_amount"] = _paise_to_money(row.get("applied_paise", sum(int(a.get("amount_paise", 0) or 0) for a in row.get("allocations", []))))
            row["advance_added"] = _paise_to_money(row.get("advance_created_paise", 0))
        row["customer"] = customer_map.get(row.get("customer_id"), {})
    return rows


@api.get("/credit/receipts")
async def khata_receipts(limit: int = Query(default=250, ge=1, le=500), user=Depends(require_module_permission("view_credit", "credit_management"))):
    rows = await db.customer_ledger.find({"type": "payment_received"}, {"_id": 0}).sort("created_at", -1).limit(limit).to_list(limit)
    ids = list({row.get("customer_id") for row in rows if row.get("customer_id")})
    customers = await db.customers.find({"id": {"$in": ids}}, {"_id": 0, "id": 1, "name": 1, "mobile": 1}).to_list(len(ids)) if ids else []
    customer_map = {c["id"]: c for c in customers}
    for row in rows:
        row["amount"] = _paise_to_money(row.get("amount_paise", 0))
        row["applied_amount"] = _paise_to_money(row.get("applied_paise", sum(int(a.get("amount_paise", 0) or 0) for a in row.get("allocations", []))))
        row["advance_added"] = _paise_to_money(row.get("advance_created_paise", 0))
        row["customer"] = customer_map.get(row.get("customer_id"), {})
    return rows


@api.get("/credit/receipts/{transaction_id}")
async def khata_receipt_detail(transaction_id: str, user=Depends(require_module_permission("view_credit", "credit_management"))):
    entry = await db.customer_ledger.find_one({"$or": [{"id": transaction_id}, {"transaction_id": transaction_id}], "type": "payment_received"}, {"_id": 0})
    if not entry:
        raise HTTPException(status_code=404, detail="Payment receipt not found")
    customer = await _khata_customer_or_404(entry["customer_id"])
    entry["amount"] = _paise_to_money(entry.get("amount_paise", 0))
    entry["applied_amount"] = _paise_to_money(entry.get("applied_paise", sum(int(a.get("amount_paise", 0) or 0) for a in entry.get("allocations", []))))
    entry["advance_added"] = _paise_to_money(entry.get("advance_created_paise", 0))
    entry["customer"] = customer
    entry["allocations"] = [{**a, "amount": _paise_to_money(a.get("amount_paise", 0))} for a in entry.get("allocations", [])]
    account = await _khata_refresh_account(customer["id"])
    entry["previous_outstanding"] = _paise_to_money(entry.get("outstanding_before_paise", 0))
    entry["remaining_outstanding"] = _paise_to_money(entry.get("outstanding_after_paise", account["outstanding_paise"]))
    entry["advance_balance"] = _paise_to_money(entry.get("advance_after_paise", account["advance_paise"]))
    return entry



@api.post("/credit/customers/{customer_id}/payments")
async def khata_receive_payment(
    customer_id: str,
    body: CustomerPaymentCreate,
    user=Depends(
        require_module_permission(
            "credit_record_payment",
            "credit_management"
        )
    )
):
    amount_paise = _money_to_paise(body.amount)

    if amount_paise <= 0:
        raise HTTPException(
            status_code=400,
            detail="Payment must be greater than zero"
        )

    # Check whether this idempotency key has already been used.
    existing = await db.customer_ledger.find_one(
        {"idempotency_key": body.idempotency_key},
        {"_id": 0}
    )

    if existing:
        if (
            existing.get("type") != "payment_received"
            or existing.get("customer_id") != customer_id
            or existing.get("amount_paise") != amount_paise
            or existing.get("method") != body.method
        ):
            raise HTTPException(
                status_code=409,
                detail="Idempotency key already used for a different payment"
            )

        existing["amount"] = _paise_to_money(
            existing.get("amount_paise", 0)
        )

        return {
            "payment": existing,
            "duplicate": True
        }

    # Process payment in a retryable MongoDB transaction. Concurrent distinct
    # payments may contend on the same invoice/customer ledger; retry the whole
    # transaction so the second request recalculates allocations from fresh data.
    payment = None
    for attempt in range(3):
        try:
            async with await client.start_session() as mongo_session:
                async with mongo_session.start_transaction():
                    await _khata_customer_or_404(customer_id, mongo_session)

                    existing = await db.customer_ledger.find_one(
                        {"idempotency_key": body.idempotency_key},
                        {"_id": 0},
                        session=mongo_session,
                    )

                    if existing:
                        if (
                            existing.get("type") != "payment_received"
                            or existing.get("customer_id") != customer_id
                            or existing.get("amount_paise") != amount_paise
                            or existing.get("method") != body.method
                        ):
                            raise HTTPException(
                                status_code=409,
                                detail="Idempotency key already used for a different payment",
                            )
                        payment = existing
                    else:
                        payment = await _khata_apply_payment(
                            customer_id,
                            amount_paise,
                            body.method,
                            body.notes,
                            user,
                            mongo_session,
                            idempotency_key=body.idempotency_key,
                        )

                        account_snapshot = await _khata_refresh_account(
                            customer_id,
                            mongo_session,
                        )
                        await db.customer_ledger.update_one(
                            {"id": payment["id"]},
                            {"$set": {
                                "outstanding_after_paise": account_snapshot["outstanding_paise"],
                                "advance_after_paise": account_snapshot["advance_paise"],
                            }},
                            session=mongo_session,
                        )
                        payment["outstanding_after_paise"] = account_snapshot["outstanding_paise"]
                        payment["advance_after_paise"] = account_snapshot["advance_paise"]
            break
        except HTTPException:
            raise
        except Exception as exc:
            retryable = (
                (hasattr(exc, "has_error_label") and (
                    exc.has_error_label("TransientTransactionError")
                    or exc.has_error_label("UnknownTransactionCommitResult")
                ))
                or getattr(exc, "code", None) in (112, 251)
            )
            if retryable and attempt < 2:
                continue
            if retryable:
                raise HTTPException(
                    status_code=409,
                    detail="Payment conflicted with another transaction. Please retry.",
                ) from exc
            raise

    payment["amount"] = _paise_to_money(
        payment.get("amount_paise", 0)
    )
    # Resolve the customer display name for human-readable audit activity.
    customer_doc = await db.customers.find_one(
        {"id": customer_id},
        {"_id": 0, "name": 1},
    )
    customer_name = (customer_doc or {}).get("name") or "Unknown customer"
    await record_activity(user, "customer_credit.payment_received", "billing", f'Received {payment["amount"]:.2f} payment from {customer_name}', {
        "record_type": "customer", "record_id": customer_id, "payment_id": payment.get("id"),
        "transaction_id": payment.get("transaction_id"), "new": {
            "amount": payment["amount"], "method": body.method,
            "outstanding_after": _paise_to_money(payment.get("outstanding_after_paise", 0)),
            "advance_after": _paise_to_money(payment.get("advance_after_paise", 0))
        }
    })

    return {
        "payment": payment,
        "duplicate": False
    }


@api.post("/sessions/{session_id}/end-to-credit")
async def end_session_to_customer_credit(session_id: str, body: EndSessionToCredit, user=Depends(require_permission("sessions_end"))):
    """Finalize a session into a customer's Khata. Does not create a normal session bill or revenue payment."""
    existing_invoice = await db.customer_credit_invoices.find_one({"session_id": session_id}, {"_id": 0})
    if existing_invoice:
        if existing_invoice.get("idempotency_key") == body.idempotency_key and existing_invoice.get("customer_id") == body.customer_id:
            account = await _khata_refresh_account(body.customer_id)
            payment = await db.customer_ledger.find_one({"session_id": session_id, "type": "payment_received"}, {"_id": 0})
            return {
                "success": True, "duplicate": True, "id": session_id, "session_id": session_id,
                "invoice_no": (await db.sessions.find_one({"id": session_id}, {"_id": 0, "invoice_no": 1}) or {}).get("invoice_no"),
                "customer_id": body.customer_id,
                "credit_reference": existing_invoice.get("credit_reference"),
                "credit_added": _paise_to_money(existing_invoice.get("amount_paise", 0)),
                "credit_remaining": _paise_to_money(existing_invoice.get("remaining_paise", existing_invoice.get("amount_paise", 0))),
                "payment_received": _paise_to_money(payment.get("amount_paise", 0) if payment else 0),
                "outstanding": _paise_to_money(account["outstanding_paise"]),
                "advance": _paise_to_money(account["advance_paise"]),
                "payment_transaction_id": payment.get("transaction_id") if payment else None,
            }
        raise HTTPException(status_code=409, detail="This session has already been added to customer credit")
    existing_session = await db.sessions.find_one({"id": session_id}, {"_id": 0})
    if not existing_session or existing_session.get("status") != "active":
        raise HTTPException(status_code=400, detail="Session is not active")
    customer = await _khata_customer_or_404(body.customer_id)
    preview = await finalize_preview(session_id, user)
    s = await db.sessions.find_one({"id": session_id}, {"_id": 0})
    if not s or s.get("status") != "active":
        raise HTTPException(status_code=409, detail="Session is no longer active")
    snapshot = body.freeze_snapshot.dict() if body.freeze_snapshot else preview.get("freeze_snapshot", {})
    table_amount = float(snapshot.get("table_amount", 0) or 0)
    snacks_amount = float(snapshot.get("snacks_amount", 0) or 0)
    rd_amount = float(snapshot.get("rd_amount", preview.get("rd_amount", 0)) or 0)
    rd_additional = 0.0 if s.get("game_timer_enabled") else rd_amount
    gross = round(table_amount + rd_additional + snacks_amount, 2)
    manual_discount = float(body.discount or 0)
    happy_hours_snapshot = dict(s.get("happy_hours") or {})
    happy_hours_discount = 0.0
    if happy_hours_snapshot.get("applied"):
        if happy_hours_snapshot.get("discount_type") == "percent":
            happy_hours_discount = round(table_amount * float(happy_hours_snapshot.get("discount_value") or 0) / 100, 2)
        else:
            happy_hours_discount = min(table_amount, round(float(happy_hours_snapshot.get("discount_value") or 0), 2))
    discount = round(manual_discount + happy_hours_discount, 2)
    if discount > gross:
        raise HTTPException(status_code=400, detail="Combined discounts cannot exceed bill subtotal")
    subtotal = gross - discount
    tax_amount = round(subtotal * float(body.tax_percent or 0) / 100, 2)
    grand_total_exact = round(subtotal + tax_amount, 2)
    grand_total = int(round(grand_total_exact))
    bill_paise = _money_to_paise(grand_total)
    payment_paise = _money_to_paise(body.payment_received)
    if payment_paise < 0 or payment_paise > 10000000000:
        raise HTTPException(status_code=400, detail="Invalid payment amount")
    now = now_utc()
    end_value = snapshot.get("end_time") or iso(now)
    credit_reference = _khata_ref("CRD")
    invoice_id = str(uuid.uuid4())
    invoice_no = await _generate_invoice_no()
    payment_result = None

    async with await client.start_session() as mongo_session:
        async with mongo_session.start_transaction():
            await _khata_customer_or_404(body.customer_id, mongo_session)
            current = await db.sessions.find_one({"id": session_id}, {"_id": 0}, session=mongo_session)
            if not current or current.get("status") != "active":
                raise HTTPException(status_code=409, detail="Session was already finalized")
            if await db.customer_credit_invoices.find_one({"session_id": session_id}, {"_id": 0}, session=mongo_session):
                raise HTTPException(status_code=409, detail="This session has already been added to customer credit")
            invoice = {
                "id": invoice_id,
                "invoice_no": invoice_no,
                "credit_reference": credit_reference,
                "customer_id": body.customer_id,
                "session_id": session_id,
                "session_game_type": current.get("game_type"),
                "table_number": current.get("table_number"),
                "customer_name_at_time": current.get("customer_name", ""),
                "amount_paise": bill_paise,
                "remaining_paise": bill_paise,
                "status": "open" if bill_paise else "settled",
                "idempotency_key": body.idempotency_key,
                "created_at": iso(now),
                "created_by": user.get("id"),
                "created_by_name": user.get("name", ""),
            }
            await db.customer_credit_invoices.insert_one(invoice, session=mongo_session)
            await db.customer_ledger.insert_one({
                "id": str(uuid.uuid4()), "transaction_id": credit_reference,
                "customer_id": body.customer_id, "type": "credit_add", "amount_paise": bill_paise,
                "invoice_id": invoice_id, "session_id": session_id,
                "table_number": current.get("table_number"), "game_type": current.get("game_type"),
                "sequence": 1, "created_at": iso(now), "created_by": user.get("id"), "created_by_name": user.get("name", ""),
            }, session=mongo_session)

            # Automatically apply the customer's available advance to this
            # new invoice before allocating any additional payment received now.
            advance_to_apply = await _khata_apply_existing_advance_to_invoice(
                body.customer_id,
                invoice_id,
                user,
                mongo_session,
                source_type="session",
                created_at=now,
            )

            if payment_paise > 0:
                payment_result = await _khata_apply_payment(
                    body.customer_id, payment_paise, body.payment_method, body.payment_notes, user, mongo_session,
                    current_invoice_id=invoice_id, idempotency_key=body.idempotency_key, created_at=now,
                    session_id=session_id, sequence=3,
                )

            # The invoice's remaining amount reflects both existing advance
            # applied above and any additional payment received at checkout.
            credit_invoice_after_payment = await db.customer_credit_invoices.find_one(
                {"id": invoice_id}, {"_id": 0, "remaining_paise": 1}, session=mongo_session
            )
            credit_remaining_paise = int((credit_invoice_after_payment or {}).get("remaining_paise", bill_paise) or 0)
            credit_remaining = _paise_to_money(credit_remaining_paise)

            # Keep the bill's payment breakdown truthful: record money received
            # separately from the unpaid balance carried on the customer's Khata.
            session_payments = []
            if payment_paise > 0:
                session_payments.append({"method": body.payment_method, "amount": _paise_to_money(payment_paise)})
            if credit_remaining_paise > 0:
                session_payments.append({"method": "credit", "amount": credit_remaining})
            if credit_remaining_paise > 0 and payment_paise > 0:
                recorded_payment_method = "split"
            elif credit_remaining_paise > 0:
                recorded_payment_method = "credit"
            elif payment_paise > 0:
                recorded_payment_method = body.payment_method
            else:
                recorded_payment_method = "credit"

            session_update = {
                "end_time": end_value,
                "duration_minutes": int(snapshot.get("duration_minutes", 0) or 0),
                "duration_seconds": int(snapshot.get("duration_seconds", 0) or 0),
                "table_amount": table_amount, "rd_amount": rd_amount,
                "discount": discount, "manual_discount": manual_discount,
                "happy_hours_discount": happy_hours_discount,
                "happy_hours": {**happy_hours_snapshot, "discount_amount": happy_hours_discount},
                "tax_percent": float(body.tax_percent or 0),
                "tax_amount": tax_amount, "grand_total": grand_total,
                "grand_total_exact": grand_total_exact, "status": "completed",
                "ended_at": end_value, "ended_by": user.get("id"), "ended_by_name": user.get("name", ""),
                "invoice_no": invoice_no,
                "payment_method": recorded_payment_method, "payments": session_payments,
                "payment_received_amount": _paise_to_money(payment_paise),
                "credit_remaining": credit_remaining,
                "credit_amount": credit_remaining,
                "advance_applied": _paise_to_money(advance_to_apply),
                "payment_notes": body.payment_notes or "",
                "billing_type": "credit",
                "credit_customer_id": body.customer_id, "credit_reference": credit_reference,
                "credit_customer_name": customer.get("name", ""),
                "credit_invoice_id": invoice_id, "credit_payment_id": payment_result.get("id") if payment_result else None,
            }
            session_update_result = await db.sessions.update_one(
                {"id": session_id, "status": "active"},
                {"$set": session_update},
                session=mongo_session,
            )
            if session_update_result.modified_count != 1:
                raise HTTPException(status_code=409, detail="Session was finalized by another request")
            await db.tables.update_one({"id": current["table_id"]}, {"$set": {"status": "available"}}, session=mongo_session)
            completed_booking_id = current.get("booking_id") or current.get("ps5_booking_id")
            if completed_booking_id:
                await db.ps5_bookings.update_one({"id": completed_booking_id, "status": "started"}, {"$set": {"status": "completed", "completed_at": end_value}}, session=mongo_session)
            account = await _khata_refresh_account(body.customer_id, mongo_session)
            if payment_result:
                await db.customer_ledger.update_one(
                    {"id": payment_result["id"]},
                    {"$set": {"outstanding_after_paise": account["outstanding_paise"], "advance_after_paise": account["advance_paise"]}},
                    session=mongo_session,
                )
                payment_result["outstanding_after_paise"] = account["outstanding_paise"]
                payment_result["advance_after_paise"] = account["advance_paise"]

    completed = await db.sessions.find_one({"id": session_id}, {"_id": 0})
    marker = await db.sessions.update_one({"id": session_id, "status": "completed", "session_ended_alert_sent": {"$ne": True}}, {"$set": {"session_ended_alert_sent": True}})
    if marker.modified_count:
        completed["session_ended_alert_sent"] = True
        await _send_session_ended_alert(completed)
    await record_activity(user, "session.ended_to_credit", "billing", f'Ended session {completed.get("table_number", session_id)} and added bill to customer credit — {grand_total:.2f}', {
        "record_type": "session", "record_id": session_id, "customer_id": body.customer_id,
        "customer_name": customer.get("name"), "invoice_no": invoice_no,
        "old": {"status": "active"}, "new": {"status": "completed", "grand_total": grand_total,
        "payment_received": _paise_to_money(payment_paise), "credit_remaining": credit_remaining,
        "discount": discount, "tax_amount": tax_amount}
    })
    return {
        "success": True, "id": session_id, "session_id": session_id, "invoice_no": invoice_no,
        "customer_id": body.customer_id, "customer_name": customer.get("name", ""),
        "credit_reference": credit_reference, "credit_added": _paise_to_money(bill_paise),
        "credit_remaining": credit_remaining,
        "payment_received": _paise_to_money(payment_paise),
        "outstanding": _paise_to_money(account["outstanding_paise"]),
        "advance": _paise_to_money(account["advance_paise"]),
        "payment_transaction_id": payment_result.get("transaction_id") if payment_result else None,
    }

@api.post("/sessions/{session_id}/continue-normal")
async def continue_membership_as_normal(session_id: str, body: TimerExtend, user=Depends(require_permission("sessions_resume"))):
    """Convert an exhausted membership session to paid billing without losing its history."""
    session = await db.sessions.find_one({"id": session_id}, {"_id": 0})
    if not session or session.get("status") != "active" or session.get("billing_type") != "membership":
        raise HTTPException(status_code=400, detail="Active membership session not found")
    if not session.get("membership_exhausted"):
        raise HTTPException(status_code=409, detail="Membership allowance has not been exhausted")

    game_type = _game_type(session)
    player_count = int(session.get("player_count") or session.get("membership_player_count") or (1 if game_type == "ps5" else 2))
    requested_duration = int(body.duration_minutes or 30)
    now = now_utc()
    segments = list(session.get("game_billing_segments") or [])
    pricing = session.get("pricing_snapshot") or await _get_game_pricing()
    timer_mode = "countup"
    timer_remaining = 0
    managed_option = None
    managed_game = await db.games.find_one(
        {"normalized_name": game_type.replace("_", " ").casefold(), "status": "active"},
        {"_id": 0},
    )
    managed_options = _enabled_game_options(managed_game, player_count) if managed_game else []
    managed_fixed_options = [option for option in managed_options if option.get("type") == "fixed_duration"]
    managed_time_option = next((option for option in managed_options if option.get("type") == "time_based"), None)

    # PS5 and Pool remain fixed-block products. They must never silently switch
    # to per-minute overtime billing.
    if game_type in ("ps5", "pool"):
        allowed = (30, 60, 90, 120) if game_type == "ps5" else (30, 60)
        if requested_duration not in allowed:
            raise HTTPException(status_code=400, detail=f"Choose one of these paid blocks: {', '.join(str(x) for x in allowed)} minutes")
        if game_type == "ps5":
            if not 1 <= player_count <= 4:
                raise HTTPException(status_code=400, detail="PS5 supports 1 to 4 players")
            if session.get("ps5_auto_end_at"):
                cutoff = _ps5_parse_datetime(session["ps5_auto_end_at"])
                remaining_to_cutoff = int((cutoff - now).total_seconds())
                if remaining_to_cutoff <= 0:
                    raise HTTPException(status_code=409, detail="The next reservation start time has been reached. This session must end.")
                timer_remaining = min(requested_duration * 60, remaining_to_cutoff)
            else:
                timer_remaining = requested_duration * 60
            effective_minutes = max(1, math.ceil(timer_remaining / 60))
            managed_fixed = next((option for option in managed_fixed_options
                                  if int(option.get("duration_minutes") or 0) == requested_duration), None)
            if managed_fixed:
                segment = {
                    "id": str(uuid.uuid4()), "kind": "fixed",
                    "duration_minutes": effective_minutes, "duration_seconds": timer_remaining,
                    "played_seconds": 0, "amount": round(float(managed_fixed.get("price", 0) or 0) * timer_remaining / (requested_duration * 60), 2),
                    "rate_per_minute": 0, "started_at": iso(now), "status": "active",
                }
                managed_option = managed_fixed
            else:
                segment = _new_fixed_segment("ps5", player_count, effective_minutes, now, pricing)
                segment["duration_seconds"] = timer_remaining
                segment["duration_minutes"] = effective_minutes
                segment["amount"] = round(float(pricing["ps5"]["players"][str(player_count)]) * timer_remaining / 3600.0, 2)
        else:
            timer_remaining = requested_duration * 60
            managed_fixed = next((option for option in managed_fixed_options
                                  if int(option.get("duration_minutes") or 0) == requested_duration), None)
            if managed_fixed:
                segment = {
                    "id": str(uuid.uuid4()), "kind": "fixed",
                    "duration_minutes": requested_duration, "duration_seconds": timer_remaining,
                    "played_seconds": 0, "amount": float(managed_fixed.get("price", 0) or 0),
                    "rate_per_minute": 0, "started_at": iso(now), "status": "active",
                }
                managed_option = managed_fixed
            else:
                segment = _new_fixed_segment("pool", player_count, requested_duration, now, pricing)
        segments.append(segment)
        timer_mode = "countdown"
    else:
        time_option = managed_time_option
        fixed_options = managed_fixed_options

        if time_option:
            minute_rate = _game_time_rate(time_option)
            segments.append({
                "id": str(uuid.uuid4()),
                "kind": "countup",
                "elapsed_seconds": 0,
                "started_at": iso(now),
                "status": "active",
                "rate_per_minute": minute_rate,
                "billing_unit": time_option.get("billing_unit", "per_minute"),
                "configured_minute_rate": float(time_option.get("minute_rate", 0) or 0),
                "configured_hour_rate": float(time_option.get("hour_rate", 0) or 0),
            })
            managed_option = time_option
        elif fixed_options:
            selected = next((option for option in fixed_options if int(option.get("duration_minutes") or 0) == requested_duration), None)
            if not selected:
                available = sorted({int(option.get("duration_minutes") or 0) for option in fixed_options})
                raise HTTPException(status_code=400, detail=f"Choose a configured paid package: {', '.join(str(x) for x in available)} minutes")
            timer_remaining = requested_duration * 60
            segments.append({
                "id": str(uuid.uuid4()), "kind": "fixed",
                "duration_minutes": requested_duration, "duration_seconds": timer_remaining,
                "played_seconds": 0, "amount": float(selected.get("price", 0) or 0),
                "rate_per_minute": 0, "started_at": iso(now), "status": "active",
            })
            timer_mode = "countdown"
            managed_option = selected
        else:
            # Legacy Snooker / Mini Snooker pricing: the configured extra-minute
            # rate is the normal-billing rate after membership time runs out.
            extra_rate = float(pricing.get(game_type, {}).get("extra_minute", 5) or 0)
            if game_type not in ("snooker", "mini_snooker"):
                raise HTTPException(status_code=400, detail="No normal billing price is configured for this game. Configure a time-based rate or fixed package first.")
            segments.append({
                "id": str(uuid.uuid4()), "kind": "countup", "elapsed_seconds": 0,
                "started_at": iso(now), "status": "active", "rate_per_minute": extra_rate,
            })

    update = {
        "billing_type": "normal",
        "membership_converted": True,
        "membership_conversion_at": iso(now),
        "membership_conversion_player_count": player_count,
        "membership_history": {
            "membership_id": session.get("membership_id"),
            "plan": session.get("membership_plan"),
            "player_count": session.get("membership_player_count") or player_count,
            "exhausted_at": session.get("pause_started_at"),
            "converted_at": iso(now),
        },
        "membership_exhausted": False,
        "membership_id": None,
        "membership_usage_cursor": None,
        "is_paused": False,
        "pause_started_at": None,
        "pause_reason": None,
        "game_timer_enabled": True,
        "player_count": player_count,
        "game_billing_segments": segments,
        "timer_mode": timer_mode,
        "timer_remaining_seconds": timer_remaining,
        "timer_started_at": iso(now),
        "timer_expired_at": None,
        "duration_minutes": sum(int(x.get("duration_seconds") or int(x.get("duration_minutes") or 0) * 60) for x in segments if x.get("kind") == "fixed") // 60,
    }
    if managed_option:
        update["game_management_pricing"] = managed_option
        update["billing_mode"] = managed_option.get("type")
    result = await db.sessions.update_one(
        {"id": session_id, "status": "active", "billing_type": "membership", "membership_exhausted": True},
        {"$set": update},
    )
    if result.modified_count != 1:
        raise HTTPException(status_code=409, detail="Session changed while continuing. Refresh and try again.")
    updated = await db.sessions.find_one({"id": session_id}, {"_id": 0})
    updated["table"] = await db.tables.find_one({"id": updated["table_id"]}, {"_id": 0})
    await _record_endpoint_activity(user, "session.membership_to_normal", "billing", "Continued membership session as normal billing", locals())
    return await _session_with_details(updated)


async def timed_dashboard_query(name, operation):
    start = time.perf_counter()
    try:
        result = await operation
        return result
    finally:
        elapsed_ms = (time.perf_counter() - start) * 1000
        logger.info(
            "DASHBOARD_QUERY name=%s duration_ms=%.2f",
            name,
            elapsed_ms,
        )


# ---- Dashboard ----
@api.get("/dashboard/stats")
async def dashboard_stats(user=Depends(require_permission("view_dashboard"))):
    today_start, today_end = local_day_range()
    today_start_iso, today_end_iso = iso(today_start), iso(today_end)

    tables, active_table_sessions, active_ps5_sessions, completed_today, food_orders_today, membership_payments_today, credit_ledger_today, expenses_today = await asyncio.gather(
        timed_dashboard_query(
            "tables",
            db.tables.find({}, {"_id": 0, "status": 1, "game_type": 1, "table_size": 1}).to_list(1000),
        ),
        timed_dashboard_query("active_table_sessions", db.sessions.count_documents({"status": "active", "game_type": {"$ne": "ps5"}})),
        timed_dashboard_query("active_ps5_sessions", db.sessions.count_documents({"status": "active", "game_type": "ps5"})),
        timed_dashboard_query(
            "completed_sessions_today",
            db.sessions.find(
                {"status": "completed", "ended_at": {"$gte": today_start_iso, "$lt": today_end_iso}},
                {"_id": 0, "id": 1, "grand_total": 1, "snacks_amount": 1},
            ).to_list(2000),
        ),
        timed_dashboard_query(
            "food_orders_today",
            db.food_orders.find(
                {"status": "completed", "paid_at": {"$gte": today_start_iso, "$lt": today_end_iso}},
                {"_id": 0, "final_total": 1, "total": 1},
            ).to_list(2000),
        ),
        timed_dashboard_query(
            "membership_payments_today",
            db.payments.find(
                {"source_type": "membership", "created_at": {"$gte": today_start_iso, "$lt": today_end_iso}},
                {"_id": 0, "amount": 1},
            ).to_list(2000),
        ),
        timed_dashboard_query(
            "credit_invoices_today",
            db.customer_credit_invoices.find(
                {"created_at": {"$gte": today_start_iso, "$lt": today_end_iso}},
                # Credit Added is the original value of invoices created today,
                # not the remaining balance after repayments/advance allocations.
                {"_id": 0, "amount_paise": 1},
            ).to_list(5000),
        ),
        timed_dashboard_query(
            "expenses_today",
            db.expenses.find(
                {"date": {"$gte": today_start_iso, "$lt": today_end_iso}},
                {"_id": 0, "amount": 1},
            ).to_list(5000),
        ),
    )

    session_ids = [s.get("id") for s in completed_today if s.get("id")]
    session_payments, credit_recovery_payments, all_credit_payments = await asyncio.gather(
        timed_dashboard_query(
            "session_cash_collections",
            db.payments.find(
                {"session_id": {"$in": session_ids}, "source_type": {"$ne": "customer_credit_payment"}, "created_at": {"$gte": today_start_iso, "$lt": today_end_iso}},
                {"_id": 0, "amount": 1},
            ).to_list(5000),
        ),
        timed_dashboard_query(
            "credit_recovery_collections",
            db.payments.find(
                {"source_type": "customer_credit_payment", "session_id": {"$in": [None]}, "created_at": {"$gte": today_start_iso, "$lt": today_end_iso}},
                {"_id": 0, "amount": 1},
            ).to_list(5000),
        ),
        timed_dashboard_query(
            "all_credit_collections",
            db.payments.find(
                {"source_type": "customer_credit_payment", "created_at": {"$gte": today_start_iso, "$lt": today_end_iso}},
                {"_id": 0, "amount": 1},
            ).to_list(5000),
        ),
    )

    table_revenue_today = round(sum(float(s.get("grand_total", 0) or 0) for s in completed_today), 2)
    regular_tables = [t for t in tables if t.get("game_type") != "ps5"]
    ps5_stations = [t for t in tables if t.get("game_type") == "ps5"]
    available = sum(1 for t in regular_tables if t.get("status") == "available")
    occupied = sum(1 for t in regular_tables if t.get("status") == "running")
    available_ps5 = sum(1 for t in ps5_stations if t.get("status") == "available")

    food_only_revenue = round(sum(float(o.get("final_total", o.get("total", 0)) or 0) for o in food_orders_today), 2)
    membership_revenue_today = round(sum(float(p.get("amount", 0) or 0) for p in membership_payments_today), 2)
    today_revenue = round(table_revenue_today + food_only_revenue + membership_revenue_today, 2)
    today_snacks_revenue = round(
        sum(float(s.get("snacks_amount", 0) or 0) for s in completed_today) + food_only_revenue,
        2,
    )

    credit_added_today = round(sum(
        int(x.get("amount_paise", 0) or 0) for x in credit_ledger_today
    ) / 100, 2)
    credit_recovered_today = round(sum(
        float(p.get("amount", 0) or 0) for p in credit_recovery_payments
    ), 2)
    today_expenses = round(sum(
        float(expense.get("amount", 0) or 0) for expense in expenses_today
    ), 2)
    cash_collected_today = round(
        sum(float(p.get("amount", 0) or 0) for p in session_payments)
        + sum(float(p.get("amount", 0) or 0) for p in membership_payments_today)
        + sum(float(o.get("final_total", o.get("total", 0)) or 0) for o in food_orders_today)
        + sum(float(p.get("amount", 0) or 0) for p in all_credit_payments),
        2,
    )

    today_sessions = len(completed_today) + active_table_sessions + active_ps5_sessions
    response = {
        "today_revenue": today_revenue,
        "today_expenses": today_expenses,
        "cash_collected": cash_collected_today,
        "credit_added": credit_added_today,
        "credit_recovered": credit_recovered_today,
        "membership_revenue": membership_revenue_today,
        "active_sessions": active_table_sessions + active_ps5_sessions,
        "active_table_sessions": active_table_sessions,
        "active_ps5_sessions": active_ps5_sessions,
        "available_tables": available,
        "occupied_tables": occupied,
        "available_ps5": available_ps5,
        "snacks_revenue": today_snacks_revenue,
        "today_sessions": today_sessions,
        "total_tables": len(regular_tables),
        "total_ps5": len(ps5_stations),
    }
    if not has_permission(user, "view_dashboard_financials"):
        for key in ("today_revenue", "today_expenses", "cash_collected", "credit_added", "credit_recovered", "membership_revenue", "snacks_revenue"):
            response[key] = None
    return response

@api.get("/dashboard/charts")
async def dashboard_charts(user=Depends(require_permission("view_dashboard"))):
    # Daily revenue for last 7 days
    now = datetime.now(timezone.utc)
    daily_start = (now - timedelta(days=6)).replace(
    hour=0,
    minute=0,
    second=0,
    microsecond=0
)
    daily_end = now + timedelta(days=1)

    recent_sessions = await timed_dashboard_query(
        "charts_daily_revenue",
        db.sessions.find(
            {
                "status": "completed",
                "ended_at": {
                    "$gte": iso(daily_start),
                    "$lt": iso(daily_end)
                }
            },
            {
                "_id": 0,
                "ended_at": 1,
                "grand_total": 1
            }
        ).to_list(2000),
    )

    membership_payments = await timed_dashboard_query(
        "charts_membership_revenue",
        db.payments.find(
            {
                "source_type": "membership",
                "created_at": {
                    "$gte": iso(daily_start),
                    "$lt": iso(daily_end)
                }
            },
            {"_id": 0, "created_at": 1, "amount": 1}
        ).to_list(2000),
    )

    daily_map = {}

    for r in recent_sessions:
        ended_at = r.get("ended_at")

        if not ended_at:
            continue

        try:
            day_key = datetime.fromisoformat(ended_at).date()
        except Exception:
            continue

        if day_key not in daily_map:
            daily_map[day_key] = {
                "revenue": 0.0,
                "sessions": 0
            }

        daily_map[day_key]["revenue"] += float(
            r.get("grand_total", 0)
        )

        daily_map[day_key]["sessions"] += 1

    for payment in membership_payments:
        created_at = payment.get("created_at")
        if not created_at:
            continue
        try:
            day_key = datetime.fromisoformat(created_at).date()
        except Exception:
            continue
        if day_key not in daily_map:
            daily_map[day_key] = {"revenue": 0.0, "sessions": 0}
        daily_map[day_key]["revenue"] += float(payment.get("amount", 0))

    daily = []

    for i in range(6, -1, -1):
        d = (now - timedelta(days=i)).date()

        data = daily_map.get(
            d,
            {
                "revenue": 0.0,
                "sessions": 0
            }
        )

        daily.append({
            "date": d.strftime("%a"),
            "revenue": round(data["revenue"], 2),
            "sessions": data["sessions"]
        })
    # Snack sales — top 5
    pipeline = [
        {"$match": {"status": "completed"}},
        {"$unwind": "$snacks"},
        {"$group": {"_id": "$snacks.name", "qty": {"$sum": "$snacks.quantity"}, "revenue": {"$sum": "$snacks.subtotal"}}},
        {"$sort": {"qty": -1}},
        {"$limit": 5},
    ]

    # Peak hours
    pipeline2 = [
        {"$match": {"status": "completed", "start_time": {"$ne": None}}},
        {"$project": {"hour": {"$hour": {"$dateFromString": {"dateString": "$start_time"}}}}},
        {"$group": {"_id": "$hour", "count": {"$sum": 1}}},
        {"$sort": {"_id": 1}},
    ]
    
    snacks_agg, hours_agg = await asyncio.gather(
        timed_dashboard_query(
            "charts_snack_sales",
            db.sessions.aggregate(pipeline).to_list(10),
        ),
        timed_dashboard_query(
            "charts_peak_hours",
            db.sessions.aggregate(pipeline2).to_list(24),
        ),
    )

    snack_sales = [{"name": x["_id"], "qty": x["qty"], "revenue": round(x["revenue"], 2)} for x in snacks_agg]
    peak = [{"hour": f"{x['_id']:02d}:00", "sessions": x["count"]} for x in hours_agg]
    if not has_permission(user, "view_dashboard_financials"):
        for item in daily: item["revenue"] = None
        for item in snack_sales: item["revenue"] = None
    return {"daily": daily, "snack_sales": snack_sales, "peak_hours": peak}

@api.get("/dashboard/recent")
async def dashboard_recent(user=Depends(require_permission("view_dashboard"))):
    sessions, bills = await asyncio.gather(
    db.sessions.find(
        {},
        {"_id": 0}
    ).sort("start_time", -1).limit(5).to_list(5),

    db.sessions.find(
        {"status": "completed"},
        {"_id": 0}
    ).sort("ended_at", -1).limit(5).to_list(5),
)
    return {"sessions": sessions, "bills": bills}

# ---- Reports ----
@api.get("/reports")
async def reports(
    period: str = Query("daily"),
    start: Optional[str] = None,
    end: Optional[str] = None,
    user=Depends(require_permission("view_reports"))
):
    d_start, d_end = _period_range(period, start, end)

    sessions = await db.sessions.find(
        {
            "status": "completed",
            "ended_at": {
                "$gte": iso(d_start),
                "$lt": iso(d_end)
            }
        },
        {"_id": 0}
    ).to_list(5000)

    # Food-only sales
    food_orders = await db.food_orders.find(
        {
            "status": "completed",
            "paid_at": {
                "$gte": iso(d_start),
                "$lt": iso(d_end)
            }
        },
        {"_id": 0}
    ).to_list(5000)

    # Membership purchases are recorded in db.payments.
    membership_payments = await db.payments.find(
        {
            "source_type": "membership",
            "created_at": {
                "$gte": iso(d_start),
                "$lt": iso(d_end)
            }
        },
        {"_id": 0}
    ).sort("created_at", -1).to_list(5000)
    membership_revenue = round(
        sum(float(p.get("amount", 0)) for p in membership_payments),
        2
    )

    # Customer credit repayments become revenue only when money is actually received.
    customer_credit_payments = await db.payments.find(
        {
            "source_type": "customer_credit_payment",
            "created_at": {"$gte": iso(d_start), "$lt": iso(d_end)}
        },
        {"_id": 0}
    ).sort("created_at", -1).to_list(10000)
    customer_credit_revenue = round(
        sum(float(p.get("amount", 0)) for p in customer_credit_payments), 2
    )
    credit_bills = await db.customer_credit_invoices.find(
        {"created_at": {"$gte": iso(d_start), "$lt": iso(d_end)}},
        {"_id": 0}
    ).sort("created_at", -1).to_list(10000)
    for bill in credit_bills:
        bill["customer_name"] = bill.get("customer_name_at_time") or "Customer"
        bill["amount"] = _paise_to_money(bill.get("amount_paise", 0))
        bill["remaining"] = _paise_to_money(bill.get("remaining_paise", 0))
        bill["bill_label"] = f"Added to Credit — {bill['customer_name']}"

    # Tag session rows with their settlement type so the Revenue > Bills table
    # can distinguish normal paid bills from bills transferred to customer credit.
    credit_by_session = {
        bill.get("session_id"): bill
        for bill in credit_bills
        if bill.get("session_id")
    }
    for session in sessions:
        credit_bill = credit_by_session.get(session.get("id"))
        session["billing_type"] = "credit" if credit_bill else "paid"
        session["credit_customer_name"] = (
            credit_bill.get("customer_name") if credit_bill else None
        )
        session["credit_reference"] = (
            credit_bill.get("credit_reference") if credit_bill else None
        )

    # Session payments are the actual cash/UPI/card collections. A session settled
    # to customer credit has no session payment here, so its invoice is not revenue yet.
    session_payments = await db.payments.find(
        {
            "session_id": {"$in": [x.get("id") for x in sessions if x.get("id")]},
            "source_type": {"$ne": "customer_credit_payment"},
            "created_at": {"$gte": iso(d_start), "$lt": iso(d_end)}
        },
        {"_id": 0}
    ).to_list(10000)
    table_revenue = round(sum(float(p.get("amount", 0)) for p in session_payments), 2)

    total_sessions = len(sessions)

    # Snacks attached to table sessions
    session_snack_revenue = round(
        sum(float(s.get("snacks_amount", 0)) for s in sessions),
        2
    )

    # Food-only revenue
    food_only_revenue = round(
        sum(float(o.get("final_total", o.get("total", 0))) for o in food_orders),
        2
    )

    # Combined snack revenue
    snack_revenue = round(
        session_snack_revenue + food_only_revenue,
        2
    )

    # Total revenue
    total_revenue = round(
        table_revenue
        + food_only_revenue
        + membership_revenue
        + customer_credit_revenue,
        2
    )

    avg_duration = round(sum(s.get("duration_minutes", 0) for s in sessions) / total_sessions, 1) if total_sessions else 0
    # best tables
    table_totals = {}
    for s in sessions:
        k = s.get("table_number", "?")
        table_totals[k] = table_totals.get(k, 0) + s.get("grand_total", 0)
    best_tables = sorted([{"table": k, "revenue": round(v, 2)} for k, v in table_totals.items()], key=lambda x: -x["revenue"])[:5]
        # Best snacks
    snack_totals = {}

    # Snacks sold with table sessions
    for s in sessions:
        for item in s.get("snacks", []):
            n = item["name"]

            snack_totals[n] = snack_totals.get(
                n,
                {"qty": 0, "revenue": 0}
            )

            snack_totals[n]["qty"] += int(
                item.get("quantity", 0)
            )

            snack_totals[n]["revenue"] += float(
                item.get("subtotal", 0)
            )

        # Food-only snacks
    for order in food_orders:
        for item in order.get("items", []):
            n = item["name"]

            snack_totals[n] = snack_totals.get(
                n,
                {"qty": 0, "revenue": 0}
            )

            snack_totals[n]["qty"] += int(
                item.get("quantity", 0)
            )

            snack_totals[n]["revenue"] += float(
                item.get("subtotal", 0)
            )

    # Best snacks
    best_snacks = sorted(
        [
            {
                "name": n,
                **v,
                "revenue": round(v["revenue"], 2)
            }
            for n, v in snack_totals.items()
        ],
        key=lambda x: -x["qty"],
    )[:5]


    # Detailed snack sales
    snack_details = []

    # Table sessions
    for s in sessions:
        snacks = s.get("snacks", [])

        if not snacks:
            continue

        snack_list = []
        total_qty = 0
        snack_detail_revenue = 0

        for item in snacks:
            quantity = int(item.get("quantity", 0))
            revenue = float(item.get("subtotal", 0))

            snack_list.append({
                "name": item.get("name", ""),
                "quantity": quantity,
            })

            total_qty += quantity
            snack_detail_revenue += revenue

        snack_details.append({
            "source": "table",
            "table_number": s.get("table_number", "?"),
            "customer_name": s.get("customer_name", ""),
            "snacks": snack_list,
            "total_qty": total_qty,
            "revenue": round(snack_detail_revenue, 2),
            "sold_at": s.get(
                "ended_at",
                s.get("start_time", "")
            ),
        })


    # Food Only orders
    for order in food_orders:
        items = order.get("items", [])

        if not items:
            continue

        snack_list = []
        total_qty = 0
        snack_detail_revenue = 0
        for item in items:
            quantity = int(item.get("quantity", 0))
            revenue = float(item.get("subtotal", 0))

            snack_list.append({
                "name": item.get("name", ""),
                "quantity": quantity,
            })

            total_qty += quantity
            snack_detail_revenue += revenue

        snack_details.append({
            "source": "food_only",
            "table_number": "Food Only",
            "customer_name": order.get("customer_name", ""),
            "snacks": snack_list,
            "total_qty": total_qty,
            "revenue": round(snack_detail_revenue, 2),
            "sold_at": order.get(
                "paid_at",
                order.get("created_at", "")
            ),
        })


    # Sort all snack sales
    snack_details.sort(
        key=lambda x: x.get("sold_at", ""),
        reverse=True
    )


    # Count customers
    customers = len({
        name.strip().lower()
        for name in (
            [s.get("customer_name", "") for s in sessions]
            + [o.get("customer_name", "") for o in food_orders]
            + [p.get("customer_name", "") for p in membership_payments]
        )
        if name and name.strip()
    })


    response = {
        "period": period,
        "start": iso(d_start),
        "end": iso(d_end),
        "total_sessions": total_sessions,
        "total_revenue": total_revenue,
        "table_revenue": table_revenue,
        "snack_revenue": snack_revenue,
        "food_only_revenue": food_only_revenue,
        "food_only_orders": len(food_orders),
        "membership_revenue": membership_revenue,
        "membership_payments": membership_payments,
        "customer_credit_revenue": customer_credit_revenue,
        "customer_credit_payments": customer_credit_payments,
        "avg_duration_min": avg_duration,
        "best_tables": best_tables,
        "best_snacks": best_snacks,
        "snack_details": snack_details,
        "total_customers": customers,
        "sessions": sessions,
    }
    if not has_permission(user, "view_revenue"):
        for key in ("total_revenue", "table_revenue", "snack_revenue", "food_only_revenue", "membership_revenue", "customer_credit_revenue"):
            response[key] = None
        response["membership_payments"] = []
        response["customer_credit_payments"] = []
        response["best_snacks"] = [{"name": item.get("name"), "qty": item.get("qty"), "revenue": None} for item in best_snacks]
        response["best_tables"] = [{**item, "revenue": None} for item in best_tables]
        response["snack_details"] = []
        for row in response["sessions"]:
            for key in ("table_amount", "snacks_amount", "total_amount", "final_total", "amount_paid"):
                row.pop(key, None)
    if not has_permission(user, "view_customer_sensitive_data"):
        for row in response["sessions"]:
            row.pop("customer_name", None)
        for row in response["snack_details"]:
            row.pop("customer_name", None)
    return response

# ---- Expense Category Management ----

def _clean_category_name(name: str) -> str:
    return " ".join((name or "").strip().split())


def _category_response(category: dict) -> dict:
    return {
        "id": category["id"],
        "name": category["name"],
        "active": category.get("active", True),
        "sort_order": category.get("sort_order", 0),
        "subcategories": [
            {
                "id": s["id"],
                "name": s["name"],
                "active": s.get("active", True),
            }
            for s in category.get("subcategories", [])
        ],
        "created_at": category.get("created_at"),
        "updated_at": category.get("updated_at"),
    }


async def _find_expense_category(category_id: str):
    category = await db.expense_categories.find_one(
        {"id": category_id},
        {"_id": 0}
    )

    if not category:
        raise HTTPException(
            status_code=404,
            detail="Expense category not found"
        )

    return category


@api.get("/expenses/categories")
async def list_expense_categories(
    user=Depends(require_permission("view_expenses"))
):
    categories = await db.expense_categories.find(
        {"active": True},
        {"_id": 0}
    ).sort("sort_order", 1).to_list(500)

    result = {}

    for category in categories:
        result[category["name"]] = [
            s["name"]
            for s in category.get("subcategories", [])
            if s.get("active", True)
        ]

    return {
        "categories": result,
        "payment_methods": PAYMENT_METHODS,
    }


@api.get("/expenses/category-management")
async def expense_category_management(
    user=Depends(require_permission("view_expenses"))
):
    categories = await db.expense_categories.find(
        {},
        {"_id": 0}
    ).sort("sort_order", 1).to_list(500)

    return {
        "categories": [
            _category_response(c)
            for c in categories
        ]
    }


@api.post("/expenses/categories")
async def create_expense_category(
    body: ExpenseCategoryCreate,
    user=Depends(require_permission("expenses_manage_setup"))
):
    name = _clean_category_name(body.name)

    if not name:
        raise HTTPException(
            status_code=400,
            detail="Category name is required"
        )

    existing = await db.expense_categories.find_one({
        "name": {
            "$regex": f"^{name}$",
            "$options": "i"
        }
    })

    if existing:
        raise HTTPException(
            status_code=400,
            detail="Category already exists"
        )

    last = await db.expense_categories.find_one(
        {},
        sort=[("sort_order", -1)]
    )

    sort_order = (
        int(last.get("sort_order", 0)) + 1
        if last else 1
    )

    now = iso(now_utc())

    category = {
        "id": str(uuid.uuid4()),
        "name": name,
        "active": True,
        "sort_order": sort_order,
        "subcategories": [],
        "created_at": now,
        "updated_at": now,
    }

    await db.expense_categories.insert_one(
        category.copy()
    )
    await record_activity(user, "expense_category.created", "expenses", f'Created expense category {name}', {"record_type":"expense_category", "record_id":category["id"], "new":_category_response(category)})
    return _category_response(category)


@api.put("/expenses/categories/{category_id}")
async def update_expense_category(
    category_id: str,
    body: ExpenseCategoryUpdate,
    user=Depends(require_permission("expenses_manage_setup"))
):
    category = await _find_expense_category(category_id)

    new_name = _clean_category_name(body.name)

    if not new_name:
        raise HTTPException(
            status_code=400,
            detail="Category name is required"
        )

    old_name = category["name"]

    if new_name.lower() != old_name.lower():
        duplicate = await db.expense_categories.find_one({
            "name": {
                "$regex": f"^{new_name}$",
                "$options": "i"
            },
            "id": {"$ne": category_id}
        })

        if duplicate:
            raise HTTPException(
                status_code=400,
                detail="Category already exists"
            )

    await db.expense_categories.update_one(
        {"id": category_id},
        {
            "$set": {
                "name": new_name,
                "updated_at": iso(now_utc())
            }
        }
    )

    if old_name != new_name:
        await db.expenses.update_many(
            {"category": old_name},
            {"$set": {"category": new_name}}
        )

        await db.recurring_expenses.update_many(
            {"category": old_name},
            {"$set": {"category": new_name}}
        )

    updated_category = await _find_expense_category(category_id)
    await record_activity(user, "expense_category.updated", "expenses", f'Renamed expense category {old_name} to {new_name}', {"record_type":"expense_category", "record_id":category_id, "old":{"name":old_name}, "new":_category_response(updated_category)})
    return updated_category


@api.delete("/expenses/categories/{category_id}")
async def archive_expense_category(
    category_id: str,
    user=Depends(require_permission("expenses_manage_setup"))
):
    category = await _find_expense_category(category_id)

    if not category.get("active", True):
        raise HTTPException(
            status_code=400,
            detail="Category is already archived"
        )

    await db.expense_categories.update_one(
        {"id": category_id},
        {
            "$set": {
                "active": False,
                "updated_at": iso(now_utc())
            }
        }
    )
    await record_activity(user, "expense_category.archived", "expenses", f'Archived expense category {category["name"]}', {"record_type":"expense_category", "record_id":category_id, "old":{"active":True}, "new":{"active":False}})
    return {
        "ok": True,
        "message": "Category archived"
    }


@api.post(
    "/expenses/categories/{category_id}/subcategories"
)
async def create_expense_subcategory(
    category_id: str,
    body: ExpenseSubcategoryCreate,
    user=Depends(require_permission("expenses_manage_setup"))
):
    category = await _find_expense_category(category_id)

    if not category.get("active", True):
        raise HTTPException(
            status_code=400,
            detail="Cannot modify an archived category"
        )

    name = _clean_category_name(body.name)

    if not name:
        raise HTTPException(
            status_code=400,
            detail="Sub-category name is required"
        )

    for sub in category.get("subcategories", []):
        if sub["name"].lower() == name.lower():
            raise HTTPException(
                status_code=400,
                detail="Sub-category already exists"
            )

    subcategory = {
        "id": str(uuid.uuid4()),
        "name": name,
        "active": True,
        "created_at": iso(now_utc()),
    }

    await db.expense_categories.update_one(
        {"id": category_id},
        {
            "$push": {
                "subcategories": subcategory
            },
            "$set": {
                "updated_at": iso(now_utc())
            }
        }
    )
    await record_activity(user, "expense_subcategory.created", "expenses", f'Added subcategory {name} to {category["name"]}', {"record_type":"expense_category", "record_id":category_id, "subcategory":subcategory})
    return subcategory


@api.put(
    "/expenses/categories/{category_id}/subcategories/{subcategory_id}"
)
async def update_expense_subcategory(
    category_id: str,
    subcategory_id: str,
    body: ExpenseSubcategoryUpdate,
    user=Depends(require_permission("expenses_manage_setup"))
):
    category = await _find_expense_category(category_id)

    new_name = _clean_category_name(body.name)

    if not new_name:
        raise HTTPException(
            status_code=400,
            detail="Sub-category name is required"
        )

    target = None

    for sub in category.get("subcategories", []):
        if sub["id"] == subcategory_id:
            target = sub
            break

    if not target:
        raise HTTPException(
            status_code=404,
            detail="Sub-category not found"
        )

    old_name = target["name"]

    await db.expense_categories.update_one(
        {
            "id": category_id,
            "subcategories.id": subcategory_id
        },
        {
            "$set": {
                "subcategories.$.name": new_name,
                "updated_at": iso(now_utc())
            }
        }
    )

    if old_name != new_name:
        await db.expenses.update_many(
            {
                "category": category["name"],
                "subcategory": old_name
            },
            {
                "$set": {
                    "subcategory": new_name
                }
            }
        )

        await db.recurring_expenses.update_many(
            {
                "category": category["name"],
                "subcategory": old_name
            },
            {
                "$set": {
                    "subcategory": new_name
                }
            }
        )

    await record_activity(user, "expense_subcategory.updated", "expenses", f'Renamed subcategory {old_name} to {new_name} in {category["name"]}', {"record_type":"expense_category", "record_id":category_id, "subcategory_id":subcategory_id, "old":{"name":old_name}, "new":{"name":new_name}})
    return {
        "id": subcategory_id,
        "name": new_name,
        "active": target.get("active", True)
    }


@api.delete(
    "/expenses/categories/{category_id}/subcategories/{subcategory_id}"
)
async def archive_expense_subcategory(
    category_id: str,
    subcategory_id: str,
    user=Depends(require_permission("expenses_manage_setup"))
):
    category = await _find_expense_category(category_id)

    target = None

    for sub in category.get("subcategories", []):
        if sub["id"] == subcategory_id:
            target = sub
            break

    if not target:
        raise HTTPException(
            status_code=404,
            detail="Sub-category not found"
        )

    await db.expense_categories.update_one(
        {
            "id": category_id,
            "subcategories.id": subcategory_id
        },
        {
            "$set": {
                "subcategories.$.active": False,
                "updated_at": iso(now_utc())
            }
        }
    )
    await record_activity(user, "expense_subcategory.archived", "expenses", f'Archived subcategory {target["name"]} in {category["name"]}', {"record_type":"expense_category", "record_id":category_id, "subcategory_id":subcategory_id, "old":{"active":True}, "new":{"active":False}})
    return {
        "ok": True,
        "message": "Sub-category archived"
    }

# ---- Expenses ----
def _parse_date(d: Optional[str]) -> datetime:
    if not d:
        return now_utc()

    try:
        parsed = datetime.fromisoformat(d.replace("Z", "+00:00"))

        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=get_club_timezone())

        return parsed.astimezone(timezone.utc)

    except Exception:
        parsed = datetime.strptime(d, "%Y-%m-%d")
        parsed = parsed.replace(tzinfo=get_club_timezone())
        return parsed.astimezone(timezone.utc)
    
@api.get("/expenses")
async def list_expenses(
    start: Optional[str] = None, end: Optional[str] = None,
    category: Optional[str] = None, vendor_id: Optional[str] = None,
    payment_method: Optional[str] = None,
    user=Depends(require_permission("view_expenses")),
):
    q = {}
    if start or end:
        q["date"] = {}
        if start:
            q["date"]["$gte"] = iso(_parse_date(start))

        if end:
            end_date = date.fromisoformat(end) + timedelta(days=1)
            end_local = datetime.combine(
                end_date,
                datetime.min.time(),
                tzinfo=get_club_timezone()
            )
            q["date"]["$lt"] = iso(end_local.astimezone(timezone.utc))
    if category: q["category"] = category
    if vendor_id: q["vendor_id"] = vendor_id
    if payment_method: q["payment_method"] = payment_method
    rows = await db.expenses.find(q, {"_id": 0}).sort("date", -1).to_list(5000)
    return rows

@api.post("/expenses")
async def create_expense(body: ExpenseIn, user=Depends(require_permission("expenses_create"))):
    doc = {
        "id": str(uuid.uuid4()),
        "date": iso(_parse_date(body.date)),
        "category": body.category,
        "subcategory": body.subcategory or "",
        "amount": float(body.amount),
        "payment_method": (body.payment_method or "cash").lower(),
        "vendor_id": body.vendor_id,
        "vendor_name": body.vendor_name or "",
        "notes": body.notes or "",
        "bill_url": body.bill_url or "",
        "recurring": bool(body.recurring),
        "recurring_frequency": body.recurring_frequency,
        "created_by": user["id"],
        "created_at": iso(now_utc()),
    }
    await db.expenses.insert_one(doc.copy())
    await record_activity(user, "expense.created", "expenses", f'Added expense {doc["category"]} — {doc["amount"]:.2f}', {"record_type":"expense", "record_id":doc["id"], "new":doc})
    return {k: v for k, v in doc.items() if k != "_id"}

@api.put("/expenses/{expense_id}")
async def update_expense(expense_id: str, body: ExpenseUpdate, user=Depends(require_permission("expenses_edit"))):
    update = {k: v for k, v in body.model_dump().items() if v is not None}
    if "date" in update:
        update["date"] = iso(_parse_date(update["date"]))
    if not update:
        raise HTTPException(status_code=400, detail="No fields to update")
    before = await db.expenses.find_one({"id": expense_id}, {"_id": 0})
    res = await db.expenses.update_one({"id": expense_id}, {"$set": update})
    if res.matched_count == 0:
        raise HTTPException(status_code=404, detail="Expense not found")
    updated = await db.expenses.find_one({"id": expense_id}, {"_id": 0})
    await record_activity(user, "expense.updated", "expenses", f'Updated expense {(updated or {}).get("category", expense_id)} — {(updated or {}).get("amount", 0)}', {"record_type":"expense", "record_id":expense_id, "old":before, "new":updated})
    return updated

@api.delete("/expenses/{expense_id}")
async def delete_expense(expense_id: str, user=Depends(require_permission("expenses_delete"))):
    before = await db.expenses.find_one({"id": expense_id}, {"_id": 0})
    res = await db.expenses.delete_one({"id": expense_id})
    if res.deleted_count:
        await record_activity(user, "expense.deleted", "expenses", f'Deleted expense {(before or {}).get("category", expense_id)} — {(before or {}).get("amount", 0)}', {"record_type":"expense", "record_id":expense_id, "old":before})
    return {"deleted": res.deleted_count}

# ---- Vendors ----
@api.get("/vendors")
async def list_vendors(user=Depends(require_permission("view_expenses"))):
    return await db.vendors.find({}, {"_id": 0}).sort("name", 1).to_list(1000)

@api.post("/vendors")
async def create_vendor(body: VendorIn, user=Depends(require_permission("expenses_manage_setup"))):
    doc = {"id": str(uuid.uuid4()), **body.model_dump(), "created_at": iso(now_utc())}
    await db.vendors.insert_one(doc.copy())
    await record_activity(user, "vendor.created", "expenses", f'Added vendor {doc.get("name", "")}', {"record_type":"vendor", "record_id":doc["id"], "new":doc})
    return {k: v for k, v in doc.items() if k != "_id"}

@api.put("/vendors/{vendor_id}")
async def update_vendor(vendor_id: str, body: VendorIn, user=Depends(require_permission("expenses_manage_setup"))):
    before = await db.vendors.find_one({"id": vendor_id}, {"_id": 0})
    res = await db.vendors.update_one({"id": vendor_id}, {"$set": body.model_dump()})
    if res.matched_count == 0:
        raise HTTPException(status_code=404, detail="Vendor not found")
    updated = await db.vendors.find_one({"id": vendor_id}, {"_id": 0})
    await record_activity(user, "vendor.updated", "expenses", f'Updated vendor {updated.get("name", vendor_id)}', {"record_type":"vendor", "record_id":vendor_id, "old":before, "new":updated})
    return updated

@api.delete("/vendors/{vendor_id}")
async def delete_vendor(vendor_id: str, user=Depends(require_permission("expenses_manage_setup"))):
    before = await db.vendors.find_one({"id": vendor_id}, {"_id": 0})
    res = await db.vendors.delete_one({"id": vendor_id})
    if res.deleted_count:
        await record_activity(user, "vendor.deleted", "expenses", f'Deleted vendor {(before or {}).get("name", vendor_id)}', {"record_type":"vendor", "record_id":vendor_id, "old":before})
    return {"deleted": res.deleted_count}

# ---- Recurring Expenses ----
def _compute_next_run(freq: str, day_of_month: int, base: datetime) -> datetime:
    if freq == "weekly":
        return base + timedelta(days=7)
    if freq == "yearly":
        try:
            return base.replace(year=base.year + 1)
        except ValueError:
            return base + timedelta(days=365)
    # monthly (default)
    year, month = base.year, base.month + 1
    if month > 12:
        month = 1; year += 1
    try:
        return base.replace(year=year, month=month, day=min(day_of_month, 28))
    except ValueError:
        return base + timedelta(days=30)

@api.get("/recurring-expenses")
async def list_recurring(user=Depends(require_permission("view_expenses"))):
    return await db.recurring_expenses.find({}, {"_id": 0}).sort("name", 1).to_list(500)

@api.post("/recurring-expenses")
async def create_recurring(body: RecurringIn, user=Depends(require_permission("expenses_manage_setup"))):
    now = now_utc()
    next_run = now.replace(day=min(body.day_of_month, 28))
    if next_run < now:
        next_run = _compute_next_run(body.frequency, body.day_of_month, now)
    doc = {
        "id": str(uuid.uuid4()),
        **body.model_dump(),
        "next_run": iso(next_run),
        "last_generated": None,
        "created_at": iso(now),
    }
    await db.recurring_expenses.insert_one(doc.copy())
    await record_activity(user, "recurring_expense.created", "expenses", f'Created recurring expense {doc.get("name") or doc.get("category", "")}', {"record_type":"recurring_expense", "record_id":doc["id"], "new":doc})
    return {k: v for k, v in doc.items() if k != "_id"}

@api.put("/recurring-expenses/{rec_id}")
async def update_recurring(rec_id: str, body: RecurringIn, user=Depends(require_permission("expenses_manage_setup"))):
    before = await db.recurring_expenses.find_one({"id": rec_id}, {"_id": 0})
    res = await db.recurring_expenses.update_one({"id": rec_id}, {"$set": body.model_dump()})
    if res.matched_count == 0:
        raise HTTPException(status_code=404, detail="Not found")
    updated = await db.recurring_expenses.find_one({"id": rec_id}, {"_id": 0})
    await record_activity(user, "recurring_expense.updated", "expenses", f'Updated recurring expense {updated.get("name") or updated.get("category", rec_id)}', {"record_type":"recurring_expense", "record_id":rec_id, "old":before, "new":updated})
    return updated

@api.delete("/recurring-expenses/{rec_id}")
async def delete_recurring(rec_id: str, user=Depends(require_permission("expenses_manage_setup"))):
    before = await db.recurring_expenses.find_one({"id": rec_id}, {"_id": 0})
    res = await db.recurring_expenses.delete_one({"id": rec_id})
    if res.deleted_count:
        await record_activity(user, "recurring_expense.deleted", "expenses", f'Deleted recurring expense {(before or {}).get("name") or (before or {}).get("category", rec_id)}', {"record_type":"recurring_expense", "record_id":rec_id, "old":before})
    return {"deleted": res.deleted_count}

@api.post("/recurring-expenses/run-due")
async def run_due_recurring(user=Depends(require_permission("expenses_manage_setup"))):
    """Generate expenses for all due recurring items."""
    now = now_utc()
    due = await db.recurring_expenses.find({"active": True, "next_run": {"$lte": iso(now)}}, {"_id": 0}).to_list(500)
    generated = 0
    for r in due:
        exp = {
            "id": str(uuid.uuid4()),
            "date": iso(now),
            "category": r["category"],
            "subcategory": r.get("subcategory") or "",
            "amount": float(r["amount"]),
            "payment_method": r.get("payment_method", "cash"),
            "vendor_id": r.get("vendor_id"),
            "vendor_name": r.get("vendor_name", ""),
            "notes": f"(Auto) {r.get('notes','')}",
            "bill_url": "",
            "recurring": True,
            "recurring_frequency": r["frequency"],
            "created_by": user["id"],
            "created_at": iso(now),
            "recurring_source": r["id"],
        }
        await db.expenses.insert_one(exp.copy())
        next_run = _compute_next_run(r["frequency"], r.get("day_of_month", 1), now)
        await db.recurring_expenses.update_one(
            {"id": r["id"]}, {"$set": {"last_generated": iso(now), "next_run": iso(next_run)}}
        )
        generated += 1
    await _record_endpoint_activity(user, "expense.recurring_generated", "expenses", "Generated due recurring expenses", locals())
    return {"generated": generated}

# ---- Financial Report endpoints ----
def _period_range(period: str, start: Optional[str] = None, end: Optional[str] = None):
    def parse_start(value: str) -> datetime:
        if len(value) == 10:
            local_dt = datetime.combine(
                date.fromisoformat(value),
                datetime.min.time(),
                tzinfo=get_club_timezone()
            )
            return local_dt.astimezone(timezone.utc)

        dt = datetime.fromisoformat(value.replace("Z", "+00:00"))

        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=get_club_timezone())

        return dt.astimezone(timezone.utc)

    def parse_end(value: str) -> datetime:
        if len(value) == 10:
            next_day = date.fromisoformat(value) + timedelta(days=1)

            local_dt = datetime.combine(
                next_day,
                datetime.min.time(),
                tzinfo=get_club_timezone()
            )
            return local_dt.astimezone(timezone.utc)

        dt = datetime.fromisoformat(value.replace("Z", "+00:00"))

        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=get_club_timezone())

        return dt.astimezone(timezone.utc)

    if start or end:
        try:
            d_start = (
                parse_start(start)
                if start
                else datetime.min.replace(tzinfo=timezone.utc)
            )

            d_end = (
                parse_end(end)
                if end
                else datetime.max.replace(tzinfo=timezone.utc)
            )

        except (ValueError, TypeError, OverflowError) as exc:
            raise HTTPException(
                status_code=400,
                detail="Invalid date range. Use YYYY-MM-DD or a valid ISO 8601 datetime."
            ) from exc

        if d_start >= d_end:
            raise HTTPException(
                status_code=400,
                detail="End date must be after start date"
            )

        return d_start, d_end

    if period == "yesterday":
        yesterday = local_now().date() - timedelta(days=1)
        return local_day_range(yesterday)

    if period == "weekly":
        now = now_utc()
        return now - timedelta(days=7), now

    if period == "monthly":
        now = now_utc()
        return now - timedelta(days=30), now

    return local_day_range()

@api.get("/reports/pnl")
async def profit_and_loss(period: str = "monthly", start: Optional[str] = None, end: Optional[str] = None, user=Depends(require_permission("view_profit"))):
    d_start, d_end = _period_range(period, start, end)
    # Revenue = completed sessions in range
    sessions = await db.sessions.find(
        {"status": "completed", "ended_at": {"$gte": iso(d_start), "$lt": iso(d_end)}}, {"_id": 0}
    ).to_list(10000)
    table_revenue = round(sum(s.get("table_amount", 0) for s in sessions), 2)
    snack_revenue = round(sum(s.get("snacks_amount", 0) for s in sessions), 2)
    food_orders = await db.food_orders.find(
        {
            "status": "completed",
            "paid_at": {
                "$gte": iso(d_start),
                "$lt": iso(d_end)
            }
        },
        {"_id": 0}
    ).to_list(10000)

    session_payments = await db.payments.find(
        {
            "session_id": {"$in": [x.get("id") for x in sessions if x.get("id")]},
            "source_type": {"$ne": "customer_credit_payment"},
            "created_at": {"$gte": iso(d_start), "$lt": iso(d_end)}
        },
        {"_id": 0, "amount": 1}
    ).to_list(10000)
    table_revenue = round(sum(float(p.get("amount", 0)) for p in session_payments), 2)

    food_only_revenue = round(
        sum(
            float(
                o.get(
                    "final_total",
                    o.get("total", 0)
                )
            )
            for o in food_orders
        ),
        2
    )

    membership_payments = await db.payments.find(
        {
            "source_type": "membership",
            "created_at": {
                "$gte": iso(d_start),
                "$lt": iso(d_end)
            }
        },
        {"_id": 0}
    ).to_list(10000)
    membership_revenue = round(
        sum(float(p.get("amount", 0)) for p in membership_payments),
        2
    )

    customer_credit_payments = await db.payments.find(
        {
            "source_type": "customer_credit_payment",
            "created_at": {"$gte": iso(d_start), "$lt": iso(d_end)}
        },
        {"_id": 0, "amount": 1}
    ).to_list(10000)
    customer_credit_revenue = round(sum(float(p.get("amount", 0)) for p in customer_credit_payments), 2)

    gross_revenue = round(
        table_revenue + food_only_revenue + membership_revenue + customer_credit_revenue,
        2
    )
    # Expenses in range
    exps = await db.expenses.find(
        {"date": {"$gte": iso(d_start), "$lt": iso(d_end)}}, {"_id": 0}
    ).to_list(10000)
    total_expenses = round(sum(e.get("amount", 0) for e in exps), 2)
    net_profit = round(gross_revenue - total_expenses, 2)
    margin = round((net_profit / gross_revenue * 100), 2) if gross_revenue > 0 else 0.0
    # Expense breakdown by category
    by_cat = {}
    for e in exps:
        c = e.get("category", "Miscellaneous")
        by_cat[c] = by_cat.get(c, 0) + float(e.get("amount", 0))
    expense_breakdown = sorted(
        [{"category": k, "amount": round(v, 2)} for k, v in by_cat.items()],
        key=lambda x: -x["amount"],
    )
    # Monthly trend (last 6 months) — use club-local month boundaries
    trend = []

    current_local = local_now()
    current_month_index = current_local.year * 12 + current_local.month - 1

    for i in range(5, -1, -1):
        month_index = current_month_index - i

        year = month_index // 12
        month = (month_index % 12) + 1

        month_start_local = datetime(
            year, month, 1, 0, 0, 0,
            tzinfo=get_club_timezone()
        )

        next_month_index = month_index + 1
        next_year = next_month_index // 12
        next_month = (next_month_index % 12) + 1

        month_end_local = datetime(
            next_year, next_month, 1, 0, 0, 0,
            tzinfo=get_club_timezone()
        )

        # Current month should only include data up to now
        if i == 0:
            month_end_local = current_local

        month_start_utc = month_start_local.astimezone(timezone.utc)
        month_end_utc = month_end_local.astimezone(timezone.utc)

        rev = await db.sessions.find(
            {
                "status": "completed",
                "ended_at": {
                    "$gte": iso(month_start_utc),
                    "$lt": iso(month_end_utc)
                }
            },
            {"_id": 0}
        ).to_list(5000)

        exp_rows = await db.expenses.find(
            {
                "date": {
                    "$gte": iso(month_start_utc),
                    "$lt": iso(month_end_utc)
                }
            },
            {"_id": 0}
        ).to_list(5000)

        membership_month_payments = await db.payments.find(
            {
                "source_type": "membership",
                "created_at": {
                    "$gte": iso(month_start_utc),
                    "$lt": iso(month_end_utc)
                }
            },
            {"_id": 0, "amount": 1}
        ).to_list(5000)

        month_session_payments = await db.payments.find(
            {
                "session_id": {"$in": [x.get("id") for x in rev if x.get("id")]},
                "source_type": {"$ne": "customer_credit_payment"},
                "created_at": {"$gte": iso(month_start_utc), "$lt": iso(month_end_utc)}
            },
            {"_id": 0, "amount": 1}
        ).to_list(10000)
        month_credit_payments = await db.payments.find(
            {
                "source_type": "customer_credit_payment",
                "created_at": {"$gte": iso(month_start_utc), "$lt": iso(month_end_utc)}
            },
            {"_id": 0, "amount": 1}
        ).to_list(10000)
        revenue = (
            sum(float(x.get("amount", 0)) for x in month_session_payments)
            + sum(float(x.get("amount", 0)) for x in membership_month_payments)
            + sum(float(x.get("amount", 0)) for x in month_credit_payments)
        )
        expenses = sum(float(x.get("amount", 0)) for x in exp_rows)

        trend.append({
            "month": month_start_local.strftime("%b"),
            "revenue": round(revenue, 2),
            "expenses": round(expenses, 2),
            "profit": round(revenue - expenses, 2),
        })
    return {
        "period": period,
        "start": iso(d_start), "end": iso(d_end),
        "table_revenue": table_revenue,
        "food_only_revenue": food_only_revenue,
        "food_only_orders": len(food_orders),
        "snack_revenue": snack_revenue,
        "membership_revenue": membership_revenue,
        "customer_credit_revenue": customer_credit_revenue,
        "other_income": 0.0,
        "gross_revenue": gross_revenue,
        "total_expenses": total_expenses,
        "net_profit": net_profit,
        "margin_percent": margin,
        "expense_breakdown": expense_breakdown,
        "revenue_sources": [
            {"name": "Table", "value": table_revenue},
            {"name": "Snacks", "value": snack_revenue},
            {"name": "Memberships", "value": membership_revenue},
            {"name": "Customer Credit Payments", "value": customer_credit_revenue},
        ],
        "monthly_trend": trend,
    }

@api.get("/reports/expenses")
async def report_expenses(period: str = "monthly", start: Optional[str] = None, end: Optional[str] = None, user=Depends(require_permission("view_expenses"))):
    d_start, d_end = _period_range(period, start, end)
    exps = await db.expenses.find(
    {
        "date": {
            "$gte": iso(d_start),
            "$lt": iso(d_end)
        }
    },
    {"_id": 0}
).sort("date", -1).to_list(10000)

    total = round(sum(e.get("amount", 0) for e in exps), 2)
    # by category
    by_cat = {}
    for e in exps:
        c = e.get("category", "Misc")
        by_cat[c] = by_cat.get(c, 0) + float(e.get("amount", 0))
    by_category = sorted([{"category": k, "amount": round(v, 2)} for k, v in by_cat.items()], key=lambda x: -x["amount"])
    # by vendor
    by_v = {}
    for e in exps:
        v = e.get("vendor_name") or "Unassigned"
        by_v[v] = by_v.get(v, 0) + float(e.get("amount", 0))
    vendor_spending = sorted([{"vendor": k, "amount": round(v, 2)} for k, v in by_v.items()], key=lambda x: -x["amount"])[:10]
    # Monthly trend (6 months) — club-local month boundaries
    trend = []

    current_local = local_now()
    current_month_index = current_local.year * 12 + current_local.month - 1

    for i in range(5, -1, -1):
        month_index = current_month_index - i

        year = month_index // 12
        month = (month_index % 12) + 1

        month_start_local = datetime(
            year, month, 1,
            tzinfo=get_club_timezone()
        )

        next_month_index = month_index + 1
        next_year = next_month_index // 12
        next_month = (next_month_index % 12) + 1

        month_end_local = datetime(
            next_year, next_month, 1,
            tzinfo=get_club_timezone()
        )

        if i == 0:
            month_end_local = current_local

        month_start_utc = month_start_local.astimezone(timezone.utc)
        month_end_utc = month_end_local.astimezone(timezone.utc)

        exs = await db.expenses.find(
            {
                "date": {
                    "$gte": iso(month_start_utc),
                    "$lt": iso(month_end_utc)
                }
            },
            {"_id": 0}
        ).to_list(5000)

        trend.append({
            "month": month_start_local.strftime("%b"),
            "amount": round(
                sum(float(x.get("amount", 0)) for x in exs),
                2
            )
        })
    # Largest
    largest = sorted(exps, key=lambda x: -float(x.get("amount", 0)))[:10]
    # Recurring
    recurring = await db.recurring_expenses.find({"active": True}, {"_id": 0}).to_list(200)
    return {
        "period": period, "start": iso(d_start), "end": iso(d_end),
        "total": total,
        "count": len(exps),
        "by_category": by_category,
        "vendor_spending": vendor_spending,
        "monthly_trend": trend,
        "largest": largest,
        "recurring": recurring,
        "expenses": exps,
    }

@api.get("/reports/payments")
async def report_payments(
    period: str = "monthly",
    start: Optional[str] = None,
    end: Optional[str] = None,
    user=Depends(require_permission("view_revenue"))
):
    d_start, d_end = _period_range(period, start, end)

    payments = await db.payments.find(
        {
            "source_type": {"$ne": "customer_credit_payment"},
            "created_at": {
                "$gte": iso(d_start),
                "$lt": iso(d_end)
            }
        },
        {"_id": 0}
    ).sort("created_at", -1).to_list(10000)

    # Include actual customer-credit repayments. Credit invoices themselves are not payments.
    credit_payments = await db.payments.find(
        {
            "source_type": "customer_credit_payment",
            "created_at": {"$gte": iso(d_start), "$lt": iso(d_end)}
        },
        {"_id": 0}
    ).sort("created_at", -1).to_list(10000)
    for payment in credit_payments:
        payment["table_number"] = "Customer Credit"
        payment["customer_name"] = payment.get("customer_name") or "Customer"
        payment["payment_type"] = "Customer credit repayment"

    # Include Food Only payments
    food_orders = await db.food_orders.find(
        {
            "status": "completed",
            "paid_at": {
                "$gte": iso(d_start),
                "$lt": iso(d_end)
            }
        },
        {"_id": 0}
    ).sort("paid_at", -1).to_list(10000)

    # Add Food Only payments
    for order in food_orders:
        payments.append(
            {
                "id": f"food-{order['id']}",
                "food_order_id": order["id"],
                "invoice_no": order.get("invoice_no") or "",
                "amount": float(
                    order.get(
                        "final_total",
                        order.get("total", 0)
                    )
                ),
                "method": (
                    order.get("payment_method")
                    or "cash"
                ).lower(),
                "table_number": "Food Only",
                "customer_name": order.get(
                    "customer_name",
                    ""
                ),
                "created_at": order.get(
                    "paid_at",
                    order.get("created_at")
                ),
            }
        )

    payments.extend(credit_payments)

    # Calculate payment totals
    by_method = {
        m: 0.0 for m in PAYMENT_METHODS
    }

    for p in payments:
        method = (
            p.get("method") or "cash"
        ).lower()

        if method not in by_method:
            by_method[method] = 0.0

        by_method[method] += float(
            p.get("amount", 0)
        )

    total = round(
        sum(
            float(p.get("amount", 0))
            for p in payments
        ),
        2
    )

    return {
        "period": period,
        "start": iso(d_start),
        "end": iso(d_end),
        "total": total,
        "by_method": {
            k: round(v, 2)
            for k, v in by_method.items()
        },
        "payments": payments,
    }

# ---- Club info ----
@api.get("/club/me")
async def club_info():
    if SAAS_MODE:
        from saas_core.database import get_platform_db

        metadata = await db.settings.find_one(
            {"key": "saas_club_metadata"},
            {"_id": 0, "club_id": 1},
        )
        club_id = (metadata or {}).get("club_id")
        if club_id:
            club_record = await get_platform_db().clubs.find_one(
                {"_id": club_id},
                {"_id": 0, "name": 1},
            )
            club_name = (club_record or {}).get("name")
            if club_name:
                return {"name": club_name}
        return {"name": "CueOps"}

    return {"name": CLUB_NAME}

@api.get("/")
async def root():
    return {"message": "CueOps API", "club": CLUB_NAME}

app.include_router(api)

app.add_middleware(
    CORSMiddleware,
    allow_credentials=False,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

# ---- Seed ----
async def seed():
    await db.users.create_index("email", unique=True)
    await db.activity_logs.create_index([("created_at", -1)], name="idx_activity_logs_created_at")
    await db.activity_logs.create_index([("actor_id", 1), ("created_at", -1)], name="idx_activity_logs_actor_date")
    await db.activity_logs.create_index([("category", 1), ("created_at", -1)], name="idx_activity_logs_category_date")
    await db.tables.create_index("table_number", unique=True)
    await db.tables.create_index("id", unique=True)

    # The SaaS tenant's first administrator is created by the platform
    # provisioner with the owner's chosen password. Never seed shared/default
    # credentials into tenant databases.
    if not SAAS_MODE:
        # Legacy-only optional bootstrap credentials. Never ship shared defaults.
        admin_email = os.environ.get("ADMIN_EMAIL", "").strip().lower()
        admin_pw = os.environ.get("ADMIN_PASSWORD", "")
        if admin_email and admin_pw and not await db.users.find_one({"email": admin_email}):
            await db.users.insert_one({
                "id": str(uuid.uuid4()),
                "name": "Admin",
                "email": admin_email,
                "password_hash": hash_password(admin_pw),
                "role": "admin",
                "created_at": iso(now_utc()),
            })
            logger.info("Seeded configured admin account")
        staff_email = os.environ.get("STAFF_EMAIL", "").strip().lower()
        staff_pw = os.environ.get("STAFF_PASSWORD", "")
        if staff_email and staff_pw and not await db.users.find_one({"email": staff_email}):
            await db.users.insert_one({
                "id": str(uuid.uuid4()),
                "name": "Staff",
                "email": staff_email,
                "password_hash": hash_password(staff_pw),
                "role": "staff",
                "permissions": DEFAULT_STAFF_PERMISSIONS.copy(),
                "created_at": iso(now_utc()),
            })
            logger.info("Seeded configured staff account")

    # One-time migration: reset every existing staff account to the new read-only defaults.
    # The marker prevents subsequent server restarts from overwriting admin-customized grants.
    reset_marker = await db.settings.find_one({"key": "staff_permissions_reset_v2"})
    if not reset_marker:
        await db.users.update_many(
            {"role": "staff"},
            {"$set": {"permissions": DEFAULT_STAFF_PERMISSIONS.copy()}},
        )
        await db.settings.update_one(
            {"key": "staff_permissions_reset_v2"},
            {"$set": {"key": "staff_permissions_reset_v2", "completed_at": iso(now_utc())}},
            upsert=True,
        )

    # Indexes
    await db.expenses.create_index("date")
    await db.expenses.create_index("category")

    await db.payments.create_index("created_at")
    await db.payments.create_index("session_id")
    # One initial purchase payment per membership. Existing session payments
    # are unaffected because they do not have source_type="membership".
    await db.payments.create_index(
        [("source_type", 1), ("source_id", 1)],
        unique=True,
        partialFilterExpression={"source_type": "membership"}
    )

    await db.vendors.create_index("name")

    # Auth
    await db.users.create_index("id", unique=True, name="idx_users_id")

    # Sessions
    await db.sessions.create_index(
        [("status", 1), ("ended_at", -1)]
    )
    await db.sessions.create_index("start_time")
    await db.sessions.create_index("table_id")
    await db.sessions.create_index("membership_id")
    await db.memberships.create_index("id", unique=True)
    await db.memberships.create_index("status")
    await _ensure_membership_packages()
    await db.membership_packages.create_index("id", unique=True)

    # Food orders
    await db.food_orders.create_index(
        [("status", 1), ("paid_at", -1)]
    )
 
    await ensure_expense_categories()

    if not SAAS_MODE and await db.tables.count_documents({}) == 0:
        defaults = [
            {"id": str(uuid.uuid4()), "table_number": "T1", "table_name": "Champion's Cue", "hourly_rate": 300, "status": "available"},
            {"id": str(uuid.uuid4()), "table_number": "T2", "table_name": "Velvet Green", "hourly_rate": 300, "status": "available"},
            {"id": str(uuid.uuid4()), "table_number": "T3", "table_name": "Black Diamond", "hourly_rate": 400, "status": "available"},
            {"id": str(uuid.uuid4()), "table_number": "T4", "table_name": "Royal Pocket", "hourly_rate": 500, "status": "available"},
            {"id": str(uuid.uuid4()), "table_number": "T5", "table_name": "Pro Arena", "hourly_rate": 600, "status": "maintenance"},
        ]
        for t in defaults:
            t["created_at"] = iso(now_utc())
        await db.tables.insert_many(defaults)
        logger.info("Seeded default tables")



async def initialize_saas_tenant_database(database):
    """Create the legacy app's required indexes/defaults inside one new tenant DB.

    The caller supplies a database resolved by the platform provisioner. No
    database name is accepted from an HTTP request or browser.
    """
    if not SAAS_MODE:
        raise RuntimeError("Tenant bootstrap is only available in SaaS mode")

    from saas_core.database import set_tenant_database, reset_tenant_database

    token = set_tenant_database(database)
    try:
        # Idempotent legacy defaults: packages and expense categories are
        # created only when absent. Existing owner-created values are preserved.
        await seed()
        await ensure_performance_indexes()

        await db.customers.create_index("id", unique=True, name="idx_customers_id")
        await db.customers.create_index("customer_code", unique=True, name="idx_customers_code")
        await db.customers.create_index([("name", 1), ("mobile", 1)], name="idx_customers_name_mobile")
        await db.customer_credit_invoices.create_index("id", unique=True, name="idx_credit_invoice_id")
        await db.customer_credit_invoices.create_index("session_id", unique=True, sparse=True, name="idx_credit_invoice_session")
        await db.customer_credit_invoices.create_index([("customer_id", 1), ("created_at", 1)], name="idx_credit_invoice_customer_date")
        await db.customer_ledger.create_index("id", unique=True, name="idx_customer_ledger_id")
        await db.customer_ledger.create_index("transaction_id", unique=True, name="idx_customer_ledger_transaction_id")
        await db.customer_ledger.create_index("idempotency_key", unique=True, sparse=True, name="idx_customer_ledger_idempotency")
        await db.customer_ledger.create_index([("customer_id", 1), ("created_at", -1)], name="idx_customer_ledger_customer_date")
        await db.live_tvs.create_index("id", unique=True, name="uq_live_tv_id")
        await db.live_tvs.create_index("tv_number", unique=True, name="uq_live_tv_number")
        await db.timer_alerts.create_index("timer_block_id", unique=True)
        await db.timer_alerts.create_index("created_at")
        await db.sessions.create_index(
            [("status", 1), ("session_ended_alert_sent", 1), ("ended_at", 1)],
            name="idx_recent_session_end_alerts",
        )
        # Indexed predicates used by the scheduled background workers.
        await db.ps5_bookings.create_index(
            [("status", 1), ("start_at", 1)],
            name="idx_ps5_bookings_status_start_at",
        )
        await db.ps5_bookings.create_index(
            [("table_id", 1), ("status", 1), ("start_at", 1)],
            name="idx_ps5_bookings_table_status_start",
        )
        await db.sessions.create_index(
            [("status", 1), ("game_type", 1), ("ps5_auto_end_at", 1)],
            name="idx_sessions_ps5_cutoff_due",
        )
        await db.sessions.create_index(
            [("status", 1), ("game_timer_enabled", 1), ("timer_mode", 1)],
            name="idx_sessions_timer_alert_candidates",
        )
        await db.sessions.create_index(
            [("status", 1), ("billing_type", 1), ("is_paused", 1)],
            name="idx_sessions_membership_alert_candidates",
        )
        await db.timer_alert_deliveries.create_index(
            [("alert_id", 1), ("user_id", 1)],
            unique=True,
        )
    finally:
        reset_tenant_database(token)

_ps5_no_show_task = None
_ps5_reservation_cutoff_task = None
_timer_alert_task = None

# One worker of each type may process SaaS tenants at a time across all API replicas.
# The lease lives in the platform database; expiry makes it recoverable after a crash.
_BACKGROUND_WORKER_OWNER = f"{os.getenv('RAILWAY_REPLICA_ID', '')}:{uuid.uuid4().hex}"
_BACKGROUND_WORKER_LEASE_SECONDS = 45


async def _acquire_background_worker_lease(worker_name: str) -> bool:
    if not SAAS_MODE:
        return True
    from pymongo.errors import DuplicateKeyError
    platform = get_platform_db()
    now = now_utc()
    lease_id = f"background-worker:{worker_name}"
    expires_at = now + timedelta(seconds=_BACKGROUND_WORKER_LEASE_SECONDS)
    try:
        result = await platform.background_worker_leases.update_one(
            {
                "_id": lease_id,
                "$or": [
                    {"lease_until": {"$lte": now}},
                    {"owner": _BACKGROUND_WORKER_OWNER},
                    {"lease_until": {"$exists": False}},
                ],
            },
            {"$set": {
                "owner": _BACKGROUND_WORKER_OWNER,
                "lease_until": expires_at,
                "heartbeat_at": now,
            }, "$setOnInsert": {"created_at": now}},
            upsert=True,
        )
        return bool(result.matched_count or result.upserted_id)
    except DuplicateKeyError:
        # Another replica currently owns this worker lease.
        return False


async def _release_background_worker_lease(worker_name: str) -> None:
    if not SAAS_MODE:
        return
    platform = get_platform_db()
    await platform.background_worker_leases.update_one(
        {
            "_id": f"background-worker:{worker_name}",
            "owner": _BACKGROUND_WORKER_OWNER,
        },
        {"$set": {"lease_until": now_utc(), "released_at": now_utc()}},
    )



async def _ps5_no_show_worker():
    while True:
        lease_acquired = False
        try:
            lease_acquired = await _acquire_background_worker_lease("ps5-no-show")
            if lease_acquired:
                if SAAS_MODE:
                    for club_id, tenant_db, timezone_name in await get_active_tenant_databases():
                        token = set_tenant_database(tenant_db)
                        timezone_token = set_current_timezone(timezone_name)
                        try:
                            await _ps5_mark_no_shows()
                        except Exception:
                            logger.exception("PS5 no-show worker failed for club %s", club_id)
                        finally:
                            reset_tenant_database(token)
                            reset_current_timezone(timezone_token)
                else:
                    await _ps5_mark_no_shows()
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("PS5 no-show worker failed")
        finally:
            if lease_acquired:
                try:
                    await _release_background_worker_lease("ps5-no-show")
                except Exception:
                    logger.exception("Could not release PS5 no-show worker lease")
        await asyncio.sleep(30)


async def _ps5_reservation_cutoff_worker_single_tenant():
    """Close walk-in PS5 sessions exactly when the next reservation starts."""
    system_user = {"id": "system-ps5-reservation-cutoff", "name": "Automatic PS5 Reservation Cutoff"}
    while True:
        try:
            now = now_utc()
            due_sessions = await db.sessions.find({
                "status": "active", "game_type": "ps5",
                "ps5_auto_end_at": {"$lte": iso(now), "$ne": None},
            }, {"_id": 0, "id": 1, "table_id": 1, "ps5_auto_end_booking_id": 1}).to_list(200)
            for row in due_sessions:
                session_id = row["id"]
                cutoff_booking = None
                if row.get("ps5_auto_end_booking_id"):
                    cutoff_booking = await db.ps5_bookings.find_one({
                        "id": row["ps5_auto_end_booking_id"], "status": "confirmed",
                    }, {"_id": 0})
                if not cutoff_booking:
                    next_booking = await db.ps5_bookings.find({
                        "table_id": row.get("table_id"), "status": "confirmed",
                        "start_at": {"$gt": iso(now)},
                    }, {"_id": 0}).sort("start_at", 1).to_list(1)
                    if not next_booking:
                        await db.sessions.update_one(
                            {"id": session_id, "status": "active"},
                            {"$set": {
                                "ps5_auto_end_at": None,
                                "ps5_auto_end_booking_id": None,
                                "ps5_auto_end_reason": None,
                                "ps5_auto_end_claimed": False,
                            }},
                        )
                        continue
                    cutoff_booking = next_booking[0]
                    revised_cutoff = _ps5_parse_datetime(cutoff_booking["start_at"])
                    await db.sessions.update_one(
                        {"id": session_id, "status": "active"},
                        {"$set": {
                            "ps5_auto_end_at": iso(revised_cutoff),
                            "ps5_auto_end_booking_id": cutoff_booking["id"],
                        }},
                    )
                    if revised_cutoff > now:
                        continue
                claim = await db.sessions.update_one(
                    {
                        "id": session_id, "status": "active",
                        "ps5_auto_end_at": {"$lte": iso(now), "$ne": None},
                        "$or": [
                            {"ps5_auto_end_claimed": {"$ne": True}},
                            {"ps5_auto_end_claimed_at": {"$lte": iso(now - timedelta(minutes=2))}},
                        ],
                    },
                    {"$set": {"ps5_auto_end_claimed": True, "ps5_auto_end_claimed_at": iso(now)}},
                )
                if not claim.modified_count:
                    continue
                try:
                    await end_session(
                        session_id,
                        SessionEnd(automatic_end=True, payment_notes="Automatically ended before upcoming PS5 reservation."),
                        user=system_user,
                    )
                    logger.info("Automatically ended PS5 session %s at reservation cutoff", session_id)
                except HTTPException as exc:
                    if exc.status_code != 400:
                        await db.sessions.update_one(
                            {"id": session_id, "status": "active"},
                            {"$set": {"ps5_auto_end_claimed": False}},
                        )
                    logger.warning("Could not automatically end PS5 session %s: %s", session_id, exc.detail)
                except Exception:
                    await db.sessions.update_one(
                        {"id": session_id, "status": "active"},
                        {"$set": {"ps5_auto_end_claimed": False}},
                    )
                    logger.exception("Automatic PS5 cutoff failed for session %s", session_id)
        except Exception:
            logger.exception("PS5 reservation cutoff worker failed")
        await asyncio.sleep(1)


async def start_saas_background_workers():
    global _ps5_no_show_task, _ps5_reservation_cutoff_task, _timer_alert_task
    if not SAAS_MODE:
        raise RuntimeError("SaaS workers require CUEOPS_SAAS_MODE=1")
    if _ps5_no_show_task is None or _ps5_no_show_task.done():
        _ps5_no_show_task = asyncio.create_task(_ps5_no_show_worker(), name="saas-ps5-no-show")
    if _ps5_reservation_cutoff_task is None or _ps5_reservation_cutoff_task.done():
        _ps5_reservation_cutoff_task = asyncio.create_task(_ps5_reservation_cutoff_worker(), name="saas-ps5-cutoff")
    if _timer_alert_task is None or _timer_alert_task.done():
        _timer_alert_task = asyncio.create_task(_timer_alert_worker(), name="saas-timer-alerts")


async def stop_saas_background_workers():
    global _ps5_no_show_task, _ps5_reservation_cutoff_task, _timer_alert_task
    for task in (_ps5_no_show_task, _ps5_reservation_cutoff_task, _timer_alert_task):
        if task:
            task.cancel()
            try:
                await task
            except asyncio.CancelledError:
                pass
    _ps5_no_show_task = _ps5_reservation_cutoff_task = _timer_alert_task = None


async def _ps5_reservation_cutoff_scan_once():
    system_user = {"id": "system-ps5-reservation-cutoff", "name": "Automatic PS5 Reservation Cutoff"}
    now = now_utc()
    due_sessions = await db.sessions.find({
        "status": "active", "game_type": "ps5",
        "ps5_auto_end_at": {"$lte": iso(now), "$ne": None},
    }, {"_id": 0, "id": 1, "table_id": 1, "ps5_auto_end_booking_id": 1}).to_list(200)
    for row in due_sessions:
        session_id = row["id"]
        cutoff_booking = None
        if row.get("ps5_auto_end_booking_id"):
            cutoff_booking = await db.ps5_bookings.find_one({
                "id": row["ps5_auto_end_booking_id"], "status": "confirmed",
            }, {"_id": 0})
        if not cutoff_booking:
            next_booking = await db.ps5_bookings.find({
                "table_id": row.get("table_id"), "status": "confirmed",
                "start_at": {"$gt": iso(now)},
            }, {"_id": 0}).sort("start_at", 1).to_list(1)
            if not next_booking:
                await db.sessions.update_one(
                    {"id": session_id, "status": "active"},
                    {"$set": {"ps5_auto_end_at": None, "ps5_auto_end_booking_id": None,
                              "ps5_auto_end_reason": None, "ps5_auto_end_claimed": False}},
                )
                continue
            cutoff_booking = next_booking[0]
            revised_cutoff = _ps5_parse_datetime(cutoff_booking["start_at"])
            await db.sessions.update_one(
                {"id": session_id, "status": "active"},
                {"$set": {"ps5_auto_end_at": iso(revised_cutoff),
                          "ps5_auto_end_booking_id": cutoff_booking["id"]}},
            )
            if revised_cutoff > now:
                continue
        claim = await db.sessions.update_one(
            {"id": session_id, "status": "active",
             "ps5_auto_end_at": {"$lte": iso(now), "$ne": None},
             "$or": [{"ps5_auto_end_claimed": {"$ne": True}},
                     {"ps5_auto_end_claimed_at": {"$lte": iso(now - timedelta(minutes=2))}}]},
            {"$set": {"ps5_auto_end_claimed": True, "ps5_auto_end_claimed_at": iso(now)}},
        )
        if not claim.modified_count:
            continue
        try:
            await end_session(
                session_id,
                SessionEnd(automatic_end=True, payment_notes="Automatically ended before upcoming PS5 reservation."),
                user=system_user,
            )
            logger.info("Automatically ended PS5 session %s at reservation cutoff", session_id)
        except HTTPException as exc:
            if exc.status_code != 400:
                await db.sessions.update_one(
                    {"id": session_id, "status": "active"},
                    {"$set": {"ps5_auto_end_claimed": False}},
                )
            logger.warning("Could not automatically end PS5 session %s: %s", session_id, exc.detail)
        except Exception:
            await db.sessions.update_one(
                {"id": session_id, "status": "active"},
                {"$set": {"ps5_auto_end_claimed": False}},
            )
            logger.exception("Automatic PS5 cutoff failed for session %s", session_id)


async def _ps5_reservation_cutoff_worker():
    if not SAAS_MODE:
        await _ps5_reservation_cutoff_worker_single_tenant()
        return
    while True:
        lease_acquired = False
        try:
            lease_acquired = await _acquire_background_worker_lease("ps5-reservation-cutoff")
            if lease_acquired:
                for club_id, tenant_db, timezone_name in await get_active_tenant_databases():
                    token = set_tenant_database(tenant_db)
                    timezone_token = set_current_timezone(timezone_name)
                    try:
                        await _ps5_reservation_cutoff_scan_once()
                    except Exception:
                        logger.exception("PS5 reservation cutoff failed for club %s", club_id)
                    finally:
                        reset_tenant_database(token)
                        reset_current_timezone(timezone_token)
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("SaaS PS5 reservation cutoff worker failed")
        finally:
            if lease_acquired:
                try:
                    await _release_background_worker_lease("ps5-reservation-cutoff")
                except Exception:
                    logger.exception("Could not release PS5 cutoff worker lease")
        await asyncio.sleep(1)


@app.on_event("startup")
async def on_startup():
    global _ps5_no_show_task, _ps5_reservation_cutoff_task, _timer_alert_task

    # SaaS startup is platform-scoped. Never run legacy tenant-proxy operations
    # here because no tenant is bound during application startup.
    if SAAS_MODE:
        settings = SaaSSettings.from_env()
        initialize_database(settings)
        await get_platform_db().command("ping")
        await ensure_platform_indexes()
        await start_saas_background_workers()
        logger.info(
            "CueOps SaaS startup complete; platform database=%s",
            settings.platform_db_name,
        )
        return

    # Legacy single-club startup remains unchanged below.
    await seed()
    await db.password_reset_tokens.create_index("token_hash", unique=True, name="idx_password_reset_token_hash")
    await db.password_reset_tokens.create_index("expires_at", expireAfterSeconds=0, name="ttl_password_reset_expiry")
    await ensure_performance_indexes()
    await db.customers.create_index("id", unique=True, name="idx_customers_id")
    await db.customers.create_index("customer_code", unique=True, name="idx_customers_code")
    # Migrate older display IDs (e.g. CUS-YYYYMMDD-XXXXXXXX) to C + 5 digits.
    # The internal UUID remains unchanged, so all ledger/session references stay valid.
    legacy_customers = db.customers.find(
        {"customer_code": {"$not": {"$regex": r"^C[0-9]{5}$"}}},
        {"_id": 0, "id": 1, "customer_code": 1},
    )
    async for legacy_customer in legacy_customers:
        for _ in range(30):
            new_code = f"C{secrets.randbelow(90000) + 10000}"
            if not await db.customers.find_one({"customer_code": new_code}, {"_id": 1}):
                changed = await db.customers.update_one(
                    {"id": legacy_customer["id"], "customer_code": legacy_customer.get("customer_code")},
                    {"$set": {"customer_code": new_code}},
                )
                if changed.modified_count:
                    break
    await db.customers.create_index([("name", 1), ("mobile", 1)], name="idx_customers_name_mobile")
    await db.customer_credit_invoices.create_index("id", unique=True, name="idx_credit_invoice_id")
    await db.customer_credit_invoices.create_index("session_id", unique=True, sparse=True, name="idx_credit_invoice_session")
    await db.customer_credit_invoices.create_index([("customer_id", 1), ("created_at", 1)], name="idx_credit_invoice_customer_date")
    await db.customer_ledger.create_index("id", unique=True, name="idx_customer_ledger_id")
    await db.customer_ledger.create_index("transaction_id", unique=True, name="idx_customer_ledger_transaction_id")
    await db.customer_ledger.create_index("idempotency_key", unique=True, sparse=True, name="idx_customer_ledger_idempotency")
    await db.customer_ledger.create_index([("customer_id", 1), ("created_at", -1)], name="idx_customer_ledger_customer_date")
    await db.timer_alerts.create_index("timer_block_id", unique=True)
    await db.timer_alerts.create_index("created_at")
    await db.sessions.create_index(
        [("status", 1), ("session_ended_alert_sent", 1), ("ended_at", 1)],
        name="idx_recent_session_end_alerts",
    )
    await db.timer_alert_deliveries.create_index([("alert_id", 1), ("user_id", 1)], unique=True)
    _ps5_no_show_task = asyncio.create_task(_ps5_no_show_worker())
    _ps5_reservation_cutoff_task = asyncio.create_task(_ps5_reservation_cutoff_worker())
    _timer_alert_task = asyncio.create_task(_timer_alert_worker())


@app.on_event("shutdown")
async def on_shutdown():
    global _ps5_no_show_task, _ps5_reservation_cutoff_task, _timer_alert_task
    for task in (_ps5_no_show_task, _ps5_reservation_cutoff_task, _timer_alert_task):
        if task:
            task.cancel()
            try:
                await task
            except asyncio.CancelledError:
                pass

    if SAAS_MODE:
        await close_database()
    else:
        client.close()
