from __future__ import annotations

from contextvars import ContextVar, Token
from zoneinfo import ZoneInfo

_current_timezone: ContextVar[ZoneInfo | None] = ContextVar("cueops_current_timezone", default=None)


def set_current_timezone(timezone_name: str) -> Token:
    return _current_timezone.set(ZoneInfo(timezone_name))


def reset_current_timezone(token: Token) -> None:
    _current_timezone.reset(token)


def get_current_timezone() -> ZoneInfo | None:
    return _current_timezone.get()
