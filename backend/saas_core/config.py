from __future__ import annotations

import os
from dataclasses import dataclass


@dataclass(frozen=True)
class SaaSSettings:
    mongo_url: str
    platform_db_name: str
    jwt_secret: str
    jwt_algorithm: str
    access_token_minutes: int
    allowed_origins: tuple[str, ...]

    @classmethod
    def from_env(cls) -> "SaaSSettings":
        mongo_url = os.getenv("SAAS_MONGO_URL", "").strip()
        platform_db_name = os.getenv("SAAS_PLATFORM_DB", "cueops_platform").strip()
        jwt_secret = os.getenv("SAAS_JWT_SECRET", "").strip()
        origins = tuple(
            origin.strip().rstrip("/")
            for origin in os.getenv("SAAS_ALLOWED_ORIGINS", "").split(",")
            if origin.strip()
        )

        if not mongo_url:
            raise RuntimeError("SAAS_MONGO_URL is required for the new SaaS environment")
        if not jwt_secret or len(jwt_secret) < 32:
            raise RuntimeError("SAAS_JWT_SECRET must contain at least 32 characters")
        if not platform_db_name or platform_db_name.startswith("cueops_club_"):
            raise RuntimeError("SAAS_PLATFORM_DB must be a valid platform database name")

        return cls(
            mongo_url=mongo_url,
            platform_db_name=platform_db_name,
            jwt_secret=jwt_secret,
            jwt_algorithm=os.getenv("SAAS_JWT_ALGORITHM", "HS256"),
            access_token_minutes=int(os.getenv("SAAS_ACCESS_TOKEN_MINUTES", "30")),
            allowed_origins=origins,
        )
