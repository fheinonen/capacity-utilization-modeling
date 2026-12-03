"""Model 5: Distributionally Robust Optimization (Wasserstein + Moment Ambiguity DRO)."""

from __future__ import annotations

import math
import numpy as np

from app.engines.base import (
    MONTH_LABELS,
    compute_utilization_triple,
    customership_effort_sigma,
    evaluate_month_baseline,
    fte_needed_for_effective_hours,
)
from app.engines.deterministic import _aggregate_summary
from app.models.domain import (
    CustomershipAllocation,
    ModelSummaryMetrics,
    MonthlyCapacityPoint,
    ScenarioConfig,
)


def _dro_optimal_capacity(
    mean_hours: float,
    std_hours: float,
    wasserstein_eps: float,
    cov_inflation: float,
    shortfall_mult: float,
) -> tuple[float, float]:
    """Solve closed-form Scarf/Delage-Ye + Wasserstein-1 DRO staffing level.

    Given:
      - Moment ambiguity (Scarf 1958 / Delage & Ye 2010):
        For worst-case distribution with mean mu and inflated std sigma_inf = std * sqrt(cov_inflation),
        min_x [ c_u * x + c_o * sup_Q E_Q[(D - x)_+] ] has optimal solution:
          x_moment* = mu + (sigma_inf / 2) * (sqrt(r) - 1 / sqrt(r))
        where r = (c_o - c_u) / c_u = shortfall_mult - 1.
      - Type-1 Wasserstein ball of relative radius eps (Mohajerin Esfahani & Kuhn 2018):
        Worst-case expected shortfall adds Lipschitz penalty eps * mu * (1 + 0.5 * std/mu).
        Protecting capacity against Wasserstein shift adds eps * mu * sqrt(shortfall_mult / 2).

    Returns (robust_capacity_hours, worst_case_expected_shortfall_at_supply).
    """
    if mean_hours <= 0.0:
        return (0.0, 0.0)
    sigma_inf = std_hours * math.sqrt(max(1.0, cov_inflation))
    r = max(0.15, shortfall_mult - 1.0)
    moment_buffer = 0.5 * sigma_inf * (math.sqrt(r) - 1.0 / math.sqrt(r))
    # Ensure moment buffer is non-negative when shortfall penalty > staffing cost
    moment_buffer = max(0.0, moment_buffer)
    wasserstein_buffer = wasserstein_eps * mean_hours * math.sqrt(shortfall_mult / 2.0)
    robust_hours = mean_hours + moment_buffer + wasserstein_buffer
    return (robust_hours, moment_buffer + wasserstein_buffer)


def _worst_case_shortfall(supply_hours: float, mean_hours: float, std_hours: float, eps: float, cov_inf: float) -> float:
    """Scarf + Wasserstein worst-case expected shortfall E_Q[(D - supply)_+]."""
    if mean_hours <= 0.0:
        return 0.0
    sigma_inf = std_hours * math.sqrt(max(1.0, cov_inf))
    delta = mean_hours - supply_hours
    # Exact Scarf bound: 0.5 * (sqrt(delta^2 + sigma^2) + delta)
    scarf = 0.5 * (math.sqrt(delta * delta + sigma_inf * sigma_inf) + delta)
    # Wasserstein-1 Lipschitz=1 additive worst-case shift
    return scarf + eps * mean_hours


