"""Unit & mathematical invariant tests for all 6 research engines + Teams/Roster MILP."""

from __future__ import annotations

import copy

from app.engines.base import compute_senior_share, preset_parameters
from app.engines.deterministic import run_deterministic
from app.engines.dro import run_dro
from app.engines.milp_solver import run_milp
from app.engines.monte_carlo import run_monte_carlo
from app.engines.orchestrator import run_all_models
from app.engines.pareto import run_pareto
from app.engines.queueing import erlang_c_probability, kingman_wait_ratio, run_queueing
from app.engines.roster_milp import optimize_balanced_teams, solve_roster_assignment
from app.engines.what_if import run_what_if
from app.models.domain import (
    AlgorithmPreset,
    BudgetType,
    CalculationMode,
    Customership,
    RoleTier,
    RosterMember,
    TeamConfig,
    WhatIfRequest,
)
from app.seed import build_seed_scenarios


def _default_scenario():
    return build_seed_scenarios()[0]


def test_utilization_triple_ordering_all_models():
    """U_gross <= U_net <= U_eff must hold across all 6 engines."""
    scen = _default_scenario()
    comp = run_all_models(scen)
    assert len(comp.models) == 6
    for model in comp.models:
        assert model.senior_util.gross_billable <= model.senior_util.net_available + 1e-4
        assert model.senior_util.net_available <= model.senior_util.effective_cognitive + 1e-4
        assert model.regular_util.gross_billable <= model.regular_util.net_available + 1e-4
        assert model.regular_util.net_available <= model.regular_util.effective_cognitive + 1e-4
        assert len(model.monthly_series) == scen.horizon_months


def test_complexity_monotonically_increases_senior_share():
    params = preset_parameters(AlgorithmPreset.BALANCED)
    shares = [
        compute_senior_share(
            Customership(name=f"T{t}", budget_type=BudgetType.HOURS, monthly_budget=100, complexity_tier=t),
            params,
        )
        for t in range(1, 6)
    ]
    for i in range(len(shares) - 1):
        assert shares[i] < shares[i + 1]


def test_milp_all_three_calculation_modes():
    scen = _default_scenario()
    for mode in (
        CalculationMode.DEMAND_DRIVEN,
        CalculationMode.SUPPLY_CONSTRAINED,
        CalculationMode.TARGET_UTILIZATION,
    ):
        s = copy.deepcopy(scen)
        s.calculation_mode = mode
        res = run_milp(s)
        assert all(st == "optimal" for st in res.diagnostics["monthly_statuses"])
        if mode == CalculationMode.DEMAND_DRIVEN:
            assert res.unserved_hours == 0.0


def test_queueing_erlang_and_kingman_monotonicity():
    assert 0.0 <= erlang_c_probability(5, 0.5) < erlang_c_probability(5, 0.85) < 1.0
    w_low = kingman_wait_ratio(5, 0.60, 0.85, 0.70)
    w_mid = kingman_wait_ratio(5, 0.80, 0.85, 0.70)
    w_high = kingman_wait_ratio(5, 0.92, 0.85, 0.70)
    assert w_low < w_mid < w_high

    q_res = run_queueing(_default_scenario())
    assert 0.35 <= q_res.diagnostics["sustainable_senior_ceiling"] <= 0.97
    assert len(q_res.diagnostics["congestion_curve"]) >= 20


def test_monte_carlo_quantiles_and_reproducibility():
    scen = _default_scenario()
    r1 = run_monte_carlo(scen)
    r2 = run_monte_carlo(scen)
    assert r1.peak_senior_required_fte == r2.peak_senior_required_fte
    pct = r1.diagnostics["senior_fte_percentiles"]
    assert pct["p50"] <= pct["p80"] <= pct["p90"] <= pct["p95"]
    assert len(r1.diagnostics["senior_fte_histogram"]) > 5


