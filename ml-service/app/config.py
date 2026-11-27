import os
from pathlib import Path
from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parents[2]
load_dotenv(Path(__file__).resolve().parents[1] / ".env", override=False)
load_dotenv(ROOT / ".env", override=False)

SERVICE_NAME = "skyluxe-ml-service"
SERVICE_VERSION = "0.1.0"
MONGO_URI = os.getenv("MONGODB_URI", "")
MONGO_DATABASE = os.getenv("ML_DATABASE_NAME", "skyluxe")
SERVICE_TOKEN = os.getenv("ML_SERVICE_TOKEN", "")
CELERY_BROKER_URL = os.getenv("CELERY_BROKER_URL", os.getenv("REDIS_URL", "redis://localhost:6379/0"))
CELERY_RESULT_BACKEND = os.getenv("CELERY_RESULT_BACKEND", "redis://localhost:6379/1")
ARTIFACT_DIR = os.getenv("ML_ARTIFACT_DIR", "./artifacts")
AETHER_AIRCRAFT_MODEL_DIR = os.getenv(
    "AETHER_AIRCRAFT_MODEL_DIR",
    str(Path(__file__).resolve().parents[1] / "artifacts" / "aircraft_suitability_classifier" / "1.0.0"),
)
ORACLE_DATABASE_URL = os.getenv("ORACLE_DATABASE_URL", "")
ORACLE_EMBEDDING_MODEL = os.getenv("ORACLE_EMBEDDING_MODEL", "text-embedding-3-small")
ORACLE_EMBEDDING_DIMENSIONS = int(os.getenv("ORACLE_EMBEDDING_DIMENSIONS", "1536"))
ORACLE_MAX_DOCUMENT_BYTES = int(os.getenv("ORACLE_MAX_DOCUMENT_BYTES", str(10 * 1024 * 1024)))
ORACLE_CLAMD_HOST = os.getenv("ORACLE_CLAMD_HOST", "").strip()
ORACLE_CLAMD_PORT = int(os.getenv("ORACLE_CLAMD_PORT", "3310"))
ORACLE_CLAMD_TIMEOUT_SECONDS = float(os.getenv("ORACLE_CLAMD_TIMEOUT_SECONDS", "15"))
ORACLE_OPENAI_API_KEY = os.getenv("ORACLE_OPENAI_API_KEY", "")
ORACLE_LLM_BASE_URL = os.getenv("ORACLE_LLM_BASE_URL", "https://api.openai.com/v1").rstrip("/")
ORACLE_LLM_MODEL = os.getenv("ORACLE_LLM_MODEL", "")
ORACLE_LLM_API_KEY = os.getenv("ORACLE_LLM_API_KEY", "")
AGENT_PROVIDER_BASE_URL = os.getenv("AGENT_PROVIDER_BASE_URL", os.getenv("OPENROUTER_BASE_URL", "https://openrouter.ai/api/v1")).rstrip("/")
AGENT_PROVIDER_API_KEY = os.getenv("AGENT_PROVIDER_API_KEY", os.getenv("OPENROUTER_API_KEY", ""))
AGENT_MODEL = os.getenv("AGENT_MODEL", os.getenv("AI_MODEL", "nvidia/nemotron-3-ultra-550b-a55b:free"))
AGENT_NODE_API_URL = os.getenv("AGENT_NODE_API_URL", "http://127.0.0.1:5000/api/v1/ai").rstrip("/")
AGENT_MAX_STEPS = int(os.getenv("AGENT_MAX_STEPS", "5"))
