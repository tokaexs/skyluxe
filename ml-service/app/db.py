from functools import lru_cache
from pymongo import MongoClient
from pymongo.database import Database
from app.config import MONGO_DATABASE, MONGO_URI


@lru_cache(maxsize=1)
def get_client() -> MongoClient:
    if not MONGO_URI:
        raise RuntimeError("MONGODB_URI is not configured")
    return MongoClient(MONGO_URI, serverSelectionTimeoutMS=5000, connectTimeoutMS=5000)


def get_database() -> Database:
    return get_client()[MONGO_DATABASE]
