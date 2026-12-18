"""FastAPI application entrypoint for FAULTLINE."""

from __future__ import annotations

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from backend.app.agent.orchestrator import InvestigationAgent
from backend.app.agent.registry import AllowlistedToolRegistry
from backend.app.api.routes import build_api_router
from backend.app.atlassian.routes import build_forge_router
from backend.app.atlassian.store import ForgeStore
from backend.app.core.config import Settings, get_settings
from backend.app.database.store import FaultlineStore
from backend.app.engine.experiments.runner import RunManager
from backend.app.workflows.registry import WorkflowRegistry


def create_app(
    settings: Settings | None = None,
    workflow_registry: WorkflowRegistry | None = None,
) -> FastAPI:
    """Create and wire the FAULTLINE FastAPI application."""
    resolved_settings = settings or get_settings()
    store = FaultlineStore(
        db_path=resolved_settings.faultline_db_path,
        artifacts_dir=resolved_settings.faultline_artifacts_dir,
    )
    resolved_workflows = workflow_registry or WorkflowRegistry()
    run_manager = RunManager(
        settings=resolved_settings,
        store=store,
        workflow_registry=resolved_workflows,
    )
    registry = AllowlistedToolRegistry(
        settings=resolved_settings,
        store=store,
        run_manager=run_manager,
    )
    agent = InvestigationAgent(
        settings=resolved_settings,
        store=store,
        registry=registry,
    )

    fastapi_app = FastAPI(
        title="FAULTLINE Autonomous Resilience Testing API",
        version="0.2.0",
        description=(
            "API for executing declarative Playwright fault-injection experiments against authorized local "
            "workflows, measuring reproducibility, inspecting chronological evidence, and exporting classified reports."
        ),
    )

    fastapi_app.add_middleware(
        CORSMiddleware,
        allow_origins=[
            "http://127.0.0.1:5173",
            "http://localhost:5173",
            "http://127.0.0.1:4173",
            "http://localhost:4173",
        ],
        allow_credentials=False,
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["*"],
    )

    fastapi_app.state.settings = resolved_settings
    fastapi_app.state.store = store
    forge_store = ForgeStore(db_path=resolved_settings.faultline_db_path)
    fastapi_app.state.forge_store = forge_store
    fastapi_app.state.workflow_registry = resolved_workflows
    fastapi_app.state.run_manager = run_manager
    fastapi_app.state.registry = registry
    fastapi_app.state.agent = agent

    fastapi_app.include_router(
        build_api_router(
            settings=resolved_settings,
            store=store,
            run_manager=run_manager,
            registry=registry,
            agent=agent,
        )
    )
    fastapi_app.include_router(
        build_forge_router(
            settings=resolved_settings,
            store=store,
            forge_store=forge_store,
            run_manager=run_manager,
        )
    )
    return fastapi_app


app = create_app()
