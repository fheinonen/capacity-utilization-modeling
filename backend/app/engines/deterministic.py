"""Model 1: Deterministic Baseline & Cognitive Overhead (Brooks + Weinberg)."""

from __future__ import annotations

from app.engines.base import (
    MONTH_LABELS,
    compute_utilization_triple,
    effective_bill_rates,
    evaluate_month_baseline,
    fte_needed_for_effective_hours,
)
from app.models.domain import (
    CalculationMode,
    CustomershipAllocation,
    ModelSummaryMetrics,
    MonthlyCapacityPoint,
    ScenarioConfig,
    UtilizationTriple,
)


def run_deterministic(scenario: ScenarioConfig) -> ModelSummaryMetrics:
    """Compute multi-period deterministic capacity, mentoring drag, and Weinberg switching loss."""
    horizon = scenario.horizon_months
    w_s = scenario.workforce.senior
    w_r = scenario.workforce.regular
    mode = scenario.calculation_mode

    monthly_series: list[MonthlyCapacityPoint] = []
    acct_accum: dict[str, dict[str, float]] = {}
    acct_months: dict[str, int] = {}

    total_rev = 0.0
    total_ff_rev = 0.0
    total_tm_rev = 0.0
    total_cost = 0.0
    total_unserved = 0.0
    total_s_bill = 0.0
    total_r_bill = 0.0

    for m in range(1, horizon + 1):
        snap = evaluate_month_baseline(scenario, m)
        s_nom = w_s.nominal_hours(m)
        r_nom = w_r.nominal_hours(m)
        s_avail = w_s.available_hours(m)
        r_avail = w_r.available_hours(m)

        s_eff_demand = snap.senior_billable + snap.senior_mentoring + snap.senior_context
        r_eff_demand = snap.regular_billable + snap.regular_context

        unserved_m = 0.0
        s_bill = snap.senior_billable
        r_bill = snap.regular_billable
        s_mentor = snap.senior_mentoring
        s_cs = snap.senior_context
        r_cs = snap.regular_context
        ff_rev_m = snap.fixed_fee_revenue
        tm_rev_m = snap.tm_revenue
        rev_m = snap.revenue
        cost_m = snap.cost

        # In supply-constrained mode, cap effective load at pool max_utilization;
        # protect Fixed-Fee SLA hours first and shed deferrable T&M hours before Fixed-Fee.
        if mode == CalculationMode.SUPPLY_CONSTRAINED:
            s_cap = s_avail * w_s.max_utilization
            r_cap = r_avail * w_r.max_utilization
            s_scale = min(1.0, s_cap / s_eff_demand) if s_eff_demand > 0 else 1.0
            r_scale = min(1.0, r_cap / r_eff_demand) if r_eff_demand > 0 else 1.0
            if s_scale < 1.0 or r_scale < 1.0:
                unserved_s = s_bill * (1.0 - s_scale)
                unserved_r = r_bill * (1.0 - r_scale)
                unserved_m = unserved_s + unserved_r
                s_bill *= s_scale
                s_mentor *= s_scale
                s_cs *= s_scale
                r_bill *= r_scale
                r_cs *= r_scale
                delivered_h = s_bill + r_bill
                if snap.fixed_fee_hours > 0 or snap.tm_hours > 0:
                    # Serve Fixed-Fee SLA hours first; remaining capacity serves T&M
                    ff_served_ratio = (
                        min(1.0, delivered_h / snap.fixed_fee_hours)
                        if snap.fixed_fee_hours > 0
                        else 1.0
                    )
                    rem_for_tm = max(0.0, delivered_h - snap.fixed_fee_hours)
                    tm_served_ratio = (
                        min(1.0, rem_for_tm / snap.tm_hours)
                        if snap.tm_hours > 0
                        else 0.0
                    )
                    ff_rev_m = snap.fixed_fee_revenue * ff_served_ratio
                    tm_rev_m = snap.tm_revenue * tm_served_ratio
                    rev_m = ff_rev_m + tm_rev_m
                else:
                    served_ratio = delivered_h / max(1e-6, snap.senior_billable + snap.regular_billable)
                    rev_m = snap.revenue * served_ratio
                    tm_rev_m = rev_m
                    ff_rev_m = 0.0
                # No overtime cost when strictly capped
                cost_m = s_nom * w_s.cost_rate + r_nom * w_r.cost_rate

        s_util = compute_utilization_triple(s_bill, s_mentor, s_cs, s_nom, s_avail)
        r_util = compute_utilization_triple(r_bill, 0.0, r_cs, r_nom, r_avail)

        # Target utilization for FTE sizing
        s_target = w_s.target_utilization if mode != CalculationMode.SUPPLY_CONSTRAINED else w_s.max_utilization
        r_target = w_r.target_utilization if mode != CalculationMode.SUPPLY_CONSTRAINED else w_r.max_utilization
        s_req_fte = fte_needed_for_effective_hours(s_eff_demand, w_s, s_target)
        r_req_fte = fte_needed_for_effective_hours(r_eff_demand, w_r, r_target)

        # Smooth deterministic overload risk indicator based on proximity to 100% effective load
        max_eff = max(s_util.effective_cognitive, r_util.effective_cognitive)
        sla_risk = min(1.0, max(0.0, (max_eff - 0.80) / 0.30))

        margin_m = rev_m - cost_m
        margin_pct_m = (margin_m / rev_m * 100.0) if rev_m > 0 else 0.0

        monthly_series.append(
            MonthlyCapacityPoint(
                month=m,
                label=MONTH_LABELS[m - 1] if m <= len(MONTH_LABELS) else f"M{m}",
                active_customerships=len(snap.active_customerships),
                senior_demand_hours=round(s_bill, 1),
                senior_mentoring_hours=round(s_mentor, 1),
                senior_context_hours=round(s_cs, 1),
                senior_available_hours=round(s_avail, 1),
                senior_nominal_hours=round(s_nom, 1),
                senior_required_fte=round(s_req_fte, 2),
                senior_supply_fte=round(w_s.fte_for_month(m), 2),
                senior_util=s_util,
                regular_demand_hours=round(r_bill, 1),
                regular_context_hours=round(r_cs, 1),
                regular_available_hours=round(r_avail, 1),
                regular_nominal_hours=round(r_nom, 1),
                regular_required_fte=round(r_req_fte, 2),
                regular_supply_fte=round(w_r.fte_for_month(m), 2),
                regular_util=r_util,
                revenue=round(rev_m, 2),
                cost=round(cost_m, 2),
                gross_margin=round(margin_m, 2),
                margin_pct=round(margin_pct_m, 2),
                unserved_hours=round(unserved_m, 1),
                sla_breach_prob=round(sla_risk, 4),
            )
        )

        total_rev += rev_m
        total_ff_rev += ff_rev_m
        total_tm_rev += tm_rev_m
        total_cost += cost_m
        total_unserved += unserved_m
        total_s_bill += s_bill
        total_r_bill += r_bill

        for cid, entry in snap.per_account.items():
            acct_months[cid] = acct_months.get(cid, 0) + 1
            if cid not in acct_accum:
                acct_accum[cid] = {k: 0.0 for k in entry}
            for k, v in entry.items():
                acct_accum[cid][k] += v

    # Build per-customership summary
    allocations: list[CustomershipAllocation] = []
    for c in scenario.customerships:
        if c.id not in acct_accum:
            continue
        n_m = max(1, acct_months[c.id])
        a = acct_accum[c.id]
        rev = a["revenue"] / n_m
        cost = a["cost"] / n_m
        s_rate, r_rate = effective_bill_rates(c, scenario)
        allocations.append(
            CustomershipAllocation(
                customership_id=c.id,
                name=c.name,
                contract_type=c.contract_type.value,
                senior_bill_rate_effective=round(s_rate, 2),
                regular_bill_rate_effective=round(r_rate, 2),
                complexity_tier=c.complexity_tier,
                composite_complexity=round(c.effective_factors().composite, 2),
                avg_monthly_billable_hours=round(a["total_hours"] / n_m, 1),
                fixed_fee_hours=round(a.get("fixed_fee_hours", 0.0) / n_m, 1),
                tm_hours=round(a.get("tm_hours", 0.0) / n_m, 1),
                senior_hours=round(a["senior_hours"] / n_m, 1),
                regular_hours=round(a["regular_hours"] / n_m, 1),
                senior_share=round(a["senior_share"] / n_m, 4),
                mentoring_hours=round(a["mentoring_hours"] / n_m, 1),
                context_switch_hours=round(a["context_hours"] / n_m, 1),
                unserved_hours=0.0,
                monthly_revenue=round(rev, 2),
                fixed_fee_revenue=round(a.get("fixed_fee_revenue", 0.0) / n_m, 2),
                tm_revenue=round(a.get("tm_revenue", 0.0) / n_m, 2),
                monthly_cost=round(cost, 2),
                margin_pct=round(((rev - cost) / rev * 100.0) if rev > 0 else 0.0, 1),
                risk_score=round(c.effective_factors().composite / 5.0, 3),
            )
        )

    return _aggregate_summary(
        model_id="deterministic",
        model_name="Deterministic & Cognitive Overhead",
        category="Analytical Benchmark",
        tagline="Brooks' Law mentoring + Weinberg context-switching baseline",
        monthly_series=monthly_series,
        allocations=allocations,
        total_rev=total_rev,
        total_ff_rev=total_ff_rev,
        total_tm_rev=total_tm_rev,
        total_cost=total_cost,
        total_unserved=total_unserved,
        total_s_bill=total_s_bill,
        total_r_bill=total_r_bill,
        diagnostics={
            "total_mentoring_hours": round(sum(p.senior_mentoring_hours for p in monthly_series), 1),
            "total_senior_context_hours": round(sum(p.senior_context_hours for p in monthly_series), 1),
            "total_regular_context_hours": round(sum(p.regular_context_hours for p in monthly_series), 1),
            "hidden_senior_load_pct": round(
                (
                    sum(p.senior_mentoring_hours + p.senior_context_hours for p in monthly_series)
                    / max(1.0, sum(p.senior_available_hours for p in monthly_series))
                )
                * 100.0,
                2,
            ),
        },
    )


