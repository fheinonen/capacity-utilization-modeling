"""Modeling, comparison, what-if, roster MILP, and balanced-team optimization routes."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Query
from fastapi.responses import Response

from app.engines.base import get_methodology_docs, preset_parameters
from app.engines.excel_export import build_excel_workbook
from app.engines.orchestrator import run_all_models
from app.engines.roster_milp import optimize_balanced_teams, solve_roster_assignment
from app.engines.what_if import run_what_if
from app.models.domain import (
    AlgorithmPreset,
    ComparisonResponse,
    ModelParameters,
    RosterAssignmentResponse,
    ScenarioConfig,
    TeamBalanceResponse,
    WhatIfRequest,
    WhatIfResponse,
)

router = APIRouter(prefix="/api/modeling", tags=["modeling"])


@router.post("/compare", response_model=ComparisonResponse)
def compare_all_models(scenario: ScenarioConfig) -> ComparisonResponse:
    """Execute all 6 algorithmic engines side-by-side on the provided scenario."""
    return run_all_models(scenario)


@router.post("/what-if", response_model=WhatIfResponse)
def evaluate_what_if(request: WhatIfRequest) -> WhatIfResponse:
    """Run What-If simulation, target-utilization hiring solver, and onboarding headroom."""
    return run_what_if(request)


@router.post("/roster-assign", response_model=RosterAssignmentResponse)
def optimize_roster(
    scenario: ScenarioConfig,
    month: int = Query(default=1, ge=1, le=12),
) -> RosterAssignmentResponse:
    """Run HiGHS MILP assigning named team members to customerships with hard mandatory constraints."""
    return solve_roster_assignment(scenario, month=month)


@router.post("/teams/balance", response_model=TeamBalanceResponse)
def balance_teams(scenario: ScenarioConfig) -> TeamBalanceResponse:
    """Run HiGHS MILP rebalancing roster members across teams by weighted skills and seniority."""
    return optimize_balanced_teams(scenario)


@router.get("/methodology")
def get_methodology() -> list[dict[str, Any]]:
    """Return mathematical formulas, parameters, and academic citations for all 6 models."""
    return get_methodology_docs()


@router.get("/presets/{preset}", response_model=ModelParameters)
def get_preset(preset: AlgorithmPreset) -> ModelParameters:
    """Return research-calibrated parameter preset (conservative, balanced, aggressive)."""
    return preset_parameters(preset)


@router.post("/export/xlsx")
def export_modeling_xlsx(
    scenario: ScenarioConfig,
    month: int = Query(default=1, ge=1, le=12),
) -> Response:
    """Export a live 5-sheet Excel (.xlsx) workbook with formulas for the current scenario."""
    data = build_excel_workbook(scenario, roster_month=month)
    safe_name = "".join(ch if ch.isalnum() or ch in ("-", "_") else "_" for ch in scenario.id)
    return Response(
        content=data,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="capacity_plan_{safe_name}.xlsx"'},
    )
