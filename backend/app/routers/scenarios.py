"""Scenarios CRUD, cloning, and CSV/JSON import-export routes."""

from __future__ import annotations

import csv
import io
import json
import re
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
    RoleTier,
    RosterMember,
    ScenarioConfig,
    ScenarioSummary,
    TeamConfig,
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
    "fixed_fee_revenue",
    "fixed_fee_hours",
    "tm_budget",
    "tm_budget_type",
    "senior_bill_rate",
    "regular_bill_rate",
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
    "responsible_team_ids",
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
        resp_teams = c.effective_team_ids()
        writer.writerow(
            {
                "id": c.id,
                "name": c.name,
                "segment": c.segment,
                "budget_type": c.budget_type.value,
                "contract_type": c.contract_type.value,
                "monthly_budget": c.monthly_budget,
                "fixed_fee_revenue": "" if c.fixed_fee_revenue is None else c.fixed_fee_revenue,
                "fixed_fee_hours": "" if c.fixed_fee_hours is None else c.fixed_fee_hours,
                "tm_budget": "" if c.tm_budget is None else c.tm_budget,
                "tm_budget_type": c.tm_budget_type.value,
                "senior_bill_rate": "" if c.senior_bill_rate is None else c.senior_bill_rate,
                "regular_bill_rate": "" if c.regular_bill_rate is None else c.regular_bill_rate,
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
                "preferred_team_id": resp_teams[0] if resp_teams else "",
                "responsible_team_ids": ";".join(resp_teams),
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


ROSTER_CSV_FIELDS = [
    "id",
    "name",
    "role",
    "team",
    "fte",
    "max_concurrent_accounts",
    "skill_weights",
    "pto_pct_override",
    "active",
]

TEAM_PALETTE = ["#0F6E6E", "#2E5A88", "#B86B1A", "#278759", "#9A3F38"]


def _detect_csv_delimiter(text: str) -> str:
    first_line = next((line for line in text.splitlines() if line.strip()), "")
    if first_line.count(";") > first_line.count(","):
        return ";"
    return ","


def _clean_header(key: str) -> str:
    k = (key or "").strip().lower()
    if "(" in k:
        k = k.split("(", 1)[0].strip()
    return k.rstrip("*").strip()


def _norm_row(row: dict) -> dict[str, str]:
    return {_clean_header(k): (v or "").strip() for k, v in row.items() if k is not None}


def _parse_float(raw: str, default: float) -> float:
    cleaned = (raw or "").strip().replace("%", "").replace("€", "").replace("$", "").replace(" ", "")
    if not cleaned:
        return default
    # Handle European decimal comma when no dot is present
    if "," in cleaned and "." not in cleaned:
        cleaned = cleaned.replace(",", ".")
    try:
        val = float(cleaned)
        if "%" in (raw or "") and val > 1.0:
            return val / 100.0
        return val
    except ValueError:
        return default


def _parse_skill_score(raw: str, default: float = 4.0) -> float:
    v = _parse_float(raw, default)
    if v <= 0.0:
        return 0.0
    if v < 1.0:
        v = v * 5.0
    return round(max(1.0, min(5.0, v)), 1)


def _parse_skill_weights(raw: str) -> dict[str, float]:
    out: dict[str, float] = {}
    # Support both ';' and '|' as multi-skill separators (avoids conflict with ';' CSV delimiter)
    sep = "|" if "|" in (raw or "") else ";"
    for item in (raw or "").split(sep):
        item = item.strip()
        if not item:
            continue
        if ":" in item:
            k, v = item.split(":", 1)
            sc = _parse_skill_score(v, 4.0)
            if sc > 0:
                out[k.strip()] = sc
        else:
            out[item] = 4.0
    return out


KNOWN_ROSTER_META_COLS = {
    "id",
    "name",
    "person",
    "employee",
    "role",
    "seniority",
    "team",
    "team_id",
    "squad",
    "fte",
    "max_concurrent_accounts",
    "max_accounts",
    "skill_weights",
    "skills",
    "pto_pct_override",
    "pto",
    "active",
}


def _resolve_or_create_team(scen: ScenarioConfig, raw_team: str) -> str | None:
    ref = (raw_team or "").strip()
    if not ref:
        return None
    low = ref.lower()
    for t in scen.teams:
        if t.id.lower() == low or t.name.lower() == low:
            return t.id
    # Auto-create team if a new team name was provided in CSV
    new_team = TeamConfig(
        id=f"team-{uuid4().hex[:6]}",
        name=ref,
        description="Imported from CSV",
        color=TEAM_PALETTE[len(scen.teams) % len(TEAM_PALETTE)],
        target_senior_ratio=0.35,
        target_skill_weights={"AWS": 4.0, "Azure": 4.0, "Google Cloud": 3.5, "Kubernetes": 4.0},
    )
    scen.teams.append(new_team)
    return new_team.id


def _resolve_mandatory_members(scen: ScenarioConfig, raw: str) -> list[str]:
    sep = "|" if "|" in (raw or "") else ";"
    out: list[str] = []
    for token in (raw or "").split(sep):
        t = token.strip()
        if not t:
            continue
        low = t.lower()
        matched = next((m.id for m in scen.roster if m.id.lower() == low or m.name.lower() == low), None)
        out.append(matched or t)
    return list(dict.fromkeys(out))


@router.get("/{scenario_id}/export/roster-csv", response_class=PlainTextResponse)
def export_roster_csv(scenario_id: str, session: Session = Depends(get_session)) -> PlainTextResponse:
    scen = get_scenario(scenario_id, session)
    team_name = {t.id: t.name for t in scen.teams}
    buf = io.StringIO()
    writer = csv.DictWriter(buf, fieldnames=ROSTER_CSV_FIELDS)
    writer.writeheader()
    for m in scen.roster:
        sk_str = ";".join(f"{k}:{v}" for k, v in m.skill_weights.items())
        writer.writerow(
            {
                "id": m.id,
                "name": m.name,
                "role": m.role.value,
                "team": team_name.get(m.team_id or "", m.team_id or ""),
                "fte": m.fte,
                "max_concurrent_accounts": m.max_concurrent_accounts,
                "skill_weights": sk_str,
                "pto_pct_override": "" if m.pto_pct_override is None else m.pto_pct_override,
                "active": str(m.active).lower(),
            }
        )
    return PlainTextResponse(
        content=buf.getvalue(),
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{scen.id}_people.csv"'},
    )


@router.post("/{scenario_id}/import/roster-csv", response_model=ScenarioConfig)
async def import_roster_csv(
    scenario_id: str,
    replace: bool = Query(default=False),
    sync_pools: bool = Query(default=True),
    file: UploadFile = File(...),
    session: Session = Depends(get_session),
) -> ScenarioConfig:
    rec = session.get(ScenarioRecord, scenario_id)
    if not rec:
        raise HTTPException(status_code=404, detail=f"Scenario '{scenario_id}' not found")
    scen = _record_to_scenario(rec)
    raw_bytes = await file.read()
    text = raw_bytes.decode("utf-8-sig")
    delim = _detect_csv_delimiter(text)
    reader = csv.DictReader(io.StringIO(text), delimiter=delim)

    imported: list[RosterMember] = []
    for raw_row in reader:
        row = _norm_row(raw_row)
        name = row.get("name") or row.get("person") or row.get("employee") or ""
        if not name:
            continue
        role_raw = (row.get("role") or row.get("seniority") or "regular").lower()
        role = RoleTier.SENIOR if role_raw.startswith(("sen", "sr", "lead", "prin")) else RoleTier.REGULAR
        team_raw = row.get("team") or row.get("team_id") or row.get("squad") or ""
        team_id = _resolve_or_create_team(scen, team_raw)

        defs = scen.defaults
        fte_val = _parse_float(row.get("fte") or "", defs.default_member_fte)
        if fte_val > 1.0:
            fte_val = fte_val / 100.0
        fte_val = max(0.2, min(1.0, fte_val))

        max_accts = max(
            0,
            min(
                99,
                int(
                    round(
                        _parse_float(
                            row.get("max_concurrent_accounts") or row.get("max_accounts") or "",
                            float(defs.default_max_concurrent_accounts),
                        )
                    )
                ),
            ),
        )
        skills_raw = row.get("skill_weights") or row.get("skills") or ""
        sw = _parse_skill_weights(skills_raw)

        # Also support Wide Skill Matrix columns (any extra numeric 1-5 column becomes a skill!)
        for orig_key, orig_val in raw_row.items():
            if not orig_key or orig_val is None:
                continue
            k_clean = orig_key.strip()
            if _clean_header(k_clean) in KNOWN_ROSTER_META_COLS:
                continue
            v_clean = str(orig_val).strip()
            if not v_clean:
                continue
            num = _parse_float(v_clean, -1.0)
            if num > 0.0:
                sw[k_clean] = _parse_skill_score(v_clean, 4.0)

        pto_raw = row.get("pto_pct_override") or row.get("pto") or ""
        pto_override = None
        if pto_raw:
            p = _parse_float(pto_raw, 0.12)
            pto_override = max(0.0, min(0.5, p / 100.0 if p > 1.0 else p))

        imported.append(
            RosterMember(
                id=row.get("id") or f"emp-{uuid4().hex[:8]}",
                name=name,
                role=role,
                team_id=team_id,
                fte=round(fte_val, 2),
                skills=list(sw.keys()),
                skill_weights=sw,
                max_concurrent_accounts=max_accts,
                pto_pct_override=pto_override,
                active=(row.get("active") or "true").lower() not in ("false", "0", "no"),
            )
        )

    if not imported:
        raise HTTPException(status_code=400, detail="No valid people rows found in CSV (requires a 'name' column)")

    scen.roster = imported if replace else [*scen.roster, *imported]

    if sync_pools:
        active_roster = [m for m in scen.roster if m.active]
        s_fte = sum(m.fte for m in active_roster if m.role == RoleTier.SENIOR)
        r_fte = sum(m.fte for m in active_roster if m.role == RoleTier.REGULAR)
        if s_fte > 0:
            scen.workforce.senior.fte_count = round(s_fte, 2)
        if r_fte > 0:
            scen.workforce.regular.fte_count = round(r_fte, 2)

    rec = _scenario_to_record(scen, existing=rec)
    session.add(rec)
    session.commit()
    session.refresh(rec)
    return _record_to_scenario(rec)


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
    delim = _detect_csv_delimiter(text)
    reader = csv.DictReader(io.StringIO(text), delimiter=delim)

    defs = scen.defaults
    imported: list[Customership] = []
    for raw_row in reader:
        row = _norm_row(raw_row)
        name = row.get("name") or row.get("customership") or row.get("customer") or row.get("account") or ""
        if not name:
            continue
        tier = max(
            1,
            min(
                5,
                int(
                    round(
                        _parse_float(
                            row.get("complexity_tier") or row.get("complexity") or "",
                            float(defs.default_complexity_tier),
                        )
                    )
                ),
            ),
        )
        factors = ComplexityFactors(
            technical_difficulty=max(1.0, min(5.0, _parse_float(row.get("technical_difficulty") or "", float(tier)))),
            scope_uncertainty=max(1.0, min(5.0, _parse_float(row.get("scope_uncertainty") or "", float(tier)))),
            stakeholder_overhead=max(1.0, min(5.0, _parse_float(row.get("stakeholder_overhead") or "", float(tier)))),
            sla_criticality=max(1.0, min(5.0, _parse_float(row.get("sla_criticality") or "", float(tier)))),
        )
        b_type_raw = (row.get("budget_type") or "monetary").lower()
        c_type_raw = (row.get("contract_type") or "").lower().replace("-", "_").replace(" ", "_")

        def _opt_pos_float(*keys: str) -> float | None:
            for k in keys:
                val = (row.get(k) or "").strip()
                if val:
                    parsed = _parse_float(val, -1.0)
                    if parsed > 0:
                        return parsed
            return None

        ff_rev = _opt_pos_float("fixed_fee_revenue", "fixed_fee", "fixed_revenue")
        ff_hours = _opt_pos_float("fixed_fee_hours", "fixed_hours", "run_hours")
        tm_bud = _opt_pos_float("tm_budget", "t_m_budget", "variable_budget")
        tm_b_type_raw = (row.get("tm_budget_type") or b_type_raw or "monetary").lower()
        s_rate_ov = _opt_pos_float("senior_bill_rate", "senior_rate")
        r_rate_ov = _opt_pos_float("regular_bill_rate", "regular_rate")

        if c_type_raw in ("retainer", "fixed_fee", "tm_cap", "hybrid"):
            contract_type = ContractType(c_type_raw)
        elif ff_rev is not None and tm_bud is not None:
            contract_type = ContractType.HYBRID
        elif ff_rev is not None:
            contract_type = ContractType.FIXED_FEE
        else:
            contract_type = defs.default_contract_type

        fallback_budget = (ff_rev or 0.0) + (tm_bud or 0.0) if (ff_rev or tm_bud) else defs.default_monthly_budget
        budget_val = max(1.0, _parse_float(row.get("monthly_budget") or row.get("budget") or "", fallback_budget))

        pref_team_raw = (
            row.get("responsible_team_ids")
            or row.get("responsible_teams")
            or row.get("teams")
            or row.get("preferred_team_id")
            or row.get("preferred_team")
            or row.get("team")
            or ""
        )
        resp_team_ids: list[str] = []
        for token in re.split(r"[;|]", pref_team_raw):
            tid = _resolve_or_create_team(scen, token)
            if tid and tid not in resp_team_ids:
                resp_team_ids.append(tid)
        pref_team_id = resp_team_ids[0] if resp_team_ids else None
        mand_raw = row.get("mandatory_member_ids") or row.get("mandatory_people") or row.get("mandatory") or ""
        mand_ids = _resolve_mandatory_members(scen, mand_raw)
        skills_raw = row.get("required_skill_weights") or row.get("skills") or ""
        d_sk = defs.default_skill_level
        parsed_skills = _parse_skill_weights(skills_raw) or {
            "AWS": d_sk,
            "Azure": d_sk,
            "Google Cloud": d_sk,
            "Kubernetes": d_sk,
        }

        imported.append(
            Customership(
                id=row.get("id") or f"cust-{uuid4().hex[:8]}",
                name=name,
                segment=row.get("segment") or "Cloud Platform",
                budget_type=BudgetType.HOURS if b_type_raw.startswith("h") else BudgetType.MONETARY,
                contract_type=contract_type,
                monthly_budget=budget_val,
                fixed_fee_revenue=ff_rev,
                fixed_fee_hours=ff_hours,
                tm_budget=tm_bud,
                tm_budget_type=BudgetType.HOURS if tm_b_type_raw.startswith("h") else BudgetType.MONETARY,
                senior_bill_rate=s_rate_ov,
                regular_bill_rate=r_rate_ov,
                complexity_tier=tier,
                complexity_factors=factors,
                is_ongoing=(row.get("is_ongoing") or "true").lower() not in ("false", "0", "no"),
                start_month=max(1, int(round(_parse_float(row.get("start_month") or "1", 1.0)))),
                end_month=max(1, int(round(_parse_float(row.get("end_month") or str(scen.horizon_months), float(scen.horizon_months))))),
                ramp_months=max(0, min(6, int(round(_parse_float(row.get("ramp_months") or "0", 0.0))))),
                priority=max(0.1, min(5.0, _parse_float(row.get("priority") or "2.5", 2.5))),
                preferred_team_id=pref_team_id,
                responsible_team_ids=resp_team_ids,
                required_skill_weights=parsed_skills,
                mandatory_member_ids=mand_ids,
                active=(row.get("active") or "true").lower() not in ("false", "0", "no"),
            )
        )

    if not imported:
        raise HTTPException(status_code=400, detail="No valid customership rows found in CSV (requires a 'name' column)")

    scen.customerships = imported if replace else [*scen.customerships, *imported]
    rec = _scenario_to_record(scen, existing=rec)
    session.add(rec)
    session.commit()
    session.refresh(rec)
    return _record_to_scenario(rec)