def _aggregate_summary(
    *,
    model_id: str,
    model_name: str,
    category: str,
    tagline: str,
    monthly_series: list[MonthlyCapacityPoint],
    allocations: list[CustomershipAllocation],
    total_rev: float,
    total_cost: float,
    total_unserved: float,
    total_s_bill: float,
    total_r_bill: float,
    diagnostics: dict,
    total_ff_rev: float | None = None,
    total_tm_rev: float | None = None,
    overload_prob_override: float | None = None,
    sla_risk_override: float | None = None,
) -> ModelSummaryMetrics:
    n = max(1, len(monthly_series))
    avg_s_req = sum(p.senior_required_fte for p in monthly_series) / n
    peak_s_req = max((p.senior_required_fte for p in monthly_series), default=0.0)
    avg_r_req = sum(p.regular_required_fte for p in monthly_series) / n
    peak_r_req = max((p.regular_required_fte for p in monthly_series), default=0.0)

    avg_s_sup = sum(p.senior_supply_fte for p in monthly_series) / n
    avg_r_sup = sum(p.regular_supply_fte for p in monthly_series) / n

    s_util = UtilizationTriple(
        gross_billable=round(sum(p.senior_util.gross_billable for p in monthly_series) / n, 4),
        net_available=round(sum(p.senior_util.net_available for p in monthly_series) / n, 4),
        effective_cognitive=round(sum(p.senior_util.effective_cognitive for p in monthly_series) / n, 4),
    )
    r_util = UtilizationTriple(
        gross_billable=round(sum(p.regular_util.gross_billable for p in monthly_series) / n, 4),
        net_available=round(sum(p.regular_util.net_available for p in monthly_series) / n, 4),
        effective_cognitive=round(sum(p.regular_util.effective_cognitive for p in monthly_series) / n, 4),
    )

    peak_s_eff = max((p.senior_util.effective_cognitive for p in monthly_series), default=0.0)
    peak_r_eff = max((p.regular_util.effective_cognitive for p in monthly_series), default=0.0)

    total_margin = total_rev - total_cost
    margin_pct = (total_margin / total_rev * 100.0) if total_rev > 0 else 0.0
    rec_s_share = total_s_bill / max(1e-6, total_s_bill + total_r_bill)

    if total_ff_rev is None or total_tm_rev is None:
        alloc_rev = sum(a.monthly_revenue for a in allocations)
        alloc_ff = sum(a.fixed_fee_revenue for a in allocations)
        if alloc_rev > 0:
            ff_share = min(1.0, max(0.0, alloc_ff / alloc_rev))
            ff_val = total_rev * ff_share
            tm_val = total_rev - ff_val
        else:
            ff_val = 0.0
            tm_val = total_rev
    else:
        ff_val = total_ff_rev
        tm_val = total_tm_rev

    sla_risk = (
        sla_risk_override
        if sla_risk_override is not None
        else sum(p.sla_breach_prob for p in monthly_series) / n
    )
    overload_prob = (
        overload_prob_override
        if overload_prob_override is not None
        else min(1.0, max(0.0, (max(peak_s_eff, peak_r_eff) - 0.85) / 0.25))
    )

    return ModelSummaryMetrics(
        model_id=model_id,
        model_name=model_name,
        category=category,
        tagline=tagline,
        avg_senior_required_fte=round(avg_s_req, 2),
        peak_senior_required_fte=round(peak_s_req, 2),
        avg_regular_required_fte=round(avg_r_req, 2),
        peak_regular_required_fte=round(peak_r_req, 2),
        senior_fte_gap=round(peak_s_req - avg_s_sup, 2),
        regular_fte_gap=round(peak_r_req - avg_r_sup, 2),
        senior_util=s_util,
        regular_util=r_util,
        peak_senior_effective_util=round(peak_s_eff, 4),
        peak_regular_effective_util=round(peak_r_eff, 4),
        total_revenue=round(total_rev, 2),
        total_fixed_fee_revenue=round(ff_val, 2),
        total_tm_revenue=round(tm_val, 2),
        total_cost=round(total_cost, 2),
        total_margin=round(total_margin, 2),
        margin_pct=round(margin_pct, 2),
        unserved_hours=round(total_unserved, 1),
        sla_breach_risk=round(sla_risk, 4),
        overload_probability=round(overload_prob, 4),
        recommended_senior_share=round(rec_s_share, 4),
        monthly_series=monthly_series,
        customership_allocations=allocations,
        diagnostics=diagnostics,
    )
