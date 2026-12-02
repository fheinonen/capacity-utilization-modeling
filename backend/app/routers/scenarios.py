"""Scenarios CRUD, cloning, and CSV/JSON import-export routes."""

from __future__ import annotations

import csv
import io
import json
from datetime import UTC, datetime
from uuid import uuid4

from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile
from fastapi.responses import PlainTextResponse, Response
from sqlmodel import Session, select

from app.db import get_session
from app.engines.excel_export import build_excel_workbook
from app.models.db_models import ScenarioRecord
from app.models.domain import (
    BudgetType,
    ComplexityFactors,
    ContractType,
    Customership,
    ScenarioConfig,
    ScenarioSummary,
)

router = APIRouter(prefix="/api/scenarios", tags=["scenarios"])


def _record_to_scenario(rec: ScenarioRecord) -> ScenarioConfig:
    data = json.loads(rec.payload_json)
    scen = ScenarioConfig.model_validate(data)
    scen.id = rec.id
    scen.created_at = rec.created_at
    scen.updated_at = rec.updated_at
    return scen


def _scenario_to_record(scen: ScenarioConfig, existing: ScenarioRecord | None = None) -> ScenarioRecord:
    now = datetime.now(UTC)
    payload = scen.model_dump(mode="json", exclude={"created_at", "updated_at"})
    if existing:
        existing.name = scen.name
        existing.description = scen.description
        existing.currency = scen.currency
        existing.horizon_months = scen.horizon_months
        existing.payload_json = json.dumps(payload)
        existing.updated_at = now
        return existing
    return ScenarioRecord(
        id=scen.id,
        name=scen.name,
        description=scen.description,
        currency=scen.currency,
        horizon_months=scen.horizon_months,
        payload_json=json.dumps(payload),
        created_at=now,
        updated_at=now,
    )


@router.get("", response_model=list[ScenarioSummary])
def list_scenarios(session: Session = Depends(get_session)) -> list[ScenarioSummary]:
    records = session.exec(select(ScenarioRecord).order_by(ScenarioRecord.updated_at.desc())).all()
    summaries: list[ScenarioSummary] = []
    for rec in records:
        scen = _record_to_scenario(rec)
        summaries.append(
            ScenarioSummary(
                id=scen.id,
                name=scen.name,
                description=scen.description,
                currency=scen.currency,
                horizon_months=scen.horizon_months,
                customership_count=len(scen.customerships),
                senior_fte=scen.workforce.senior.fte_count,
                regular_fte=scen.workforce.regular.fte_count,
                updated_at=rec.updated_at,
            )
        )
    return summaries


@router.get("/{scenario_id}", response_model=ScenarioConfig)
def get_scenario(scenario_id: str, session: Session = Depends(get_session)) -> ScenarioConfig:
    rec = session.get(ScenarioRecord, scenario_id)
    if not rec:
        raise HTTPException(status_code=404, detail=f"Scenario '{scenario_id}' not found")
    return _record_to_scenario(rec)


@router.post("", response_model=ScenarioConfig, status_code=201)
def create_scenario(scenario: ScenarioConfig, session: Session = Depends(get_session)) -> ScenarioConfig:
    if session.get(ScenarioRecord, scenario.id):
        scenario.id = f"scen-{uuid4().hex[:8]}"
    rec = _scenario_to_record(scenario)
    session.add(rec)
    session.commit()
    session.refresh(rec)
    return _record_to_scenario(rec)


@router.put("/{scenario_id}", response_model=ScenarioConfig)
def update_scenario(
    scenario_id: str,
    scenario: ScenarioConfig,
    session: Session = Depends(get_session),
) -> ScenarioConfig:
    rec = session.get(ScenarioRecord, scenario_id)
    if not rec:
        raise HTTPException(status_code=404, detail=f"Scenario '{scenario_id}' not found")
    scenario.id = scenario_id
    rec = _scenario_to_record(scenario, existing=rec)
    session.add(rec)
    session.commit()
    session.refresh(rec)
    return _record_to_scenario(rec)


