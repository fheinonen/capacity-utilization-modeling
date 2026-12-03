"""Model 6: Multi-Objective Pareto Frontier Optimization (Margin vs. Risk vs. Senior Load)."""

from __future__ import annotations

import math
import numpy as np

from app.engines.base import (
    MONTH_LABELS,
    compute_senior_share,
    compute_utilization_triple,
    evaluate_month_baseline,
    fte_needed_for_effective_hours,
    norm_factor,
)
from app.engines.deterministic import _aggregate_summary
from app.engines.queueing import erlang_c_probability, kingman_wait_ratio
from app.models.domain import (
    CustomershipAllocation,
    ModelSummaryMetrics,
    MonthlyCapacityPoint,
    ScenarioConfig,
)


def _non_dominated_indices(objectives: np.ndarray) -> list[int]:
    """Return indices of Pareto-optimal points (all objectives MINIMIZED)."""
    n = objectives.shape[0]
    keep = np.ones(n, dtype=bool)
    for i in range(n):
        if not keep[i]:
            continue
        # Point j dominates i if obj[j] <= obj[i] in all dims and < in at least one
        dominates_i = np.all(objectives <= objectives[i] + 1e-9, axis=1) & np.any(
            objectives < objectives[i] - 1e-9, axis=1
        )
        dominates_i[i] = False
        if np.any(dominates_i):
            keep[i] = False
    return [int(i) for i in np.where(keep)[0]]


