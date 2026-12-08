from __future__ import annotations

import asyncio
import getpass
from pathlib import Path
import uuid

from dotenv import load_dotenv

from saas_core.config import SaaSSettings
from saas_core.database import close_database, get_platform_db, initialize_database
from saas_core.provisioning import ensure_platform_indexes
from saas_core.security import hash_password


def validate_password(password: str) -> None:
    if len(password) < 12 or not any(c.isalpha() for c in password) or not any(c.isdigit() for c in password) or not any(not c.isalnum() for c in password):
        raise ValueError("Use at least 12 characters with a letter, number and symbol.")


async def main() -> None:
    # Load only the new SaaS environment file; never load the legacy .env.
    load_dotenv(Path(__file__).resolve().parents[1] / '.env.saas')
    settings = SaaSSettings.from_env()
    initialize_database(settings)
    try:
        platform = get_platform_db()
        await ensure_platform_indexes()
        if await platform.super_admins.count_documents({}) > 0:
            raise RuntimeError("A Super Admin already exists. Bootstrap is disabled.")

        email = input("Super Admin email: ").strip().lower()
        name = input("Super Admin name: ").strip()
        password = getpass.getpass("New Super Admin password: ")
        validate_password(password)

        await platform.super_admins.create_index("email", unique=True, name="uq_super_admin_email")
        await platform.super_admins.insert_one({
            "id": str(uuid.uuid4()),
            "name": name,
            "email": email,
            "password_hash": hash_password(password),
            "role": "super_admin",
            "status": "active",
        })
        print("Super Admin created. Store the credentials securely.")
    finally:
        await close_database()


if __name__ == "__main__":
    asyncio.run(main())