@router.post("/{scenario_id}/clone", response_model=ScenarioConfig, status_code=201)
def clone_scenario(
    scenario_id: str,
    name: str | None = Query(default=None),
    session: Session = Depends(get_session),
) -> ScenarioConfig:
    rec = session.get(ScenarioRecord, scenario_id)
    if not rec:
        raise HTTPException(status_code=404, detail=f"Scenario '{scenario_id}' not found")
    scen = _record_to_scenario(rec)
    scen.id = f"scen-{uuid4().hex[:8]}"
    scen.name = name or f"{scen.name} (Copy)"
    cloned = _scenario_to_record(scen)
    session.add(cloned)
    session.commit()
    session.refresh(cloned)
    return _record_to_scenario(cloned)


@router.delete("/{scenario_id}")
def delete_scenario(scenario_id: str, session: Session = Depends(get_session)) -> dict[str, str]:
    rec = session.get(ScenarioRecord, scenario_id)
    if not rec:
        raise HTTPException(status_code=404, detail=f"Scenario '{scenario_id}' not found")
    session.delete(rec)
    session.commit()
    return {"status": "deleted", "id": scenario_id}


@router.get("/{scenario_id}/export/json", response_model=ScenarioConfig)
def export_scenario_json(scenario_id: str, session: Session = Depends(get_session)) -> ScenarioConfig:
    return get_scenario(scenario_id, session)


@router.get("/{scenario_id}/export/xlsx")
def export_scenario_xlsx(
    scenario_id: str,
    month: int = Query(default=1, ge=1, le=12),
    session: Session = Depends(get_session),
) -> Response:
    scen = get_scenario(scenario_id, session)
    data = build_excel_workbook(scen, roster_month=month)
    safe_name = "".join(ch if ch.isalnum() or ch in ("-", "_") else "_" for ch in scen.id)
    return Response(
        content=data,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="capacity_plan_{safe_name}.xlsx"'},
    )


@router.post("/import/json", response_model=ScenarioConfig, status_code=201)
def import_scenario_json(scenario: ScenarioConfig, session: Session = Depends(get_session)) -> ScenarioConfig:
    scenario.id = f"scen-{uuid4().hex[:8]}"
    rec = _scenario_to_record(scenario)
    session.add(rec)
    session.commit()
    session.refresh(rec)
    return _record_to_scenario(rec)


CSV_FIELDS = [
    "id",
    "name",
    "segment",
    "budget_type",
    "contract_type",
    "monthly_budget",
    "complexity_tier",
    "technical_difficulty",
    "scope_uncertainty",
    "stakeholder_overhead",
    "sla_criticality",
    "is_ongoing",
    "start_month",
    "end_month",
    "ramp_months",
    "priority",
    "preferred_team_id",
    "required_skill_weights",
    "mandatory_member_ids",
    "active",
]


@router.get("/{scenario_id}/export/csv", response_class=PlainTextResponse)
def export_customerships_csv(scenario_id: str, session: Session = Depends(get_session)) -> PlainTextResponse:
    scen = get_scenario(scenario_id, session)
    buf = io.StringIO()
    writer = csv.DictWriter(buf, fieldnames=CSV_FIELDS)
    writer.writeheader()
    for c in scen.customerships:
        f = c.effective_factors()
        sk_str = ";".join(f"{k}:{v}" for k, v in c.required_skill_weights.items())
        mand_str = ";".join(c.mandatory_member_ids)
        writer.writerow(
            {
                "id": c.id,
                "name": c.name,
                "segment": c.segment,
                "budget_type": c.budget_type.value,
                "contract_type": c.contract_type.value,
                "monthly_budget": c.monthly_budget,
                "complexity_tier": c.complexity_tier,
                "technical_difficulty": f.technical_difficulty,
                "scope_uncertainty": f.scope_uncertainty,
                "stakeholder_overhead": f.stakeholder_overhead,
                "sla_criticality": f.sla_criticality,
                "is_ongoing": str(c.is_ongoing).lower(),
                "start_month": c.start_month,
                "end_month": c.end_month,
                "ramp_months": c.ramp_months,
                "priority": c.priority,
                "preferred_team_id": c.preferred_team_id or "",
                "required_skill_weights": sk_str,
                "mandatory_member_ids": mand_str,
                "active": str(c.active).lower(),
            }
        )
    return PlainTextResponse(
        content=buf.getvalue(),
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{scen.id}_customerships.csv"'},
    )