def run_pareto(scenario: ScenarioConfig) -> ModelSummaryMetrics:
    """Trace the Pareto frontier across Margin, SLA/Congestion Risk, and Senior Load."""
    horizon = scenario.horizon_months
    params = scenario.parameters
    w_s = scenario.workforce.senior
    w_r = scenario.workforce.regular

    # Pre-evaluate baseline snapshots to anchor candidate staffing search space
    base_snaps = [evaluate_month_baseline(scenario, m) for m in range(1, horizon + 1)]
    active_any = [c for c in scenario.customerships if c.active]

    if not active_any:
        # Delegate empty portfolio cleanly
        from app.engines.deterministic import run_deterministic
        empty = run_deterministic(scenario)
        empty.model_id = "pareto"
        empty.model_name = "Multi-Objective Pareto Optimum"
        empty.category = "Multi-Criteria Decision Analysis"
        empty.diagnostics = {"frontier_points": [], "knee_index": 0}
        return empty

    u_bar = sum(norm_factor(c.effective_factors().scope_uncertainty) for c in active_any) / len(active_any)
    d_bar = sum(norm_factor(c.effective_factors().technical_difficulty) for c in active_any) / len(active_any)
    cs2_s = params.base_service_cv_squared * (1.0 + 1.5 * u_bar + 0.7 * d_bar)
    cs2_r = params.base_service_cv_squared * (1.0 + 1.1 * u_bar + 0.4 * d_bar)

    # Candidate decision vectors: (senior_fte_scale, regular_fte_scale, senior_share_shift)
    # Evaluates rich grid around current supply and required demand so frontier spans lean -> ultra-safe
    peak_s_base_eff = max((s.senior_billable + s.senior_mentoring + s.senior_context for s in base_snaps), default=100.0)
    peak_r_base_eff = max((s.regular_billable + s.regular_context for s in base_snaps), default=100.0)

    s_req_mid = fte_needed_for_effective_hours(peak_s_base_eff, w_s, w_s.target_utilization)
    r_req_mid = fte_needed_for_effective_hours(peak_r_base_eff, w_r, w_r.target_utilization)

    s_min_fte = max(1.0, min(w_s.fte_count * 0.72, s_req_mid * 0.75))
    s_max_fte = max(w_s.fte_count * 1.45, s_req_mid * 1.45)
    r_min_fte = max(1.0, min(w_r.fte_count * 0.72, r_req_mid * 0.75))
    r_max_fte = max(w_r.fte_count * 1.45, r_req_mid * 1.45)

    s_grid = np.linspace(s_min_fte, s_max_fte, 9)
    r_grid = np.linspace(r_min_fte, r_max_fte, 9)
    shift_grid = np.linspace(-params.senior_flex_band * 0.75, params.senior_flex_band * 0.75, 5)

    # Precompute demand under each senior_share_shift (only 5 evaluations!)
    shift_vals = [round(float(sh), 4) for sh in shift_grid]
    shift_evals: dict[float, list] = {}
    for sh_f in shift_vals:
        overrides = {
            c.id: max(
                c.min_senior_share_override if c.min_senior_share_override is not None else 0.08,
                min(
                    c.max_senior_share_override if c.max_senior_share_override is not None else 0.92,
                    compute_senior_share(c, params) + sh_f,
                ),
            )
            for c in active_any
        }
        shift_evals[sh_f] = [evaluate_month_baseline(scenario, m, senior_share_overrides=overrides) for m in range(1, horizon + 1)]

    candidates: list[dict] = []
    obj_rows: list[list[float]] = []

    for sh_f in shift_vals:
        snaps = shift_evals[sh_f]
        tot_rev = sum(s.revenue for s in snaps)
        tot_s_bill = sum(s.senior_billable for s in snaps)
        tot_r_bill = sum(s.regular_billable for s in snaps)
        senior_share_avg = tot_s_bill / max(1e-6, tot_s_bill + tot_r_bill)

        for s_fte in s_grid:
            s_fte_f = float(s_fte)
            s_nom_m = s_fte_f * w_s.nominal_hours_per_month
            s_avail_m = s_nom_m * w_s.net_available_ratio

            for r_fte in r_grid:
                r_fte_f = float(r_fte)
                r_nom_m = r_fte_f * w_r.nominal_hours_per_month
                r_avail_m = r_nom_m * w_r.net_available_ratio

                tot_cost = 0.0
                max_s_eff_u = 0.0
                max_r_eff_u = 0.0
                avg_s_eff_u = 0.0
                avg_r_eff_u = 0.0
                sla_risks: list[float] = []

                for sn in snaps:
                    s_eff = sn.senior_billable + sn.senior_mentoring + sn.senior_context
                    r_eff = sn.regular_billable + sn.regular_context
                    rho_s = s_eff / max(1.0, s_avail_m)
                    rho_r = r_eff / max(1.0, r_avail_m)

                    wq_s = kingman_wait_ratio(s_fte_f, min(0.985, rho_s), params.arrival_cv_squared, cs2_s)
                    wq_r = kingman_wait_ratio(r_fte_f, min(0.985, rho_r), params.arrival_cv_squared, cs2_r)
                    rework_s = sn.senior_billable * min(0.30, params.rework_amplification * wq_s)
                    rework_r = sn.regular_billable * min(0.30, params.rework_amplification * wq_r)

                    eff_u_s = (s_eff + rework_s) / max(1.0, s_avail_m)
                    eff_u_r = (r_eff + rework_r) / max(1.0, r_avail_m)
                    max_s_eff_u = max(max_s_eff_u, eff_u_s)
                    max_r_eff_u = max(max_r_eff_u, eff_u_r)
                    avg_s_eff_u += eff_u_s
                    avg_r_eff_u += eff_u_r

                    ov_s = max(0.0, (s_eff + rework_s) - s_avail_m * w_s.max_utilization)
                    ov_r = max(0.0, (r_eff + rework_r) - r_avail_m * w_r.max_utilization)
                    tot_cost += (
                        s_nom_m * w_s.cost_rate
                        + r_nom_m * w_r.cost_rate
                        + (ov_s * w_s.cost_rate + ov_r * w_r.cost_rate) * params.contractor_rate_multiplier
                        + (rework_s * w_s.cost_rate + rework_r * w_r.cost_rate) * 0.45
                    )

                    p_w_s = erlang_c_probability(s_fte_f, min(0.99, rho_s))
                    p_w_r = erlang_c_probability(r_fte_f, min(0.99, rho_r))
                    b_s = p_w_s * math.exp(-params.sla_wait_threshold_ratio / max(0.01, wq_s / max(0.01, p_w_s))) if wq_s > 0.001 else 0.0
                    b_r = p_w_r * math.exp(-params.sla_wait_threshold_ratio / max(0.01, wq_r / max(0.01, p_w_r))) if wq_r > 0.001 else 0.0
                    sla_m = min(1.0, max(b_s, b_r, 1.0 if max(rho_s, rho_r) >= 1.0 else 0.0))
                    sla_risks.append(sla_m)

                avg_s_eff_u /= horizon
                avg_r_eff_u /= horizon
                avg_sla = sum(sla_risks) / horizon
                margin = tot_rev - tot_cost
                margin_pct = (margin / tot_rev * 100.0) if tot_rev > 0 else 0.0

                # Filter obviously infeasible burnout points unless nothing else exists
                candidates.append(
                    {
                        "senior_fte": round(s_fte_f, 2),
                        "regular_fte": round(r_fte_f, 2),
                        "senior_share_shift": round(sh_f, 4),
                        "recommended_senior_share": round(senior_share_avg, 4),
                        "total_margin": round(margin, 2),
                        "margin_pct": round(margin_pct, 2),
                        "sla_risk": round(avg_sla, 4),
                        "senior_effective_util": round(avg_s_eff_u, 4),
                        "regular_effective_util": round(avg_r_eff_u, 4),
                        "peak_senior_effective_util": round(max_s_eff_u, 4),
                        "peak_regular_effective_util": round(max_r_eff_u, 4),
                        "total_cost": round(tot_cost, 2),
                        "total_revenue": round(tot_rev, 2),
                    }
                )
                # Minimize: [-margin_pct, sla_risk, max_s_eff_u]
                obj_rows.append([-margin_pct, avg_sla, max_s_eff_u])

    obj_arr = np.array(obj_rows, dtype=np.float64)
    nd_idx = _non_dominated_indices(obj_arr)

    # Sort frontier by margin_pct descending and thin to pareto_grid_points cleanly
    nd_idx.sort(key=lambda idx: candidates[idx]["margin_pct"], reverse=True)
    max_pts = params.pareto_grid_points
    if len(nd_idx) > max_pts:
        pick = np.linspace(0, len(nd_idx) - 1, max_pts).round().astype(int)
        nd_idx = [nd_idx[i] for i in dict.fromkeys(pick)]

    frontier = [candidates[i] for i in nd_idx]
    f_obj = obj_arr[nd_idx]

    # Identify knee point (closest to Utopia point in normalized 3D objective space)
    mins = np.min(f_obj, axis=0)
    maxs = np.max(f_obj, axis=0)
    span = np.where(maxs - mins > 1e-9, maxs - mins, 1.0)
    norm_obj = (f_obj - mins) / span
    # Slightly prioritize keeping SLA risk & Senior saturation reasonable
    weights = np.array([0.36, 0.36, 0.28])
    dists = np.sqrt(np.sum(((norm_obj) ** 2) * weights, axis=1))
    knee_idx = int(np.argmin(dists))

    for i, pt in enumerate(frontier):
        pt["id"] = f"pareto-{i + 1}"
        pt["is_knee"] = i == knee_idx
        if i == knee_idx:
            pt["profile"] = "Balanced Optimum (Knee)"
        elif pt["margin_pct"] >= frontier[knee_idx]["margin_pct"] + 2.5:
            pt["profile"] = "Margin-Focused"
        elif pt["sla_risk"] <= frontier[knee_idx]["sla_risk"] * 0.6:
            pt["profile"] = "Low-Risk / High-Resilience"
        else:
            pt["profile"] = "Trade-Off Candidate"

    knee = frontier[knee_idx]
    knee_shift = knee["senior_share_shift"]
    knee_snaps = shift_evals.get(knee_shift) or min(
        shift_evals.items(), key=lambda kv: abs(kv[0] - knee_shift)
    )[1]

    # Build monthly series for the knee-point Pareto staffing plan
    monthly_series: list[MonthlyCapacityPoint] = []
    acct_accum: dict[str, dict[str, float]] = {}
    acct_months: dict[str, int] = {}

    s_fte_k = knee["senior_fte"]
    r_fte_k = knee["regular_fte"]
    s_nom_k = s_fte_k * w_s.nominal_hours_per_month
    r_nom_k = r_fte_k * w_r.nominal_hours_per_month
    s_avail_k = s_nom_k * w_s.net_available_ratio
    r_avail_k = r_nom_k * w_r.net_available_ratio

    total_rev = 0.0
    total_cost = 0.0
    total_s_bill = 0.0
    total_r_bill = 0.0

    for sn in knee_snaps:
        m = sn.month
        s_eff = sn.senior_billable + sn.senior_mentoring + sn.senior_context
        r_eff = sn.regular_billable + sn.regular_context
        rho_s = s_eff / max(1.0, s_avail_k)
        rho_r = r_eff / max(1.0, r_avail_k)
        wq_s = kingman_wait_ratio(s_fte_k, min(0.985, rho_s), params.arrival_cv_squared, cs2_s)
        wq_r = kingman_wait_ratio(r_fte_k, min(0.985, rho_r), params.arrival_cv_squared, cs2_r)
        rework_s = sn.senior_billable * min(0.30, params.rework_amplification * wq_s)
        rework_r = sn.regular_billable * min(0.30, params.rework_amplification * wq_r)

        # Report utilization against CURRENT supply while required_fte is the Pareto knee FTE!
        cur_s_nom = w_s.nominal_hours(m)
        cur_r_nom = w_r.nominal_hours(m)
        cur_s_avail = w_s.available_hours(m)
        cur_r_avail = w_r.available_hours(m)

        s_util = compute_utilization_triple(
            sn.senior_billable, sn.senior_mentoring, sn.senior_context + rework_s, s_nom_k, s_avail_k
        )
        r_util = compute_utilization_triple(
            sn.regular_billable, 0.0, sn.regular_context + rework_r, r_nom_k, r_avail_k
        )

        ov_s = max(0.0, (s_eff + rework_s) - s_avail_k * w_s.max_utilization)
        ov_r = max(0.0, (r_eff + rework_r) - r_avail_k * w_r.max_utilization)
        cost_m = (
            s_nom_k * w_s.cost_rate
            + r_nom_k * w_r.cost_rate
            + (ov_s * w_s.cost_rate + ov_r * w_r.cost_rate) * params.contractor_rate_multiplier
            + (rework_s * w_s.cost_rate + rework_r * w_r.cost_rate) * 0.45
        )
        margin_m = sn.revenue - cost_m

        monthly_series.append(
            MonthlyCapacityPoint(
                month=m,
                label=MONTH_LABELS[m - 1] if m <= len(MONTH_LABELS) else f"M{m}",
                active_customerships=len(sn.active_customerships),
                senior_demand_hours=round(sn.senior_billable, 1),
                senior_mentoring_hours=round(sn.senior_mentoring, 1),
                senior_context_hours=round(sn.senior_context + rework_s, 1),
                senior_available_hours=round(cur_s_avail, 1),
                senior_nominal_hours=round(cur_s_nom, 1),
                senior_required_fte=round(s_fte_k, 2),
                senior_supply_fte=round(w_s.fte_for_month(m), 2),
                senior_util=s_util,
                regular_demand_hours=round(sn.regular_billable, 1),
                regular_context_hours=round(sn.regular_context + rework_r, 1),
                regular_available_hours=round(cur_r_avail, 1),
                regular_nominal_hours=round(cur_r_nom, 1),
                regular_required_fte=round(r_fte_k, 2),
                regular_supply_fte=round(w_r.fte_for_month(m), 2),
                regular_util=r_util,
                revenue=round(sn.revenue, 2),
                cost=round(cost_m, 2),
                gross_margin=round(margin_m, 2),
                margin_pct=round((margin_m / sn.revenue * 100.0) if sn.revenue > 0 else 0.0, 2),
                unserved_hours=0.0,
                sla_breach_prob=round(knee["sla_risk"], 4),
            )
        )
        total_rev += sn.revenue
        total_cost += cost_m
        total_s_bill += sn.senior_billable
        total_r_bill += sn.regular_billable

        for cid, entry in sn.per_account.items():
            acct_months[cid] = acct_months.get(cid, 0) + 1
            if cid not in acct_accum:
                acct_accum[cid] = {k_: 0.0 for k_ in entry}
            for k_, v_ in entry.items():
                acct_accum[cid][k_] += v_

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
                risk_score=round(knee["sla_risk"], 3),
            )
        )

    return _aggregate_summary(
        model_id="pareto",
        model_name="Multi-Objective Pareto Optimum",
        category="Multi-Criteria Decision Analysis",
        tagline=f"{len(frontier)} non-dominated staffing trade-offs (Margin vs. SLA Risk vs. Senior Load)",
        monthly_series=monthly_series,
        allocations=allocations,
        total_rev=total_rev,
        total_cost=total_cost,
        total_unserved=0.0,
        total_s_bill=total_s_bill,
        total_r_bill=total_r_bill,
        overload_prob_override=knee["sla_risk"],
        sla_risk_override=knee["sla_risk"],
        diagnostics={
            "frontier_points": frontier,
            "knee_index": knee_idx,
            "knee_point": knee,
            "evaluated_candidates": len(candidates),
        },
    )
