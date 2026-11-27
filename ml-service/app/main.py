from contextlib import asynccontextmanager
import logging
from fastapi import FastAPI
from app.api.routes import router
from app.agents.api import router as agents_router
from app.knowledge.routes import router as knowledge_router
from app.aether.routes import router as aether_router
from app.aether.inference import ModelUnavailable, load_artifact
from app.config import SERVICE_NAME, SERVICE_VERSION


@asynccontextmanager
async def lifespan(_app):
    try:
        load_artifact()
    except ModelUnavailable as error:
        logging.getLogger(__name__).info("AETHER prototype artifact is unavailable: %s", error)
    yield

app = FastAPI(
    title="SkyLuxe ML Service",
    version=SERVICE_VERSION,
    description="Private FastAPI service for Python agent orchestration, stored-flight route optimization, ML lifecycle, experimental AETHER prototype inference, and ORACLE knowledge retrieval.",
    docs_url="/docs",
    redoc_url=None,
    lifespan=lifespan,
)
app.include_router(router)
app.include_router(agents_router)
app.include_router(knowledge_router, prefix="/internal/v1/knowledge", tags=["ORACLE knowledge"])
app.include_router(aether_router)


@app.get("/")
def root():
    return {"service": SERVICE_NAME, "version": SERVICE_VERSION, "status": "online"}
