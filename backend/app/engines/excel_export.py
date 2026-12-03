"""Multi-sheet Excel (.xlsx) workbook generator with live formulas and executive formatting."""

from __future__ import annotations

import io

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

from app.engines.base import compute_senior_share
from app.engines.orchestrator import run_all_models
from app.engines.roster_milp import solve_roster_assignment
from app.models.domain import ScenarioConfig

# Nordic Analytical Palette
FILL_HEADER = PatternFill("solid", fgColor="17212B")
FILL_SUBHEADER = PatternFill("solid", fgColor="0F6E6E")
FILL_SECTION = PatternFill("solid", fgColor="E9F2F2")
FILL_TOTAL = PatternFill("solid", fgColor="F1F4F8")
FILL_WARN = PatternFill("solid", fgColor="FCEFD8")
FILL_HOT = PatternFill("solid", fgColor="FBE3E1")
FILL_OK = PatternFill("solid", fgColor="E4F4EC")

FONT_TITLE = Font(name="Calibri", size=14, bold=True, color="17212B")
FONT_SUB = Font(name="Calibri", size=10, italic=True, color="52606D")
FONT_HEADER = Font(name="Calibri", size=10, bold=True, color="FFFFFF")
FONT_SECTION = Font(name="Calibri", size=11, bold=True, color="0F6E6E")
FONT_BOLD = Font(name="Calibri", size=10, bold=True, color="17212B")
FONT_BODY = Font(name="Calibri", size=10, color="1F2933")

THIN_BORDER = Border(
    left=Side(style="thin", color="D9E2EC"),
    right=Side(style="thin", color="D9E2EC"),
    top=Side(style="thin", color="D9E2EC"),
    bottom=Side(style="thin", color="D9E2EC"),
)
BOTTOM_TOTAL = Border(
    top=Side(style="thin", color="17212B"),
    bottom=Side(style="double", color="17212B"),
)

FMT_PCT = "0.0%"
FMT_DEC1 = "0.0"
FMT_DEC2 = "0.00"


def _currency_fmt(currency: str) -> str:
    symbols = {"EUR": "€", "USD": "$", "GBP": "£"}
    sym = symbols.get(currency.upper(), f"{currency} ")
    return f'{sym}#,##0'


def _style_header_row(ws, row_idx: int, col_count: int, fill: PatternFill = FILL_HEADER) -> None:
    for col in range(1, col_count + 1):
        cell = ws.cell(row=row_idx, column=col)
        cell.fill = fill
        cell.font = FONT_HEADER
        cell.alignment = Alignment(horizontal="center" if col > 1 else "left", vertical="center", wrap_text=True)
        cell.border = THIN_BORDER
    ws.row_dimensions[row_idx].height = 24


def _autofit_columns(ws, min_width: int = 10, max_width: int = 38) -> None:
    for col_cells in ws.columns:
        max_len = 0
        col_letter = get_column_letter(col_cells[0].column)
        for cell in col_cells:
            val = cell.value
            if val is None:
                continue
            s = str(val)
            # Don't let long Excel formulas inflate column width
            if s.startswith("="):
                max_len = max(max_len, 12)
            else:
                max_len = max(max_len, len(s))
        ws.column_dimensions[col_letter].width = max(min_width, min(max_width, max_len + 3))


def _util_fill(ratio: float) -> PatternFill:
    if ratio >= 0.95:
        return FILL_HOT
    if ratio >= 0.85:
        return FILL_WARN
    return FILL_OK


