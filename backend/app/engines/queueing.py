"""Model 3: Queueing & Congestion-Aware Capacity Model (Kingman VUT + Erlang-C)."""

from __future__ import annotations

import math

from app.engines.base import (
    MONTH_LABELS,
    compute_utilization_triple,
    evaluate_month_baseline,
    fte_needed_for_effective_hours,
    norm_factor,
)
from app.engines.deterministic import _aggregate_summary
from app.models.domain import (
    CustomershipAllocation,
    ModelSummaryMetrics,
    MonthlyCapacityPoint,
    ScenarioConfig,
)


def erlang_c_probability(servers: float, rho: float) -> float:
    """Numerically stable Erlang-C waiting probability P(wait) for c servers at utilization rho."""
    if rho <= 0.0:
        return 0.0
    if rho >= 0.995:
        return 1.0
    c = max(1, int(round(servers)))
    a = c * rho  # offered load in Erlangs

    # Exact downward recurrence for S = sum_{k=0}^{c-1} [a^k/k!] / [a^c / (c! * (1 - rho))]
    # Starting at k = c - 1: term = (1 - rho) / rho, and term_{k-1} = term_k * (k / a).
    # Short-circuits when sum_scaled > 1e16 (P(wait) < 1e-16) or tail converges,
    # avoiding any float64 OverflowError for large c and keeping runtime O(sqrt(c)).
    term = (1.0 - rho) / rho
    sum_scaled = term
    for k in range(c - 1, 0, -1):
        term *= k / a
        sum_scaled += term
        if sum_scaled > 1e16:
            return 0.0
        if k < a and term < 1e-16 * sum_scaled:
            break
    return 1.0 / (1.0 + sum_scaled)


def kingman_wait_ratio(servers: float, rho: float, ca2: float, cs2: float) -> float:
    """Multi-server Allen-Cunneen / Whitt M/G/c wait-to-service-time ratio W_q / tau."""
    if rho <= 0.01:
        return 0.0
    rho_clamped = min(0.985, rho)
    p_wait = erlang_c_probability(servers, rho_clamped)
    c = max(1.0, servers)
    return (p_wait / (c * (1.0 - rho_clamped))) * ((ca2 + cs2) / 2.0)


def sustainable_utilization_ceiling(
    servers: float,
    ca2: float,
    cs2: float,
    sla_wait_threshold: float,
) -> float:
    """Binary search maximum utilization rho* where W_q / tau <= sla_wait_threshold."""
    lo, hi = 0.35, 0.97
    for _ in range(28):
        mid = 0.5 * (lo + hi)
        if kingman_wait_ratio(servers, mid, ca2, cs2) <= sla_wait_threshold:
            lo = mid
        else:
            hi = mid
    return round(lo, 4)


