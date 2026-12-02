"""FastAPI entrypoint for the Workforce Capacity & Utilization Modeling engine."""

from __future__ import annotations

from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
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
            for scen in build_seed_scenarios():
                session.add(_scenario_to_record(scen))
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