def test_dro_price_of_robustness_monotonic():
    scen = _default_scenario()
    dro_res = run_dro(scen)
    curve = dro_res.diagnostics["robustness_curve"]
    assert len(curve) >= 5
    for i in range(len(curve) - 1):
        assert curve[i]["senior_required_fte"] <= curve[i + 1]["senior_required_fte"] + 1e-6
        assert curve[i]["worst_case_shortfall_hours"] <= curve[i + 1]["worst_case_shortfall_hours"] + 1e-6


def test_pareto_frontier_non_dominated():
    scen = _default_scenario()
    p_res = run_pareto(scen)
    pts = p_res.diagnostics["frontier_points"]
    assert len(pts) >= 5
    assert any(pt["is_knee"] for pt in pts)
    # Verify non-dominance among frontier points
    for i, a in enumerate(pts):
        for j, b in enumerate(pts):
            if i == j:
                continue
            b_dom_a = (
                b["margin_pct"] >= a["margin_pct"] - 1e-6
                and b["sla_risk"] <= a["sla_risk"] + 1e-6
                and b["peak_senior_effective_util"] <= a["peak_senior_effective_util"] + 1e-6
                and (
                    b["margin_pct"] > a["margin_pct"] + 1e-4
                    or b["sla_risk"] < a["sla_risk"] - 1e-4
                    or b["peak_senior_effective_util"] < a["peak_senior_effective_util"] - 1e-4
                )
            )
            assert not b_dom_a


def test_roster_milp_enforces_mandatory_people_and_team_metrics():
    scen = _default_scenario()
    res = solve_roster_assignment(scen, month=3)
    assert res.mandatory_constraints_total > 0
    assert res.mandatory_constraints_met == res.mandatory_constraints_total
    assert len(res.team_summaries) == len(scen.teams)
    assert 0.0 <= res.avg_skill_coverage <= 1.0

    # Verify Mikko Korhonen (mandatory on NordBank & VeloPay) is assigned to both!
    mikko = next(m for m in res.members if m.member_id == "emp-mikko")
    assigned_ids = {a["customership_id"] for a in mikko.assignments}
    assert "cust-nordbank" in assigned_ids
    assert "cust-fintech-launch" in assigned_ids


def test_team_balance_milp_improves_unbalanced_teams():
    scen = _default_scenario()
    # Deliberately break team balance by putting ALL seniors into team 0 and ALL regulars into last team
    for emp in scen.roster:
        emp.team_id = scen.teams[0].id if emp.role == RoleTier.SENIOR else scen.teams[-1].id

    bal = optimize_balanced_teams(scen)
    assert bal.solver_status == "optimal"
    assert bal.after_avg_balance_score > bal.before_avg_balance_score
    assert len(bal.proposed_member_teams) == len(scen.roster)
    # Every team should now have at least 1 senior and 1 regular
    for ts in bal.team_summaries:
        assert ts.senior_fte >= 0.8
        assert ts.regular_fte >= 0.8


def test_what_if_headroom_and_hiring():
    scen = _default_scenario()
    res = run_what_if(
        WhatIfRequest(
            scenario=scen,
            senior_fte_delta=2.0,
            regular_fte_delta=2.0,
            target_net_utilization=0.80,
            max_effective_utilization=0.90,
            hypothetical_budget=25000.0,
        )
    )
    assert len(res.headroom_by_tier) == 5
    # Adding 2 Seniors + 2 Regulars should lower effective utilization vs baseline
    assert res.simulated_senior_util.effective_cognitive < res.baseline_senior_util.effective_cognitive


def test_headcount_edits_across_extreme_and_asymmetric_values():
    """Regression test: editing headcount from 0.5 up to 2000 FTE must never overflow Erlang-C or KeyError in Pareto."""
    from app.engines.orchestrator import run_all_models

    for scen_base in build_seed_scenarios():
        for s_fte, r_fte in [(0.5, 0.5), (1.0, 2.0), (20.0, 14.0), (250.0, 250.0), (1500.0, 1500.0)]:
            sc = scen_base.model_copy(deep=True)
            sc.workforce.senior.fte_count = s_fte
            sc.workforce.regular.fte_count = r_fte
            res = run_all_models(sc)
            assert len(res.models) == 6


