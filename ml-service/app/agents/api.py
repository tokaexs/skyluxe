from fastapi import APIRouter, Depends
from starlette.concurrency import run_in_threadpool
from app.agents.routing import optimize_flight_route
from app.agents.runtime import run_agent_chat
from app.agents.schemas import AgentChatRequest, RouteOptimizerRequest
from app.agents.definitions import AGENTS
from app.api.auth import require_service_token
from app.db import get_database


router = APIRouter(
    prefix="/internal/v1/agents",
    tags=["Python agents"],
    dependencies=[Depends(require_service_token)],
)


@router.post("/chat")
async def agent_chat(request: AgentChatRequest):
    return await run_agent_chat(request.message, request.history, request.context)


@router.get("/registry")
async def agent_registry():
    """Canonical Python agent catalog, without credentials or user data."""
    return {
        "agents": [
            {
                "id": agent_id,
                "name": definition["label"],
                "access": "administrator" if definition.get("admin_only") else "member",
                "tools": definition.get("tools", []),
            }
            for agent_id, definition in AGENTS.items()
        ]
    }


@router.post("/route-optimizer")
async def route_optimizer(request: RouteOptimizerRequest):
    database = get_database()
    result = await run_in_threadpool(
        optimize_flight_route,
        database,
        request.airports,
        request.objective,
        request.cabin,
        request.departureAfter,
    )
    return result