def run_queueing(scenario: ScenarioConfig) -> ModelSummaryMetrics:
    """Evaluate non-linear congestion, rework amplification, and sustainable FTE sizing."""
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
    total_rework_s = 0.0
    total_rework_r = 0.0

    # Portfolio-weighted complexity variability
    s_ceilings: list[float] = []
    r_ceilings: list[float] = []
    s_wait_ratios: list[float] = []
    r_wait_ratios: list[float] = []
    cs2_values: list[float] = []

    for m in range(1, horizon + 1):
        snap = evaluate_month_baseline(scenario, m)
        s_nom = w_s.nominal_hours(m)
        r_nom = w_r.nominal_hours(m)
        s_avail = w_s.available_hours(m)
        r_avail = w_r.available_hours(m)
        s_fte = w_s.fte_for_month(m)
        r_fte = w_r.fte_for_month(m)

        if snap.active_customerships:
            u_bar = sum(norm_factor(c.effective_factors().scope_uncertainty) for c in snap.active_customerships) / len(snap.active_customerships)
            d_bar = sum(norm_factor(c.effective_factors().technical_difficulty) for c in snap.active_customerships) / len(snap.active_customerships)
            sla_bar = sum(norm_factor(c.effective_factors().sla_criticality) for c in snap.active_customerships) / len(snap.active_customerships)
        else:
            u_bar, d_bar, sla_bar = 0.3, 0.3, 0.3

        # Complexity-amplified service time variance c_s^2
        cs2_s = params.base_service_cv_squared * (1.0 + 1.5 * u_bar + 0.7 * d_bar)
        cs2_r = params.base_service_cv_squared * (1.0 + 1.1 * u_bar + 0.4 * d_bar)
        cs2_values.append(cs2_s)

        # Tighten SLA wait threshold when portfolio SLA criticality is high
        eff_sla_thresh = max(0.10, params.sla_wait_threshold_ratio * (1.25 - 0.55 * sla_bar))

        s_eff_base = snap.senior_billable + snap.senior_mentoring + snap.senior_context
        r_eff_base = snap.regular_billable + snap.regular_context

        rho_s_raw = s_eff_base / max(1.0, s_avail)
        rho_r_raw = r_eff_base / max(1.0, r_avail)

        wq_s = kingman_wait_ratio(s_fte, rho_s_raw, params.arrival_cv_squared, cs2_s)
        wq_r = kingman_wait_ratio(r_fte, rho_r_raw, params.arrival_cv_squared, cs2_r)
        s_wait_ratios.append(wq_s)
        r_wait_ratios.append(wq_r)

        # Congestion-induced rework & queue coordination overhead (capped for numerical stability)
        rework_s = snap.senior_billable * min(0.35, params.rework_amplification * wq_s)
        rework_r = snap.regular_billable * min(0.35, params.rework_amplification * wq_r)
        total_rework_s += rework_s
        total_rework_r += rework_r

        s_ceil = sustainable_utilization_ceiling(s_fte, params.arrival_cv_squared, cs2_s, eff_sla_thresh)
        r_ceil = sustainable_utilization_ceiling(r_fte, params.arrival_cv_squared, cs2_r, eff_sla_thresh)
        s_ceilings.append(s_ceil)
        r_ceilings.append(r_ceil)

        # Required FTE to stay below sustainable congestion ceiling rho*
        s_target_q = min(w_s.target_utilization, s_ceil)
        r_target_q = min(w_r.target_utilization, r_ceil)
        s_req_fte = fte_needed_for_effective_hours(s_eff_base + rework_s, w_s, s_target_q)
        r_req_fte = fte_needed_for_effective_hours(r_eff_base + rework_r, w_r, r_target_q)

        # SLA breach probability via exponential tail approximation on M/G/c wait
        p_wait_s = erlang_c_probability(s_fte, min(0.99, rho_s_raw))
        p_wait_r = erlang_c_probability(r_fte, min(0.99, rho_r_raw))
        breach_s = (
            p_wait_s * math.exp(-eff_sla_thresh / max(0.01, wq_s / max(0.01, p_wait_s)))
            if wq_s > 0.001
            else 0.0
        )
        breach_r = (
            p_wait_r * math.exp(-eff_sla_thresh / max(0.01, wq_r / max(0.01, p_wait_r)))
            if wq_r > 0.001
            else 0.0
        )
        sla_breach_m = min(1.0, max(breach_s, breach_r, 1.0 if max(rho_s_raw, rho_r_raw) >= 1.0 else 0.0))

        s_util = compute_utilization_triple(
            snap.senior_billable,
            snap.senior_mentoring,
            snap.senior_context + rework_s,
            s_nom,
            s_avail,
        )
        r_util = compute_utilization_triple(
            snap.regular_billable,
            0.0,
            snap.regular_context + rework_r,
            r_nom,
            r_avail,
        )

        # Congestion rework cost
        extra_congestion_cost = (
            rework_s * w_s.cost_rate * 0.6 + rework_r * w_r.cost_rate * 0.6
        )
        cost_m = snap.cost + extra_congestion_cost
        margin_m = snap.revenue - cost_m

        monthly_series.append(
            MonthlyCapacityPoint(
                month=m,
                label=MONTH_LABELS[m - 1] if m <= len(MONTH_LABELS) else f"M{m}",
                active_customerships=len(snap.active_customerships),
                senior_demand_hours=round(snap.senior_billable, 1),
                senior_mentoring_hours=round(snap.senior_mentoring, 1),
                senior_context_hours=round(snap.senior_context + rework_s, 1),
                senior_available_hours=round(s_avail, 1),
                senior_nominal_hours=round(s_nom, 1),
                senior_required_fte=round(s_req_fte, 2),
                senior_supply_fte=round(s_fte, 2),
                senior_util=s_util,
                regular_demand_hours=round(snap.regular_billable, 1),
                regular_context_hours=round(snap.regular_context + rework_r, 1),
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
                sla_breach_prob=round(sla_breach_m, 4),
            )
        )

        total_rev += snap.revenue
        total_cost += cost_m
        total_s_bill += snap.senior_billable
        total_r_bill += snap.regular_billable

        for cid, entry in snap.per_account.items():
            acct_months[cid] = acct_months.get(cid, 0) + 1
            if cid not in acct_accum:
                acct_accum[cid] = {k: 0.0 for k in entry}
            for k, v in entry.items():
                acct_accum[cid][k] += v

    # Generate Kingman hockey-stick curve data for interactive frontend chart
    avg_cs2 = sum(cs2_values) / max(1, len(cs2_values))
    s_fte_ref = w_s.fte_count
    r_fte_ref = w_r.fte_count
    congestion_curve = []
    for step in range(40, 97, 2):
        rho = step / 100.0
        congestion_curve.append(
            {
                "utilization_pct": step,
                "senior_wait_multiplier": round(
                    min(8.0, kingman_wait_ratio(s_fte_ref, rho, params.arrival_cv_squared, avg_cs2)), 3
                ),
                "regular_wait_multiplier": round(
                    min(8.0, kingman_wait_ratio(r_fte_ref, rho, params.arrival_cv_squared, avg_cs2 * 0.85)), 3
                ),
                "erlang_c_senior": round(erlang_c_probability(s_fte_ref, rho), 4),
                "erlang_c_regular": round(erlang_c_probability(r_fte_ref, rho), 4),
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
                risk_score=round(min(1.0, norm_factor(c.effective_factors().sla_criticality) * 0.6 + norm_factor(c.effective_factors().scope_uncertainty) * 0.4), 3),
            )
        )

    avg_s_ceil = sum(s_ceilings) / max(1, len(s_ceilings))
    avg_r_ceil = sum(r_ceilings) / max(1, len(r_ceilings))
    avg_wq_s = sum(s_wait_ratios) / max(1, len(s_wait_ratios))
    avg_wq_r = sum(r_wait_ratios) / max(1, len(r_wait_ratios))

    return _aggregate_summary(
        model_id="queueing",
        model_name="Queueing & Congestion (Kingman / Erlang-C)",
        category="Stochastic Service Operations",
        tagline="Non-linear utilization cliff, rework amplification & sustainable rho* ceiling",
        monthly_series=monthly_series,
        allocations=allocations,
        total_rev=total_rev,
        total_cost=total_cost,
        total_unserved=0.0,
        total_s_bill=total_s_bill,
        total_r_bill=total_r_bill,
        diagnostics={
            "sustainable_senior_ceiling": round(avg_s_ceil, 4),
            "sustainable_regular_ceiling": round(avg_r_ceil, 4),
            "avg_senior_wait_multiplier": round(avg_wq_s, 3),
            "avg_regular_wait_multiplier": round(avg_wq_r, 3),
            "total_rework_senior_hours": round(total_rework_s, 1),
            "total_rework_regular_hours": round(total_rework_r, 1),
            "effective_service_cv_squared": round(avg_cs2, 3),
            "congestion_curve": congestion_curve,
        },
    )
