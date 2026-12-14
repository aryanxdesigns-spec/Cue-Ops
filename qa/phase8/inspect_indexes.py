import asyncio
import os
from motor.motor_asyncio import AsyncIOMotorClient

async def main():
    uri = os.getenv("MONGODB_URI")
    database_name = os.getenv("MONGODB_DATABASE")

    if not uri or not database_name:
        raise RuntimeError(
            "MONGODB_URI or MONGODB_DATABASE is missing. "
            "Load the QA environment variables first."
        )

    client = AsyncIOMotorClient(uri)
    try:
        db = client[database_name]

        collections = [
            "customers",
            "customer_ledger",
            "customer_credit_invoices",
            "payments",
            "sessions",
            "food_orders",
            "ps5_bookings",
        ]

        existing = await db.list_collection_names()

        for name in collections:
            print(f"\n--- {name} ---")
            if name not in existing:
                print("Collection does not exist")
                continue

            indexes = await db[name].list_indexes().to_list(None)
            for index in indexes:
                print({
                    "name": index.get("name"),
                    "key": dict(index.get("key", {})),
                    "unique": index.get("unique", False),
                    "sparse": index.get("sparse", False),
                    "partialFilterExpression": index.get(
                        "partialFilterExpression"
                    ),
                })
    finally:
        client.close()

asyncio.run(main())
