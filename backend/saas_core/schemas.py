from __future__ import annotations

from datetime import datetime
from pydantic import BaseModel, EmailStr, Field, field_validator


class CreateClubRequest(BaseModel):
    club_name: str = Field(min_length=2, max_length=120)
    owner_name: str = Field(min_length=2, max_length=80)
    owner_email: EmailStr
    owner_password: str = Field(min_length=8, max_length=128)
    trial_days: int = Field(default=14, ge=1, le=90)
    timezone: str = Field(default="Asia/Kolkata", min_length=3, max_length=64)

    @field_validator("club_name", "owner_name")
    @classmethod
    def trim_required_text(cls, value: str) -> str:
        value = " ".join(value.split())
        if not value:
            raise ValueError("This field is required")
        return value

    @field_validator("owner_password")
    @classmethod
    def validate_owner_password(cls, value: str) -> str:
        if (
            len(value) < 8
            or not any(char.isalpha() for char in value)
            or not any(char.isdigit() for char in value)
            or not any(not char.isalnum() for char in value)
        ):
            raise ValueError(
                "Owner password must be at least 8 characters and include a letter, number and symbol."
            )
        return value


class UpdateClubRequest(BaseModel):
    club_name: str = Field(min_length=2, max_length=120)
    owner_name: str = Field(min_length=2, max_length=80)
    owner_email: EmailStr
    owner_password: str | None = Field(default=None, max_length=128)

    @field_validator("club_name", "owner_name")
    @classmethod
    def trim_required_text(cls, value: str) -> str:
        value = " ".join(value.split())
        if not value:
            raise ValueError("This field is required")
        return value

    @field_validator("owner_password")
    @classmethod
    def validate_optional_owner_password(cls, value: str | None) -> str | None:
        if value is None or value == "":
            return None
        if (
            len(value) < 8
            or not any(char.isalpha() for char in value)
            or not any(char.isdigit() for char in value)
            or not any(not char.isalnum() for char in value)
        ):
            raise ValueError(
                "Owner password must be at least 8 characters and include a letter, number and symbol."
            )
        return value


class ClubSummary(BaseModel):
    club_id: str
    club_name: str
    database_name: str
    status: str
    subscription_status: str
    trial_ends_at: datetime
    owner_email: EmailStr


class ClubLoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)
    club_code: str | None = Field(default=None, min_length=2, max_length=64)


class SuperAdminLoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)


class ClubStatusUpdate(BaseModel):
    status: str = Field(pattern="^(active|suspended)$")


class ExtendTrialRequest(BaseModel):
    additional_days: int = Field(ge=1, le=365)