def test_hybrid_fixed_fee_and_per_customer_rates():
    """Verify per-customer Senior/Regular rate overrides and Hybrid Fixed-Fee + T&M commercial math."""
    from app.engines.base import evaluate_month_baseline
    from app.models.domain import BudgetType, ContractType

    scen = _default_scenario()
    nordbank = next(c for c in scen.customerships if c.id == "cust-nordbank")
    assert nordbank.contract_type == ContractType.HYBRID
    assert nordbank.senior_bill_rate == 168.0
    assert nordbank.regular_bill_rate == 118.0

    # Baseline month: Fixed-Fee (26k) + T&M (22k) = 48k revenue
    snap_base = evaluate_month_baseline(scen, 1)
    nb_base = snap_base.per_account["cust-nordbank"]
    assert abs(nb_base["fixed_fee_revenue"] - 26000.0) < 1e-2
    assert abs(nb_base["tm_revenue"] - 22000.0) < 1e-2
    assert abs(nb_base["revenue"] - 48000.0) < 1e-2

    # Effort shock (+25%): Fixed-Fee revenue stays flat at 26k while T&M revenue scales +25%
    snap_shock = evaluate_month_baseline(scen, 1, demand_scale_overrides={"cust-nordbank": 1.25})
    nb_shock = snap_shock.per_account["cust-nordbank"]
    assert abs(nb_shock["fixed_fee_revenue"] - 26000.0) < 1e-2
    assert abs(nb_shock["tm_revenue"] - 27500.0) < 1e-2
    assert nb_shock["fixed_fee_hours"] > nb_base["fixed_fee_hours"]

    # Per-customer bill rates override global pool rates on T&M hours account (KoneFlow)
    kone_base = snap_base.per_account["cust-koneflow"]
    scen_high_rate = scen.model_copy(deep=True)
    kf = next(c for c in scen_high_rate.customerships if c.id == "cust-koneflow")
    assert kf.tm_budget_type == BudgetType.HOURS
    kf.senior_bill_rate = 210.0
    kf.regular_bill_rate = 150.0
    snap_hr = evaluate_month_baseline(scen_high_rate, 1)
    assert snap_hr.per_account["cust-koneflow"]["tm_revenue"] > kone_base["tm_revenue"]
    assert abs(snap_hr.per_account["cust-koneflow"]["fixed_fee_revenue"] - kone_base["fixed_fee_revenue"]) < 1e-2

    # Deterministic & MILP expose total_fixed_fee_revenue and total_tm_revenue
    det = run_deterministic(scen)
    milp = run_milp(scen)
    assert det.total_fixed_fee_revenue > 0
    assert det.total_tm_revenue > 0
    assert abs((det.total_fixed_fee_revenue + det.total_tm_revenue) - det.total_revenue) < 5.0
    assert milp.total_fixed_fee_revenue > 0
    assert milp.total_tm_revenue > 0


def test_roster_milp_zero_and_high_max_accounts():
    """Roster MILP handles max_concurrent_accounts=0 (no non-mandatory assignments) and 99 cleanly."""
    scen_zero = _default_scenario()
    for c in scen_zero.customerships:
        c.mandatory_member_ids = []
    for emp in scen_zero.roster:
        emp.max_concurrent_accounts = 0

    res_zero = solve_roster_assignment(scen_zero, month=3)
    assert all(m.assigned_accounts == 0 for m in res_zero.members)
    assert all(m.max_concurrent_accounts == 0 for m in res_zero.members)
    assert res_zero.unassigned_hours > 0

    scen_high = _default_scenario()
    for emp in scen_high.roster:
        emp.max_concurrent_accounts = 99
    res_high = solve_roster_assignment(scen_high, month=3)
    assert all(m.max_concurrent_accounts == 99 for m in res_high.members)
    assert res_high.mandatory_constraints_met == res_high.mandatory_constraints_total