def run_dro(scenario: ScenarioConfig) -> ModelSummaryMetrics:
    """Compute Wasserstein & Moment-Ambiguity Distributionally Robust capacity plan."""
    horizon = scenario.horizon_months
    params = scenario.parameters
    w_s = scenario.workforce.senior
    w_r = scenario.workforce.regular

    monthly_series: list[MonthlyCapacityPoint] = []
    acct_accum: dict[str, dict[str, float]] = {}
    acct_months: dict[str, int] = {}

    total_rev = 0.0
    total_cost = 0.0
    total_s_bill = 0.0
    total_r_bill = 0.0
    wc_shortfall_s_total = 0.0
    wc_shortfall_r_total = 0.0

    # Store peak month stats to generate "Price of Robustness" curve across epsilon
    peak_stats = {"s_mean": 0.0, "s_std": 0.0, "r_mean": 0.0, "r_std": 0.0, "s_avail": 1.0, "r_avail": 1.0}

    for m in range(1, horizon + 1):
        snap = evaluate_month_baseline(scenario, m)
        s_nom = w_s.nominal_hours(m)
        r_nom = w_r.nominal_hours(m)
        s_avail = w_s.available_hours(m)
        r_avail = w_r.available_hours(m)
        s_fte = w_s.fte_for_month(m)
        r_fte = w_r.fte_for_month(m)

        active = snap.active_customerships
        k = len(active)
        if k == 0:
            monthly_series.append(
                MonthlyCapacityPoint(
                    month=m,
                    label=MONTH_LABELS[m - 1] if m <= len(MONTH_LABELS) else f"M{m}",
                    active_customerships=0,
                    senior_demand_hours=0.0,
                    senior_mentoring_hours=0.0,
                    senior_context_hours=0.0,
                    senior_available_hours=round(s_avail, 1),
                    senior_nominal_hours=round(s_nom, 1),
                    senior_required_fte=0.0,
                    senior_supply_fte=round(s_fte, 2),
                    senior_util=compute_utilization_triple(0, 0, 0, s_nom, s_avail),
                    regular_demand_hours=0.0,
                    regular_context_hours=0.0,
                    regular_available_hours=round(r_avail, 1),
                    regular_nominal_hours=round(r_nom, 1),
                    regular_required_fte=0.0,
                    regular_supply_fte=round(r_fte, 2),
                    regular_util=compute_utilization_triple(0, 0, 0, r_nom, r_avail),
                    revenue=0.0,
                    cost=round(s_nom * w_s.cost_rate + r_nom * w_r.cost_rate, 2),
                    gross_margin=round(-(s_nom * w_s.cost_rate + r_nom * w_r.cost_rate), 2),
                    margin_pct=0.0,
                )
            )
            continue

        # Build portfolio demand covariance matrix Sigma across active customerships
        s_cs_mult = 1.0 + (snap.senior_context / max(1e-6, snap.senior_billable))
        r_base_cs = max(0.0, snap.regular_context - sum(snap.per_account[c.id]["regular_drag_hours"] for c in active))
        r_cs_mult = 1.0 + (r_base_cs / max(1e-6, snap.regular_billable))

        s_eff_vec = np.array(
            [
                snap.per_account[c.id]["senior_hours"] * s_cs_mult + snap.per_account[c.id]["mentoring_hours"]
                for c in active
            ],
            dtype=np.float64,
        )
        r_eff_vec = np.array(
            [
                snap.per_account[c.id]["regular_hours"] * r_cs_mult + snap.per_account[c.id]["regular_drag_hours"]
                for c in active
            ],
            dtype=np.float64,
        )
        sigmas = np.array([customership_effort_sigma(c, params) for c in active], dtype=np.float64)

        rho_c = params.mc_portfolio_correlation
        corr = np.full((k, k), rho_c, dtype=np.float64)
        np.fill_diagonal(corr, 1.0)

        s_std_vec = s_eff_vec * sigmas
        r_std_vec = r_eff_vec * sigmas
        s_var = float(s_std_vec @ corr @ s_std_vec)
        r_var = float(r_std_vec @ corr @ r_std_vec)
        s_std = math.sqrt(max(0.0, s_var))
        r_std = math.sqrt(max(0.0, r_var))

        s_mean = float(np.sum(s_eff_vec))
        r_mean = float(np.sum(r_eff_vec))

        if s_mean + r_mean > peak_stats["s_mean"] + peak_stats["r_mean"]:
            peak_stats = {
                "s_mean": s_mean,
                "s_std": s_std,
                "r_mean": r_mean,
                "r_std": r_std,
                "s_avail": s_avail,
                "r_avail": r_avail,
            }

        s_robust_h, s_buf = _dro_optimal_capacity(
            s_mean, s_std, params.dro_wasserstein_radius, params.dro_covariance_inflation, params.dro_shortfall_penalty_mult
        )
        r_robust_h, r_buf = _dro_optimal_capacity(
            r_mean, r_std, params.dro_wasserstein_radius, params.dro_covariance_inflation, params.dro_shortfall_penalty_mult
        )

        # Worst-case expected shortfall against current team supply
        wc_s = _worst_case_shortfall(
            s_avail * w_s.max_utilization, s_mean, s_std, params.dro_wasserstein_radius, params.dro_covariance_inflation
        )
        wc_r = _worst_case_shortfall(
            r_avail * w_r.max_utilization, r_mean, r_std, params.dro_wasserstein_radius, params.dro_covariance_inflation
        )
        wc_shortfall_s_total += wc_s
        wc_shortfall_r_total += wc_r

        # Robust worst-case cost (fixed payroll + worst-case shortfall recourse)
        cost_m = (
            s_nom * w_s.cost_rate
            + r_nom * w_r.cost_rate
            + wc_s * w_s.cost_rate * params.dro_shortfall_penalty_mult
            + wc_r * w_r.cost_rate * params.dro_shortfall_penalty_mult
        )
        margin_m = snap.revenue - cost_m

        s_util = compute_utilization_triple(
            snap.senior_billable, snap.senior_mentoring, snap.senior_context + s_buf, s_nom, s_avail
        )
        r_util = compute_utilization_triple(
            snap.regular_billable, 0.0, snap.regular_context + r_buf, r_nom, r_avail
        )

        s_req_fte = fte_needed_for_effective_hours(s_robust_h, w_s, w_s.target_utilization)
        r_req_fte = fte_needed_for_effective_hours(r_robust_h, w_r, w_r.target_utilization)

        # Cantelli / Chebyshev upper bound on overload probability under moment ambiguity
        s_slack = s_avail * w_s.max_utilization - s_mean
        r_slack = r_avail * w_r.max_utilization - r_mean
        s_sigma_inf = s_std * math.sqrt(params.dro_covariance_inflation) + params.dro_wasserstein_radius * s_mean
        r_sigma_inf = r_std * math.sqrt(params.dro_covariance_inflation) + params.dro_wasserstein_radius * r_mean
        p_ov_s = (s_sigma_inf ** 2) / (s_sigma_inf ** 2 + s_slack ** 2) if s_slack > 0 else 1.0
        p_ov_r = (r_sigma_inf ** 2) / (r_sigma_inf ** 2 + r_slack ** 2) if r_slack > 0 else 1.0
        sla_risk_m = min(1.0, max(p_ov_s, p_ov_r))

        monthly_series.append(
            MonthlyCapacityPoint(
                month=m,
                label=MONTH_LABELS[m - 1] if m <= len(MONTH_LABELS) else f"M{m}",
                active_customerships=k,
                senior_demand_hours=round(snap.senior_billable, 1),
                senior_mentoring_hours=round(snap.senior_mentoring, 1),
                senior_context_hours=round(snap.senior_context + s_buf, 1),
                senior_available_hours=round(s_avail, 1),
                senior_nominal_hours=round(s_nom, 1),
                senior_required_fte=round(s_req_fte, 2),
                senior_supply_fte=round(s_fte, 2),
                senior_util=s_util,
                regular_demand_hours=round(snap.regular_billable, 1),
                regular_context_hours=round(snap.regular_context + r_buf, 1),
                regular_available_hours=round(r_avail, 1),
                regular_nominal_hours=round(r_nom, 1),
                regular_required_fte=round(r_req_fte, 2),
                regular_supply_fte=round(r_fte, 2),
                regular_util=r_util,
                revenue=round(snap.revenue, 2),
                cost=round(cost_m, 2),
                gross_margin=round(margin_m, 2),
                margin_pct=round((margin_m / snap.revenue * 100.0) if snap.revenue > 0 else 0.0, 2),
                unserved_hours=0.0,
                sla_breach_prob=round(sla_risk_m, 4),
            )
        )

        total_rev += snap.revenue
        total_cost += cost_m
        total_s_bill += snap.senior_billable
        total_r_bill += snap.regular_billable

        for idx, cust in enumerate(active):
            entry = snap.per_account[cust.id]
            acct_months[cust.id] = acct_months.get(cust.id, 0) + 1
            if cust.id not in acct_accum:
                acct_accum[cust.id] = {k_: 0.0 for k_ in entry}
                acct_accum[cust.id]["sigma"] = 0.0
            for k_, v_ in entry.items():
                acct_accum[cust.id][k_] += v_
            acct_accum[cust.id]["sigma"] += float(sigmas[idx])

    # Price of Robustness sensitivity curve across Wasserstein radius epsilon in [0.00 .. 0.30]
    robustness_curve = []
    for step in range(0, 31, 3):
        eps_val = step / 100.0
        s_h_e, _ = _dro_optimal_capacity(
            peak_stats["s_mean"], peak_stats["s_std"], eps_val, params.dro_covariance_inflation, params.dro_shortfall_penalty_mult
        )
        r_h_e, _ = _dro_optimal_capacity(
            peak_stats["r_mean"], peak_stats["r_std"], eps_val, params.dro_covariance_inflation, params.dro_shortfall_penalty_mult
        )
        wc_s_e = _worst_case_shortfall(
            peak_stats["s_avail"] * w_s.max_utilization,
            peak_stats["s_mean"],
            peak_stats["s_std"],
            eps_val,
            params.dro_covariance_inflation,
        )
        wc_r_e = _worst_case_shortfall(
            peak_stats["r_avail"] * w_r.max_utilization,
            peak_stats["r_mean"],
            peak_stats["r_std"],
            eps_val,
            params.dro_covariance_inflation,
        )
        robustness_curve.append(
            {
                "epsilon": round(eps_val, 2),
                "senior_required_fte": round(fte_needed_for_effective_hours(s_h_e, w_s, w_s.target_utilization), 2),
                "regular_required_fte": round(fte_needed_for_effective_hours(r_h_e, w_r, w_r.target_utilization), 2),
                "worst_case_shortfall_hours": round(wc_s_e + wc_r_e, 1),
            }
        )

    allocations: list[CustomershipAllocation] = []
    for c in scenario.customerships:
        if c.id not in acct_accum:
            continue
        nm = max(1, acct_months[c.id])
        a = acct_accum[c.id]
        rev = a["revenue"] / nm
        cost = a["cost"] / nm
        s_rate = c.senior_bill_rate if c.senior_bill_rate is not None else w_s.bill_rate
        r_rate = c.regular_bill_rate if c.regular_bill_rate is not None else w_r.bill_rate
        allocations.append(
            CustomershipAllocation(
                customership_id=c.id,
                name=c.name,
                contract_type=c.contract_type.value,
                senior_bill_rate_effective=round(s_rate, 2),
                regular_bill_rate_effective=round(r_rate, 2),
                complexity_tier=c.complexity_tier,
                composite_complexity=round(c.effective_factors().composite, 2),
                avg_monthly_billable_hours=round(a["total_hours"] / nm, 1),
                fixed_fee_hours=round(a.get("fixed_fee_hours", 0.0) / nm, 1),
                tm_hours=round(a.get("tm_hours", 0.0) / nm, 1),
                senior_hours=round(a["senior_hours"] / nm, 1),
                regular_hours=round(a["regular_hours"] / nm, 1),
                senior_share=round(a["senior_share"] / nm, 4),
                mentoring_hours=round(a["mentoring_hours"] / nm, 1),
                context_switch_hours=round(a["context_hours"] / nm, 1),
                monthly_revenue=round(rev, 2),
                fixed_fee_revenue=round(a.get("fixed_fee_revenue", 0.0) / nm, 2),
                tm_revenue=round(a.get("tm_revenue", 0.0) / nm, 2),
                monthly_cost=round(cost, 2),
                margin_pct=round(((rev - cost) / rev * 100.0) if rev > 0 else 0.0, 1),
                risk_score=round(min(1.0, (a["sigma"] / nm) * 2.2), 3),
            )
        )

    avg_sla = sum(p.sla_breach_prob for p in monthly_series) / max(1, len(monthly_series))
    return _aggregate_summary(
        model_id="dro",
        model_name=f"Distributionally Robust (Wasserstein ε={params.dro_wasserstein_radius:.2f})",
        category="Modern Robust OR (2018–2026)",
        tagline="Ambiguity-set staffing resilient to miscalibrated complexity & tail shocks",
        monthly_series=monthly_series,
        allocations=allocations,
        total_rev=total_rev,
        total_cost=total_cost,
        total_unserved=0.0,
        total_s_bill=total_s_bill,
        total_r_bill=total_r_bill,
        overload_prob_override=avg_sla,
        sla_risk_override=avg_sla,
        diagnostics={
            "wasserstein_radius": params.dro_wasserstein_radius,
            "covariance_inflation": params.dro_covariance_inflation,
            "shortfall_penalty_mult": params.dro_shortfall_penalty_mult,
            "worst_case_senior_shortfall_hours": round(wc_shortfall_s_total, 1),
            "worst_case_regular_shortfall_hours": round(wc_shortfall_r_total, 1),
            "robustness_curve": robustness_curve,
        },
    )
