
import asyncio
import os
from pathlib import Path
from dotenv import load_dotenv
from motor.motor_asyncio import AsyncIOMotorClient

ENV_PATH = Path(__file__).resolve().parent / ".env"
load_dotenv(ENV_PATH, override=True)

async def main():
    uri = os.getenv("MONGO_URL")
    db_name = os.getenv("DB_NAME")

    if not uri:
        print("ERROR: MONGO_URL not found in backend/.env")
        return

    if not db_name:
        print("ERROR: DB_NAME not found in backend/.env")
        return

    print("Environment loaded:", ENV_PATH.exists())
    print("Database name:", db_name)
    print("Mongo URI present:", bool(uri))

    client = AsyncIOMotorClient(
        uri,
        serverSelectionTimeoutMS=10000,
        connectTimeoutMS=10000,
    )

    try:
        result = await client.admin.command("ping")
        print("SUCCESS: MongoDB ping:", result)
        
        db = client[db_name]
        await db.users.create_index("email", unique=True)
        print("SUCCESS: Users index check passed")

    except Exception as e:
        print("FAILED:", type(e).__name__)
        print(str(e))

    finally:
        client.close()

asyncio.run(main())
