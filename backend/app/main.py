"""FastAPI entrypoint serving both the modeling REST API and compiled SPA frontend."""

from __future__ import annotations

import os
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from sqlmodel import Session, select

from app.db import engine, init_db
from app.models.db_models import ScenarioRecord
from app.routers import modeling, scenarios
from app.routers.scenarios import _scenario_to_record
from app.seed import build_seed_scenarios


def seed_if_empty() -> None:
    """Populate SQLite with realistic sample portfolios on first run."""
    with Session(engine) as session:
        existing = session.exec(select(ScenarioRecord)).first()
        if existing is None:
            seeds = build_seed_scenarios()
            base_time = datetime.now(UTC)
            # Stagger timestamps so the featured primary portfolio sorts first
            for idx, scen in enumerate(seeds):
                rec = _scenario_to_record(scen)
                rec.updated_at = base_time - timedelta(seconds=idx * 10)
                rec.created_at = rec.updated_at
                session.add(rec)
            session.commit()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    seed_if_empty()
    yield


app = FastAPI(
    title="Workforce Capacity & Utilization Modeling API",
    version="1.0.0",
    description=(
        "Research-grounded workforce utilization modeling engine comparing Deterministic/Weinberg, "
        "HiGHS LP/MILP, Kingman/Erlang-C Queueing, Correlated Monte Carlo, Wasserstein DRO, "
        "Multi-Objective Pareto Optimization, and Balanced-Team Roster MILP."
    ),
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(scenarios.router)
app.include_router(modeling.router)


@app.get("/api/health")
def health_check() -> dict[str, str]:
    return {"status": "ok", "python": "3.14"}


def _resolve_static_dir() -> Path | None:
    """Locate compiled frontend dist directory for single-service Railway/Docker hosting."""
    candidates: list[Path] = []
    env_dir = os.environ.get("CAPMODEL_STATIC_DIR")
    if env_dir:
        candidates.append(Path(env_dir))
    candidates.extend(
        [
            Path("/app/static"),
            Path(__file__).resolve().parents[1] / "static",
            Path(__file__).resolve().parents[2] / "frontend" / "dist",
        ]
    )
    for cand in candidates:
        if (cand / "index.html").is_file():
            return cand.resolve()
    return None


STATIC_DIR = _resolve_static_dir()

if STATIC_DIR is not None:
    assets_dir = STATIC_DIR / "assets"
    if assets_dir.is_dir():
        app.mount("/assets", StaticFiles(directory=assets_dir), name="assets")

    @app.get("/{full_path:path}", include_in_schema=False)
    def serve_spa(full_path: str):
        if full_path.startswith("api/") or full_path == "api":
            raise HTTPException(status_code=404, detail="API endpoint not found")
        candidate = (STATIC_DIR / full_path).resolve()
        if full_path and candidate.is_file() and candidate.is_relative_to(STATIC_DIR):
            return FileResponse(candidate)
        return FileResponse(STATIC_DIR / "index.html")
