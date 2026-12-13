"""Create the first Super Admin in the explicitly configured QA platform database."""
from __future__ import annotations

import asyncio
import getpass
import os
import sys
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BACKEND = ROOT / "backend"
sys.path.insert(0, str(BACKEND))


def require_qa_safety() -> None:
    if os.getenv("SAAS_QA_MODE") != "1":
        raise SystemExit("SAFETY STOP: SAAS_QA_MODE=1 is required.")
    if os.getenv("SAAS_PLATFORM_DB") != "cueops_qa_platform":
        raise SystemExit("SAFETY STOP: SAAS_PLATFORM_DB must be cueops_qa_platform.")
    if os.getenv("SAAS_QA_CLUSTER_CONFIRMATION") != "I_CREATED_A_SEPARATE_QA_CLUSTER":
        raise SystemExit("SAFETY STOP: separate QA cluster confirmation is missing.")
    uri = os.getenv("SAAS_MONGO_URL", "")
    if not uri or any(x in uri for x in ("YOUR_QA_CLUSTER_HOST", "QA_USER", "REPLACE")):
        raise SystemExit("SAFETY STOP: configure the separate QA Atlas URI.")


def validate_password(password: str) -> None:
    if len(password) < 12 or not any(c.isalpha() for c in password) or not any(c.isdigit() for c in password) or not any(not c.isalnum() for c in password):
        raise ValueError("Use at least 12 characters with a letter, number and symbol.")


async def main() -> None:
    require_qa_safety()
    from saas_core.config import SaaSSettings
    from saas_core.database import close_database, get_platform_db, initialize_database
    from saas_core.provisioning import ensure_platform_indexes
    from saas_core.security import hash_password

    settings = SaaSSettings.from_env()
    initialize_database(settings)
    try:
        platform = get_platform_db()
        await ensure_platform_indexes()
        if await platform.super_admins.count_documents({}) > 0:
            raise RuntimeError("A Super Admin already exists in this QA platform database.")
        email = input("QA Super Admin email: ").strip().lower()
        name = input("QA Super Admin name: ").strip()
        password = getpass.getpass("QA Super Admin password: ")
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
        print("QA Super Admin created in cueops_qa_platform.")
    finally:
        await close_database()


if __name__ == "__main__":
    asyncio.run(main())
