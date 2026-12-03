"""Model 4: Stochastic Monte Carlo Simulation & Chance-Constrained Capacity."""

from __future__ import annotations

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


def _histogram_bins(values: np.ndarray, num_bins: int = 22) -> list[dict[str, float]]:
    if len(values) == 0:
        return []
    counts, edges = np.histogram(values, bins=num_bins)
    total = float(len(values))
    return [
        {
            "bin_start": round(float(edges[i]), 2),
            "bin_end": round(float(edges[i + 1]), 2),
            "midpoint": round(float(0.5 * (edges[i] + edges[i + 1])), 2),
            "probability": round(float(counts[i] / total), 4),
            "count": int(counts[i]),
        }
        for i in range(len(counts))
    ]


def run_monte_carlo(scenario: ScenarioConfig) -> ModelSummaryMetrics:
    """Run Cholesky-correlated lognormal simulations for P50/P80/P90/P95 & CVaR95 sizing."""
    horizon = scenario.horizon_months
    params = scenario.parameters
    w_s = scenario.workforce.senior
    w_r = scenario.workforce.regular
    n_trials = params.mc_trials
    alpha = params.chance_constraint_confidence

    rng = np.random.default_rng(params.random_seed)

    monthly_series: list[MonthlyCapacityPoint] = []
    acct_accum: dict[str, dict[str, float]] = {}
    acct_months: dict[str, int] = {}

    total_rev = 0.0
    total_cost = 0.0
    total_s_bill = 0.0
    total_r_bill = 0.0

    # Store peak-month simulation arrays for rich frontend histograms
    peak_s_fte_samples: np.ndarray | None = None
    peak_r_fte_samples: np.ndarray | None = None
    peak_s_util_samples: np.ndarray | None = None
    peak_r_util_samples: np.ndarray | None = None
    peak_mean_load = -1.0

    overload_probs: list[float] = []
    cvar95_s_hours_list: list[float] = []
    cvar95_r_hours_list: list[float] = []
    p50_s_list: list[float] = []
    p80_s_list: list[float] = []
    p90_s_list: list[float] = []
    p95_s_list: list[float] = []
    p50_r_list: list[float] = []
    p80_r_list: list[float] = []
    p90_r_list: list[float] = []
    p95_r_list: list[float] = []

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

        # Build correlated normal shocks using Cholesky of equicorrelation matrix
        rho_c = params.mc_portfolio_correlation
        corr = np.full((k, k), rho_c, dtype=np.float64)
        np.fill_diagonal(corr, 1.0)
        chol = np.linalg.cholesky(corr)
        z = rng.standard_normal((n_trials, k)) @ chol.T

        sigmas = np.array([customership_effort_sigma(c, params) for c in active], dtype=np.float64)
        # Mean-1 lognormal effort multipliers M_i = exp(sigma_i * Z_i - 0.5 * sigma_i^2)
        multipliers = np.exp(z * sigmas - 0.5 * (sigmas ** 2))

        # Per-account base Senior & Regular effective hours
        s_cs_mult = 1.0 + (snap.senior_context / max(1e-6, snap.senior_billable))
        r_base_cs = max(0.0, snap.regular_context - sum(snap.per_account[c.id]["regular_drag_hours"] for c in active))
        r_cs_mult = 1.0 + (r_base_cs / max(1e-6, snap.regular_billable))

        s_eff_vec = np.array(
            [
                snap.per_account[c.id]["senior_hours"] * s_cs_mult
                + snap.per_account[c.id]["mentoring_hours"]
                for c in active
            ],
            dtype=np.float64,
        )
        r_eff_vec = np.array(
            [
                snap.per_account[c.id]["regular_hours"] * r_cs_mult
                + snap.per_account[c.id]["regular_drag_hours"]
                for c in active
            ],
            dtype=np.float64,
        )

        # Simulated total effective hours across trials (shape: [n_trials])
        s_eff_sim = multipliers @ s_eff_vec
        r_eff_sim = multipliers @ r_eff_vec

        # Convert to required FTEs at target utilization
        s_hours_per_fte = w_s.nominal_hours_per_month * w_s.net_available_ratio * w_s.target_utilization
        r_hours_per_fte = w_r.nominal_hours_per_month * w_r.net_available_ratio * w_r.target_utilization
        s_fte_sim = s_eff_sim / max(1.0, s_hours_per_fte)
        r_fte_sim = r_eff_sim / max(1.0, r_hours_per_fte)

        s_util_sim = s_eff_sim / max(1.0, s_avail)
        r_util_sim = r_eff_sim / max(1.0, r_avail)

        # Quantiles
        s_p50, s_p80, s_p90, s_p95, s_alpha = np.quantile(s_fte_sim, [0.50, 0.80, 0.90, 0.95, alpha])
        r_p50, r_p80, r_p90, r_p95, r_alpha = np.quantile(r_fte_sim, [0.50, 0.80, 0.90, 0.95, alpha])

        p50_s_list.append(float(s_p50))
        p80_s_list.append(float(s_p80))
        p90_s_list.append(float(s_p90))
        p95_s_list.append(float(s_p95))
        p50_r_list.append(float(r_p50))
        p80_r_list.append(float(r_p80))
        p90_r_list.append(float(r_p90))
        p95_r_list.append(float(r_p95))

        # Overload probability & CVaR95 deficit hours
        s_deficit = np.maximum(0.0, s_eff_sim - s_avail * w_s.max_utilization)
        r_deficit = np.maximum(0.0, r_eff_sim - r_avail * w_r.max_utilization)
        overload_m = float(np.mean((s_deficit > 0.0) | (r_deficit > 0.0)))
        overload_probs.append(overload_m)

        s_var95 = float(np.quantile(s_deficit, 0.95))
        r_var95 = float(np.quantile(r_deficit, 0.95))
        s_tail = s_deficit[s_deficit >= s_var95]
        r_tail = r_deficit[r_deficit >= r_var95]
        cvar_s = float(np.mean(s_tail)) if len(s_tail) > 0 else 0.0
        cvar_r = float(np.mean(r_tail)) if len(r_tail) > 0 else 0.0
        cvar95_s_hours_list.append(cvar_s)
        cvar95_r_hours_list.append(cvar_r)

        # Expected recourse cost under stochastic demand
        exp_overtime_cost = (
            float(np.mean(s_deficit)) * w_s.cost_rate * params.contractor_rate_multiplier
            + float(np.mean(r_deficit)) * w_r.cost_rate * params.contractor_rate_multiplier
        )
        cost_m = s_nom * w_s.cost_rate + r_nom * w_r.cost_rate + exp_overtime_cost
        margin_m = snap.revenue - cost_m

        # Report alpha-quantile effective load buffer in utilization triple
        s_q_eff_hours = float(np.quantile(s_eff_sim, alpha))
        r_q_eff_hours = float(np.quantile(r_eff_sim, alpha))
        s_buffer = max(0.0, s_q_eff_hours - (snap.senior_billable + snap.senior_mentoring + snap.senior_context))
        r_buffer = max(0.0, r_q_eff_hours - (snap.regular_billable + snap.regular_context))

        s_util = compute_utilization_triple(
            snap.senior_billable,
            snap.senior_mentoring,
            snap.senior_context + s_buffer,
            s_nom,
            s_avail,
        )
        r_util = compute_utilization_triple(
            snap.regular_billable,
            0.0,
            snap.regular_context + r_buffer,
            r_nom,
            r_avail,
        )

        if float(np.mean(s_eff_sim + r_eff_sim)) > peak_mean_load:
            peak_mean_load = float(np.mean(s_eff_sim + r_eff_sim))
            peak_s_fte_samples = s_fte_sim
            peak_r_fte_samples = r_fte_sim
            peak_s_util_samples = s_util_sim * 100.0
            peak_r_util_samples = r_util_sim * 100.0

        monthly_series.append(
            MonthlyCapacityPoint(
                month=m,
                label=MONTH_LABELS[m - 1] if m <= len(MONTH_LABELS) else f"M{m}",
                active_customerships=k,
                senior_demand_hours=round(snap.senior_billable, 1),
                senior_mentoring_hours=round(snap.senior_mentoring, 1),
                senior_context_hours=round(snap.senior_context + s_buffer, 1),
                senior_available_hours=round(s_avail, 1),
                senior_nominal_hours=round(s_nom, 1),
                senior_required_fte=round(float(s_alpha), 2),
                senior_supply_fte=round(s_fte, 2),
                senior_util=s_util,
                regular_demand_hours=round(snap.regular_billable, 1),
                regular_context_hours=round(snap.regular_context + r_buffer, 1),
                regular_available_hours=round(r_avail, 1),
                regular_nominal_hours=round(r_nom, 1),
                regular_required_fte=round(float(r_alpha), 2),
                regular_supply_fte=round(r_fte, 2),
                regular_util=r_util,
                revenue=round(snap.revenue, 2),
                cost=round(cost_m, 2),
                gross_margin=round(margin_m, 2),
                margin_pct=round((margin_m / snap.revenue * 100.0) if snap.revenue > 0 else 0.0, 2),
                unserved_hours=0.0,
                sla_breach_prob=round(overload_m, 4),
            )
        )

        total_rev += snap.revenue
        total_cost += cost_m
        total_s_bill += snap.senior_billable
        total_r_bill += snap.regular_billable

        # Track per-account overrun risk (probability multiplier > 1.25)
        acct_overrun_probs = np.mean(multipliers > 1.25, axis=0)
        for idx, cust in enumerate(active):
            entry = snap.per_account[cust.id]
            acct_months[cust.id] = acct_months.get(cust.id, 0) + 1
            if cust.id not in acct_accum:
                acct_accum[cust.id] = {k_: 0.0 for k_ in entry}
                acct_accum[cust.id]["overrun_prob"] = 0.0
            for k_, v_ in entry.items():
                acct_accum[cust.id][k_] += v_
            acct_accum[cust.id]["overrun_prob"] += float(acct_overrun_probs[idx])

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
                risk_score=round(a["overrun_prob"] / nm, 3),
            )
        )

    avg_overload = sum(overload_probs) / max(1, len(overload_probs))
    return _aggregate_summary(
        model_id="monte_carlo",
        model_name=f"Monte Carlo & Chance-Constrained (P{int(alpha * 100)})",
        category="Risk-Aware Simulation",
        tagline=f"{n_trials:,} Cholesky-correlated effort trials with CVaR95 tail risk",
        monthly_series=monthly_series,
        allocations=allocations,
        total_rev=total_rev,
        total_cost=total_cost,
        total_unserved=0.0,
        total_s_bill=total_s_bill,
        total_r_bill=total_r_bill,
        overload_prob_override=avg_overload,
        sla_risk_override=avg_overload,
        diagnostics={
            "trials": n_trials,
            "confidence_level": alpha,
            "portfolio_correlation": params.mc_portfolio_correlation,
            "senior_fte_percentiles": {
                "p50": round(max(p50_s_list, default=0.0), 2),
                "p80": round(max(p80_s_list, default=0.0), 2),
                "p90": round(max(p90_s_list, default=0.0), 2),
                "p95": round(max(p95_s_list, default=0.0), 2),
            },
            "regular_fte_percentiles": {
                "p50": round(max(p50_r_list, default=0.0), 2),
                "p80": round(max(p80_r_list, default=0.0), 2),
                "p90": round(max(p90_r_list, default=0.0), 2),
                "p95": round(max(p95_r_list, default=0.0), 2),
            },
            "cvar95_senior_deficit_hours": round(max(cvar95_s_hours_list, default=0.0), 1),
            "cvar95_regular_deficit_hours": round(max(cvar95_r_hours_list, default=0.0), 1),
            "senior_fte_histogram": _histogram_bins(peak_s_fte_samples) if peak_s_fte_samples is not None else [],
            "regular_fte_histogram": _histogram_bins(peak_r_fte_samples) if peak_r_fte_samples is not None else [],
            "senior_util_histogram": _histogram_bins(peak_s_util_samples) if peak_s_util_samples is not None else [],
            "regular_util_histogram": _histogram_bins(peak_r_util_samples) if peak_r_util_samples is not None else [],
        },
    )