def build_excel_workbook(scenario: ScenarioConfig, roster_month: int = 1) -> bytes:
    """Build a 5-sheet live-formula Excel workbook (.xlsx) from `scenario`."""
    comp = run_all_models(scenario)
    det = comp.models[0]
    roster_res = solve_roster_assignment(scenario, month=min(roster_month, scenario.horizon_months))
    cur_fmt = _currency_fmt(scenario.currency)

    wb = Workbook()

    # =====================================================================
    # SHEET 1: Executive Summary & 6-Model Comparison
    # =====================================================================
    ws1 = wb.active
    ws1.title = "Executive Summary"
    ws1.views.sheetView[0].showGridLines = True

    ws1["A1"] = f"Workforce Capacity & Utilization Plan — {scenario.name}"
    ws1["A1"].font = FONT_TITLE
    ws1["A2"] = (
        f"Horizon: {scenario.horizon_months} months | Currency: {scenario.currency} | "
        f"Preset: {scenario.parameters.preset.value.title()} | Mode: {scenario.calculation_mode.value}"
    )
    ws1["A2"].font = FONT_SUB

    # Workforce Supply Block
    ws1["A4"] = "Workforce Supply & Rate Card"
    ws1["A4"].font = FONT_SECTION
    supply_headers = [
        "Role Pool",
        "Supply FTE",
        "Nominal h/mo",
        "PTO %",
        "Admin %",
        "Net Avail Ratio",
        "Avail h/mo",
        "Target Util",
        "Max Cap Util",
        f"Bill Rate ({scenario.currency}/h)",
        f"Cost Rate ({scenario.currency}/h)",
    ]
    ws1.append([])  # ensure row 5 exists
    for idx, h in enumerate(supply_headers, start=1):
        ws1.cell(row=5, column=idx, value=h)
    _style_header_row(ws1, 5, len(supply_headers), FILL_SUBHEADER)

    for row_i, (label, pool) in enumerate(
        [("Senior Pool", scenario.workforce.senior), ("Regular Pool", scenario.workforce.regular)],
        start=6,
    ):
        vals = [
            label,
            pool.fte_count,
            pool.nominal_hours_per_month,
            pool.pto_holiday_pct,
            pool.internal_admin_pct,
            f"=1-D{row_i}-E{row_i}",
            f"=B{row_i}*C{row_i}*F{row_i}",
            pool.target_utilization,
            pool.max_utilization,
            pool.bill_rate,
            pool.cost_rate,
        ]
        for c_i, val in enumerate(vals, start=1):
            cell = ws1.cell(row=row_i, column=c_i, value=val)
            cell.font = FONT_BOLD if c_i == 1 else FONT_BODY
            cell.border = THIN_BORDER
            if c_i in (2,):
                cell.number_format = FMT_DEC1
            elif c_i in (3, 7):
                cell.number_format = FMT_DEC1
            elif c_i in (4, 5, 6, 8, 9):
                cell.number_format = FMT_PCT
            elif c_i in (10, 11):
                cell.number_format = cur_fmt

    # 6-Algorithm Side-by-Side Comparison Table
    ws1["A10"] = "Algorithmic Model Comparison (Across Horizon)"
    ws1["A10"].font = FONT_SECTION
    comp_headers = [
        "Model",
        "Peak Senior FTE",
        "Senior Gap",
        "Peak Regular FTE",
        "Regular Gap",
        "Senior Net Util",
        "Senior Eff Load",
        "Regular Net Util",
        "Regular Eff Load",
        "Senior Share",
        "Total Revenue",
        "Total Margin",
        "Margin %",
        "SLA Risk",
    ]
    for idx, h in enumerate(comp_headers, start=1):
        ws1.cell(row=11, column=idx, value=h)
    _style_header_row(ws1, 11, len(comp_headers))

    for offset, m in enumerate(comp.models):
        r = 12 + offset
        row_vals = [
            m.model_name,
            m.peak_senior_required_fte,
            f"=B{r}-$B$6",
            m.peak_regular_required_fte,
            f"=D{r}-$B$7",
            m.senior_util.net_available,
            m.senior_util.effective_cognitive,
            m.regular_util.net_available,
            m.regular_util.effective_cognitive,
            m.recommended_senior_share,
            m.total_revenue,
            m.total_margin,
            f"=IF(K{r}>0,L{r}/K{r},0)",
            m.sla_breach_risk,
        ]
        for c_i, val in enumerate(row_vals, start=1):
            cell = ws1.cell(row=r, column=c_i, value=val)
            cell.font = FONT_BOLD if c_i == 1 else FONT_BODY
            cell.border = THIN_BORDER
            if c_i in (2, 3, 4, 5):
                cell.number_format = FMT_DEC2
            elif c_i in (6, 7, 8, 9, 10, 13, 14):
                cell.number_format = FMT_PCT
            elif c_i in (11, 12):
                cell.number_format = cur_fmt
        ws1.cell(row=r, column=7).fill = _util_fill(m.senior_util.effective_cognitive)
        ws1.cell(row=r, column=9).fill = _util_fill(m.regular_util.effective_cognitive)

    # Insights block
    ins_row = 12 + len(comp.models) + 2
    ws1.cell(row=ins_row, column=1, value="Key Analytical Takeaways").font = FONT_SECTION
    for i, text in enumerate(comp.executive_insights, start=1):
        cell = ws1.cell(row=ins_row + i, column=1, value=f"• {text}")
        cell.font = FONT_BODY

    ws1.freeze_panes = "A6"
    _autofit_columns(ws1)

    # =====================================================================
    # SHEET 2: Accounts & Demand (Live Formulas)
    # =====================================================================
    ws2 = wb.create_sheet("Accounts & Demand")
    ws2["A1"] = "Cloud Customership Portfolio — Budgets, Complexity & Capacity Split"
    ws2["A1"].font = FONT_TITLE

    acct_headers = [
        "Customership",
        "Responsible Team(s)",
        "Budget Type",
        "Contract",
        "Monthly Budget",
        f"Senior Rate ({scenario.currency}/h)",
        f"Regular Rate ({scenario.currency}/h)",
        "Tier (1-5)",
        "Composite",
        "Senior Share",
        "Avg Billable h/mo",
        "Senior h/mo",
        "Regular h/mo",
        "Mentoring h/mo",
        "Fixed-Fee Rev",
        "T&M Rev",
        "Monthly Revenue",
        "Monthly Cost",
        "Margin %",
        "Mandatory People",
        "Required Skill Weights",
    ]
    for idx, h in enumerate(acct_headers, start=1):
        ws2.cell(row=3, column=idx, value=h)
    _style_header_row(ws2, 3, len(acct_headers))

    team_map = {t.id: t.name for t in scenario.teams}
    member_map = {m.id: m.name for m in scenario.roster}
    alloc_map = {a.customership_id: a for a in det.customership_allocations}

    start_r = 4
    active_custs = [c for c in scenario.customerships if c.active]
    for idx, c in enumerate(active_custs):
        r = start_r + idx
        alloc = alloc_map.get(c.id)
        share = alloc.senior_share if alloc else compute_senior_share(c, scenario.parameters)
        tot_h = alloc.avg_monthly_billable_hours if alloc else 0.0
        mentor_h = alloc.mentoring_hours if alloc else 0.0
        ff_rev = alloc.fixed_fee_revenue if alloc else 0.0
        tm_rev = alloc.tm_revenue if alloc else 0.0
        cost = alloc.monthly_cost if alloc else 0.0
        s_rate = c.senior_bill_rate if c.senior_bill_rate is not None else scenario.workforce.senior.bill_rate
        r_rate = c.regular_bill_rate if c.regular_bill_rate is not None else scenario.workforce.regular.bill_rate
        mand_str = ", ".join(member_map.get(mid, mid) for mid in c.mandatory_member_ids)
        skills_str = ", ".join(f"{k} ({v:g}/5)" for k, v in c.required_skill_weights.items())
        resp_names = [team_map[tid] for tid in c.effective_team_ids() if tid in team_map]

        row_vals = [
            c.name,
            ", ".join(resp_names) if resp_names else "Any team",
            c.budget_type.value,
            c.contract_type.value,
            c.monthly_budget,
            s_rate,
            r_rate,
            c.complexity_tier,
            round(c.effective_factors().composite, 2),
            share,
            tot_h,
            f"=K{r}*J{r}",
            f"=K{r}-L{r}",
            mentor_h,
            ff_rev,
            tm_rev,
            f"=O{r}+P{r}",
            cost,
            f"=IF(Q{r}>0,(Q{r}-R{r})/Q{r},0)",
            mand_str or "Flexible",
            skills_str,
        ]
        for c_i, val in enumerate(row_vals, start=1):
            cell = ws2.cell(row=r, column=c_i, value=val)
            cell.font = FONT_BOLD if c_i == 1 else FONT_BODY
            cell.border = THIN_BORDER
            if c_i == 5:
                cell.number_format = cur_fmt if c.budget_type.value == "monetary" else FMT_DEC1
            elif c_i in (6, 7, 15, 16, 17, 18):
                cell.number_format = cur_fmt
            elif c_i in (9,):
                cell.number_format = FMT_DEC2
            elif c_i in (10, 19):
                cell.number_format = FMT_PCT
            elif c_i in (11, 12, 13, 14):
                cell.number_format = FMT_DEC1

    end_r = start_r + max(0, len(active_custs) - 1)
    tot_r = end_r + 1
    ws2.cell(row=tot_r, column=1, value="Portfolio Total / Avg").font = FONT_BOLD
    for col_i, formula in [
        (11, f"=SUM(K{start_r}:K{end_r})"),
        (12, f"=SUM(L{start_r}:L{end_r})"),
        (13, f"=SUM(M{start_r}:M{end_r})"),
        (14, f"=SUM(N{start_r}:N{end_r})"),
        (15, f"=SUM(O{start_r}:O{end_r})"),
        (16, f"=SUM(P{start_r}:P{end_r})"),
        (17, f"=SUM(Q{start_r}:Q{end_r})"),
        (18, f"=SUM(R{start_r}:R{end_r})"),
        (19, f"=IF(Q{tot_r}>0,(Q{tot_r}-R{tot_r})/Q{tot_r},0)"),
    ]:
        cell = ws2.cell(row=tot_r, column=col_i, value=formula)
        cell.font = FONT_BOLD
        cell.number_format = cur_fmt if col_i in (15, 16, 17, 18) else (FMT_PCT if col_i == 19 else FMT_DEC1)
    for col_i in range(1, len(acct_headers) + 1):
        ws2.cell(row=tot_r, column=col_i).fill = FILL_TOTAL
        ws2.cell(row=tot_r, column=col_i).border = BOTTOM_TOTAL

    ws2.freeze_panes = "B4"
    _autofit_columns(ws2)

    # =====================================================================
    # SHEET 3: Monthly Capacity Plan (Live Formulas)
    # =====================================================================
    ws3 = wb.create_sheet("Monthly Capacity Plan")
    ws3["A1"] = "Monthly Senior & Regular Capacity Trajectory (Baseline Cognitive Model)"
    ws3["A1"].font = FONT_TITLE

    m_headers = [
        "Month",
        "Active Accounts",
        "Senior Billable (h)",
        "Senior Mentoring (h)",
        "Senior Context (h)",
        "Senior Avail (h)",
        "Senior Net Util",
        "Senior Eff Load",
        "Senior Req FTE",
        "Senior Supply FTE",
        "Senior Gap FTE",
        "Regular Billable (h)",
        "Regular Overhead (h)",
        "Regular Avail (h)",
        "Regular Net Util",
        "Regular Eff Load",
        "Regular Req FTE",
        "Regular Supply FTE",
        "Regular Gap FTE",
        "Revenue",
        "Cost",
        "Gross Margin",
        "Margin %",
    ]
    for idx, h in enumerate(m_headers, start=1):
        ws3.cell(row=3, column=idx, value=h)
    _style_header_row(ws3, 3, len(m_headers))

    m_start = 4
    for idx, p in enumerate(det.monthly_series):
        r = m_start + idx
        vals = [
            p.label,
            p.active_customerships,
            p.senior_demand_hours,
            p.senior_mentoring_hours,
            p.senior_context_hours,
            p.senior_available_hours,
            f"=IF(F{r}>0,C{r}/F{r},0)",
            f"=IF(F{r}>0,(C{r}+D{r}+E{r})/F{r},0)",
            p.senior_required_fte,
            p.senior_supply_fte,
            f"=I{r}-J{r}",
            p.regular_demand_hours,
            p.regular_context_hours,
            p.regular_available_hours,
            f"=IF(N{r}>0,L{r}/N{r},0)",
            f"=IF(N{r}>0,(L{r}+M{r})/N{r},0)",
            p.regular_required_fte,
            p.regular_supply_fte,
            f"=Q{r}-R{r}",
            p.revenue,
            p.cost,
            f"=T{r}-U{r}",
            f"=IF(T{r}>0,V{r}/T{r},0)",
        ]
        for c_i, val in enumerate(vals, start=1):
            cell = ws3.cell(row=r, column=c_i, value=val)
            cell.font = FONT_BOLD if c_i == 1 else FONT_BODY
            cell.border = THIN_BORDER
            if c_i in (3, 4, 5, 6, 12, 13, 14):
                cell.number_format = FMT_DEC1
            elif c_i in (9, 10, 11, 17, 18, 19):
                cell.number_format = FMT_DEC2
            elif c_i in (7, 8, 15, 16, 23):
                cell.number_format = FMT_PCT
            elif c_i in (20, 21, 22):
                cell.number_format = cur_fmt
        ws3.cell(row=r, column=8).fill = _util_fill(p.senior_util.effective_cognitive)
        ws3.cell(row=r, column=16).fill = _util_fill(p.regular_util.effective_cognitive)

    m_end = m_start + max(0, len(det.monthly_series) - 1)
    m_tot = m_end + 1
    ws3.cell(row=m_tot, column=1, value="Horizon Total").font = FONT_BOLD
    for col_i in (3, 4, 5, 6, 12, 13, 14, 20, 21, 22):
        col_l = get_column_letter(col_i)
        cell = ws3.cell(row=m_tot, column=col_i, value=f"=SUM({col_l}{m_start}:{col_l}{m_end})")
        cell.font = FONT_BOLD
        cell.number_format = cur_fmt if col_i >= 20 else FMT_DEC1
    ws3.cell(row=m_tot, column=23, value=f"=IF(T{m_tot}>0,V{m_tot}/T{m_tot},0)").number_format = FMT_PCT
    ws3.cell(row=m_tot, column=23).font = FONT_BOLD
    for col_i in range(1, len(m_headers) + 1):
        ws3.cell(row=m_tot, column=col_i).fill = FILL_TOTAL
        ws3.cell(row=m_tot, column=col_i).border = BOTTOM_TOTAL

    ws3.freeze_panes = "B4"
    _autofit_columns(ws3)

    # =====================================================================
    # SHEET 4: Teams & Skill Balance
    # =====================================================================
    ws4 = wb.create_sheet("Teams & Skill Balance")
    ws4["A1"] = "Cloud Delivery Squads — Seniority Balance & Weighted Skill Coverage"
    ws4["A1"].font = FONT_TITLE

    t_headers = [
        "Team / Squad",
        "Senior FTE",
        "Regular FTE",
        "Total FTE",
        "Actual Senior %",
        "Target Senior %",
        "Seniority Score",
        "Skill Balance Score",
        "Overall Balance",
        "Team Eff Util",
        "Weighted Skill Profile",
        "Skill Gaps",
        "Members",
    ]
    for idx, h in enumerate(t_headers, start=1):
        ws4.cell(row=3, column=idx, value=h)
    _style_header_row(ws4, 3, len(t_headers))

    for idx, ts in enumerate(roster_res.team_summaries):
        r = 4 + idx
        prof_str = ", ".join(f"{k}: {int(v * 100)}%" for k, v in ts.weighted_skill_profile.items())
        gap_str = ", ".join(f"{k}: -{int(v * 100)}%" for k, v in ts.skill_gaps.items() if v > 0.02) or "None"
        vals = [
            ts.name,
            ts.senior_fte,
            ts.regular_fte,
            f"=B{r}+C{r}",
            f"=IF(D{r}>0,B{r}/D{r},0)",
            ts.target_senior_ratio,
            ts.seniority_balance_score,
            ts.skill_balance_score,
            ts.overall_balance_score,
            ts.utilization.effective_cognitive,
            prof_str,
            gap_str,
            ", ".join(ts.member_names),
        ]
        for c_i, val in enumerate(vals, start=1):
            cell = ws4.cell(row=r, column=c_i, value=val)
            cell.font = FONT_BOLD if c_i == 1 else FONT_BODY
            cell.border = THIN_BORDER
            if c_i in (2, 3, 4):
                cell.number_format = FMT_DEC1
            elif c_i in (5, 6, 10):
                cell.number_format = FMT_PCT
            elif c_i in (7, 8, 9):
                cell.number_format = FMT_DEC1

    ws4.freeze_panes = "B4"
    _autofit_columns(ws4)

    # =====================================================================
    # SHEET 5: Roster & Assignments (MILP)
    # =====================================================================
    ws5 = wb.create_sheet("Roster & Assignments")
    ws5["A1"] = f"Optimal Named-Roster MILP Assignments (Month M{roster_res.month})"
    ws5["A1"].font = FONT_TITLE
    ws5["A2"] = (
        f"Mandatory Staff Met: {roster_res.mandatory_constraints_met}/{roster_res.mandatory_constraints_total} | "
        f"Weighted Skill Coverage: {roster_res.avg_skill_coverage * 100:.1f}% | "
        f"Context-Switch Overhead: {roster_res.total_context_switch_hours:.1f}h"
    )
    ws5["A2"].font = FONT_SUB

    r_headers = [
        "Person",
        "Role",
        "Team",
        "FTE",
        "Available (h)",
        "Billable (h)",
        "Mentoring (h)",
        "Context-Switch (h)",
        "Net Util",
        "Eff Load",
        "Accounts",
        "Weighted Cloud Skills",
        "Assigned Customerships",
    ]
    for idx, h in enumerate(r_headers, start=1):
        ws5.cell(row=4, column=idx, value=h)
    _style_header_row(ws5, 4, len(r_headers))

    for idx, emp in enumerate(roster_res.members):
        r = 5 + idx
        sk_str = ", ".join(f"{k} ({v:g}/5)" for k, v in emp.skill_weights.items())
        asgn_str = ", ".join(
            f"{'[PIN] ' if a['is_mandatory'] else ''}{a['customership_name']} ({a['hours']}h)"
            for a in emp.assignments
        )
        vals = [
            emp.name,
            emp.role.value.title(),
            emp.team_name,
            emp.fte,
            emp.available_hours,
            emp.billable_hours,
            emp.mentoring_hours,
            emp.context_switch_hours,
            f"=IF(E{r}>0,F{r}/E{r},0)",
            f"=IF(E{r}>0,(F{r}+G{r}+H{r})/E{r},0)",
            f"{emp.assigned_accounts}/{emp.max_concurrent_accounts}",
            sk_str,
            asgn_str or "Unassigned",
        ]
        for c_i, val in enumerate(vals, start=1):
            cell = ws5.cell(row=r, column=c_i, value=val)
            cell.font = FONT_BOLD if c_i == 1 else FONT_BODY
            cell.border = THIN_BORDER
            if c_i == 4:
                cell.number_format = FMT_DEC1
            elif c_i in (5, 6, 7, 8):
                cell.number_format = FMT_DEC1
            elif c_i in (9, 10):
                cell.number_format = FMT_PCT
        ws5.cell(row=r, column=10).fill = _util_fill(emp.utilization.effective_cognitive)

    ws5.freeze_panes = "B5"
    _autofit_columns(ws5)

    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()