def _parse_skill_weights(raw: str) -> dict[str, float]:
    out: dict[str, float] = {}
    for item in (raw or "").split(";"):
        item = item.strip()
        if not item:
            continue
        if ":" in item:
            k, v = item.split(":", 1)
            try:
                out[k.strip()] = max(0.1, min(1.0, float(v.strip())))
            except ValueError:
                out[k.strip()] = 1.0
        else:
            out[item] = 1.0
    return out


@router.post("/{scenario_id}/import/csv", response_model=ScenarioConfig)
async def import_customerships_csv(
    scenario_id: str,
    replace: bool = Query(default=False),
    file: UploadFile = File(...),
    session: Session = Depends(get_session),
) -> ScenarioConfig:
    rec = session.get(ScenarioRecord, scenario_id)
    if not rec:
        raise HTTPException(status_code=404, detail=f"Scenario '{scenario_id}' not found")
    scen = _record_to_scenario(rec)
    raw_bytes = await file.read()
    text = raw_bytes.decode("utf-8-sig")
    reader = csv.DictReader(io.StringIO(text))

    imported: list[Customership] = []
    for row in reader:
        name = (row.get("name") or "").strip()
        if not name:
            continue
        tier = int(float(row.get("complexity_tier") or 3))
        factors = ComplexityFactors(
            technical_difficulty=float(row.get("technical_difficulty") or tier),
            scope_uncertainty=float(row.get("scope_uncertainty") or tier),
            stakeholder_overhead=float(row.get("stakeholder_overhead") or tier),
            sla_criticality=float(row.get("sla_criticality") or tier),
        )
        b_type_raw = (row.get("budget_type") or "monetary").strip().lower()
        c_type_raw = (row.get("contract_type") or "retainer").strip().lower()
        mand_ids = [s.strip() for s in (row.get("mandatory_member_ids") or "").split(";") if s.strip()]
        imported.append(
            Customership(
                id=(row.get("id") or "").strip() or f"cust-{uuid4().hex[:8]}",
                name=name,
                segment=(row.get("segment") or "General").strip(),
                budget_type=BudgetType(b_type_raw) if b_type_raw in ("monetary", "hours") else BudgetType.MONETARY,
                contract_type=(
                    ContractType(c_type_raw)
                    if c_type_raw in ("retainer", "fixed_fee", "tm_cap")
                    else ContractType.RETAINER
                ),
                monthly_budget=max(1.0, float(row.get("monthly_budget") or 10000.0)),
                complexity_tier=max(1, min(5, tier)),
                complexity_factors=factors,
                is_ongoing=(row.get("is_ongoing") or "true").strip().lower() != "false",
                start_month=int(float(row.get("start_month") or 1)),
                end_month=int(float(row.get("end_month") or scen.horizon_months)),
                ramp_months=int(float(row.get("ramp_months") or 0)),
                priority=float(row.get("priority") or 1.0),
                preferred_team_id=(row.get("preferred_team_id") or "").strip() or None,
                required_skill_weights=_parse_skill_weights(row.get("required_skill_weights") or ""),
                mandatory_member_ids=mand_ids,
                active=(row.get("active") or "true").strip().lower() != "false",
            )
        )

    if not imported:
        raise HTTPException(status_code=400, detail="No valid customership rows found in CSV")

    scen.customerships = imported if replace else [*scen.customerships, *imported]
    rec = _scenario_to_record(scen, existing=rec)
    session.add(rec)
    session.commit()
    session.refresh(rec)
    return _record_to_scenario(rec)
