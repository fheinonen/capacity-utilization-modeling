"""Model 2: Exact Mathematical Optimization (LP / MILP via SciPy HiGHS)."""

from __future__ import annotations

import numpy as np
from scipy.optimize import linprog

from app.engines.base import (
    MONTH_LABELS,
    compute_senior_share,
    compute_utilization_triple,
    context_switch_rate,
    effective_bill_rates,
    fte_needed_for_effective_hours,
    mentoring_hours_for_account,
    monthly_account_streams,
    norm_factor,
    regular_complexity_overhead,
    senior_share_bounds,
)
from app.engines.deterministic import _aggregate_summary
from app.models.domain import (
    BudgetType,
    CalculationMode,
    ContractType,
    CustomershipAllocation,
    ModelSummaryMetrics,
    MonthlyCapacityPoint,
    ScenarioConfig,
)


def run_milp(scenario: ScenarioConfig) -> ModelSummaryMetrics:
    """Solve exact Senior/Regular allocation across customerships & months with HiGHS."""
    horizon = scenario.horizon_months
    params = scenario.parameters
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
    total_extra_s = 0.0
    total_extra_r = 0.0
    solver_statuses: list[str] = []

    for m in range(1, horizon + 1):
        active = [c for c in scenario.customerships if c.activity_weight(m) > 0.0]
        s_nom = w_s.nominal_hours(m)
        r_nom = w_r.nominal_hours(m)
        s_avail = w_s.available_hours(m)
        r_avail = w_r.available_hours(m)

        if not active:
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
                    senior_supply_fte=round(w_s.fte_for_month(m), 2),
                    senior_util=compute_utilization_triple(0, 0, 0, s_nom, s_avail),
                    regular_demand_hours=0.0,
                    regular_context_hours=0.0,
                    regular_available_hours=round(r_avail, 1),
                    regular_nominal_hours=round(r_nom, 1),
                    regular_required_fte=0.0,
                    regular_supply_fte=round(w_r.fte_for_month(m), 2),
                    regular_util=compute_utilization_triple(0, 0, 0, r_nom, r_avail),
                    revenue=0.0,
                    cost=round(s_nom * w_s.cost_rate + r_nom * w_r.cost_rate, 2),
                    gross_margin=round(-(s_nom * w_s.cost_rate + r_nom * w_r.cost_rate), 2),
                    margin_pct=0.0,
                )
            )
            continue

        n = len(active)
        # Decision variables per month:
        # [ s_0..s_{n-1}, r_0..r_{n-1}, u_0..u_{n-1}, h_S_extra, h_R_extra ]
        # where s_i, r_i = Senior & Regular billable hours on customership i
        #       u_i      = unserved hours on customership i
        #       h_S_extra, h_R_extra = overflow/contractor effective hours beyond pool capacity
        num_vars = 3 * n + 2
        idx_s_extra = 3 * n
        idx_r_extra = 3 * n + 1

        avg_stake = sum(norm_factor(c.effective_factors().stakeholder_overhead) for c in active) / n
        s_touches = sum(0.65 + 0.35 * norm_factor(c.effective_factors().stakeholder_overhead) for c in active)
        r_touches = 0.85 * n
        s_cs = context_switch_rate(s_touches / max(0.5, w_s.fte_for_month(m)), avg_stake, params)
        r_cs = context_switch_rate(r_touches / max(0.5, w_r.fte_for_month(m)), avg_stake, params)

        # Effective pool capacities depending on mode
        if mode == CalculationMode.TARGET_UTILIZATION:
            cap_s = s_avail * w_s.target_utilization
            cap_r = r_avail * w_r.target_utilization
        else:
            cap_s = s_avail * w_s.max_utilization
            cap_r = r_avail * w_r.max_utilization

        c_obj = np.zeros(num_vars)
        A_ub_rows: list[np.ndarray] = []
        b_ub_vals: list[float] = []
        A_eq_rows: list[np.ndarray] = []
        b_eq_vals: list[float] = []
        bounds: list[tuple[float, float | None]] = [(0.0, None)] * num_vars

        # Mentoring & drag coefficients per customership
        mentor_coeffs = np.zeros(n)
        drag_coeffs = np.zeros(n)
        target_hours = np.zeros(n)
        streams = []

        for i, cust in enumerate(active):
            s_rate, r_rate = effective_bill_rates(cust, scenario)
            base_share = compute_senior_share(cust, params)
            p_min, p_max = senior_share_bounds(cust, params)
            st = monthly_account_streams(cust, scenario, base_share, m)
            streams.append(st)
            tot_h = st.total_hours
            target_hours[i] = tot_h

            m_coeff = mentoring_hours_for_account(cust, 1.0, params)
            d_coeff = regular_complexity_overhead(cust, 1.0, params)
            mentor_coeffs[i] = m_coeff
            drag_coeffs[i] = d_coeff

            # T&M share earns marginal hourly revenue; Fixed-Fee share minimizes delivery cost
            ff_share = st.fixed_fee_hours / max(1e-6, tot_h) if tot_h > 0 else 0.0
            tm_share = 1.0 - ff_share

            s_net_contrib = tm_share * s_rate - (1.0 + s_cs) * w_s.cost_rate * (0.35 + 0.65 * ff_share)
            r_net_contrib = tm_share * r_rate - (
                (1.0 + r_cs + d_coeff) * w_r.cost_rate + m_coeff * w_s.cost_rate
            ) * (0.35 + 0.65 * ff_share)

            priority_boost = 1.0 + 0.12 * (cust.priority - 1.0)
            c_obj[i] = -s_net_contrib * priority_boost
            c_obj[n + i] = -r_net_contrib * priority_boost

            blended_rate = max(1.0, base_share * s_rate + (1.0 - base_share) * r_rate)
            sla_protection_mult = 1.0 + 1.15 * ff_share
            unserved_pen = blended_rate * params.unserved_penalty_multiplier * priority_boost * sla_protection_mult
            c_obj[2 * n + i] = unserved_pen

            # Demand fulfillment constraint:
            if cust.contract_type in (ContractType.RETAINER, ContractType.TM_CAP) and cust.budget_type == BudgetType.MONETARY:
                # s_i * s_rate + r_i * r_rate + u_i * blended_rate = budget * weight
                budget_m = cust.monthly_budget * cust.activity_weight(m)
                row = np.zeros(num_vars)
                row[i] = s_rate
                row[n + i] = r_rate
                row[2 * n + i] = blended_rate
                A_eq_rows.append(row)
                b_eq_vals.append(budget_m)
            else:
                # Fixed-fee, Hybrid, and Hours-based accounts fulfill total target hours
                row = np.zeros(num_vars)
                row[i] = 1.0
                row[n + i] = 1.0
                row[2 * n + i] = 1.0
                A_eq_rows.append(row)
                b_eq_vals.append(tot_h)

            # In demand_driven or target_utilization mode, force full fulfillment (u_i == 0)
            if mode in (CalculationMode.DEMAND_DRIVEN, CalculationMode.TARGET_UTILIZATION):
                bounds[2 * n + i] = (0.0, 0.0)

            # Senior share bounds: p_min*(s_i + r_i) <= s_i <= p_max*(s_i + r_i)
            # => (p_min - 1)*s_i + p_min*r_i <= 0
            row_min = np.zeros(num_vars)
            row_min[i] = p_min - 1.0
            row_min[n + i] = p_min
            A_ub_rows.append(row_min)
            b_ub_vals.append(0.0)

            # => (1 - p_max)*s_i - p_max*r_i <= 0
            row_max = np.zeros(num_vars)
            row_max[i] = 1.0 - p_max
            row_max[n + i] = -p_max
            A_ub_rows.append(row_max)
            b_ub_vals.append(0.0)

        # Overflow / contractor recourse cost
        c_obj[idx_s_extra] = w_s.cost_rate * params.contractor_rate_multiplier * 1.15
        c_obj[idx_r_extra] = w_r.cost_rate * params.contractor_rate_multiplier * 1.15

        # In strict supply-constrained mode, disallow extra contractor overflow so solver sheds lowest-priority demand
        if mode == CalculationMode.SUPPLY_CONSTRAINED:
            bounds[idx_s_extra] = (0.0, 0.0)
            bounds[idx_r_extra] = (0.0, 0.0)

        # Senior effective capacity constraint:
        # sum_i [ (1 + s_cs)*s_i + m_i*r_i ] - h_S_extra <= cap_s
        row_cap_s = np.zeros(num_vars)
        for i in range(n):
            row_cap_s[i] = 1.0 + s_cs
            row_cap_s[n + i] = mentor_coeffs[i]
        row_cap_s[idx_s_extra] = -1.0
        A_ub_rows.append(row_cap_s)
        b_ub_vals.append(cap_s)

        # Regular effective capacity constraint:
        # sum_i [ (1 + r_cs + d_i)*r_i ] - h_R_extra <= cap_r
        row_cap_r = np.zeros(num_vars)
        for i in range(n):
            row_cap_r[n + i] = 1.0 + r_cs + drag_coeffs[i]
        row_cap_r[idx_r_extra] = -1.0
        A_ub_rows.append(row_cap_r)
        b_ub_vals.append(cap_r)

        res = linprog(
            c=c_obj,
            A_ub=np.vstack(A_ub_rows),
            b_ub=np.array(b_ub_vals),
            A_eq=np.vstack(A_eq_rows),
            b_eq=np.array(b_eq_vals),
            bounds=bounds,
            method="highs",
        )
        solver_statuses.append("optimal" if res.success else f"fallback:{res.status}")

        if res.success and res.x is not None:
            x = np.maximum(0.0, res.x)
            s_vec = x[:n]
            r_vec = x[n : 2 * n]
            u_vec = x[2 * n : 3 * n]
            h_s_extra = float(x[idx_s_extra])
            h_r_extra = float(x[idx_r_extra])
        else:
            # Safe fallback to baseline shares
            s_vec = np.array([target_hours[i] * compute_senior_share(active[i], params) for i in range(n)])
            r_vec = target_hours - s_vec
            u_vec = np.zeros(n)
            h_s_extra = 0.0
            h_r_extra = 0.0

        s_bill = float(np.sum(s_vec))
        r_bill = float(np.sum(r_vec))
        s_mentor = float(np.sum(mentor_coeffs * r_vec))
        s_cs_h = s_bill * s_cs
        r_cs_h = r_bill * r_cs + float(np.sum(drag_coeffs * r_vec))
        unserved_m = float(np.sum(u_vec))

        rev_m = 0.0
        ff_rev_m = 0.0
        tm_rev_m = 0.0
        for i, cust in enumerate(active):
            st = streams[i]
            s_rate, r_rate = st.senior_rate, st.regular_rate
            acc_tot = float(s_vec[i] + r_vec[i])
            s_frac = float(s_vec[i]) / acc_tot if acc_tot > 1e-6 else compute_senior_share(cust, params)
            eff_blended = s_frac * s_rate + (1.0 - s_frac) * r_rate

            if cust.contract_type == ContractType.FIXED_FEE:
                served_f = min(1.0, acc_tot / max(1e-6, st.fixed_fee_hours)) if st.fixed_fee_hours > 0 else 1.0
                acc_ff_rev = st.fixed_fee_revenue * served_f
                acc_tm_rev = 0.0
                acc_ff_h = acc_tot
                acc_tm_h = 0.0
            elif cust.contract_type == ContractType.HYBRID:
                ff_served = min(1.0, acc_tot / max(1e-6, st.fixed_fee_hours)) if st.fixed_fee_hours > 0 else 1.0
                acc_ff_h = min(acc_tot, st.fixed_fee_hours)
                acc_tm_h = max(0.0, acc_tot - st.fixed_fee_hours)
                acc_ff_rev = st.fixed_fee_revenue * ff_served
                if cust.tm_budget_type == BudgetType.MONETARY and st.tm_hours > 0:
                    acc_tm_rev = st.tm_revenue * min(1.0, acc_tm_h / st.tm_hours)
                else:
                    acc_tm_rev = acc_tm_h * eff_blended
            else:
                acc_ff_rev = 0.0
                acc_tm_rev = float(s_vec[i]) * s_rate + float(r_vec[i]) * r_rate
                acc_ff_h = 0.0
                acc_tm_h = acc_tot

            acc_rev = acc_ff_rev + acc_tm_rev
            rev_m += acc_rev
            ff_rev_m += acc_ff_rev
            tm_rev_m += acc_tm_rev

            acc_m = float(mentor_coeffs[i] * r_vec[i])
            acc_cs = float(s_vec[i] * s_cs + r_vec[i] * (r_cs + drag_coeffs[i]))
            acc_cost = (float(s_vec[i]) + acc_m + float(s_vec[i]) * s_cs) * w_s.cost_rate + (
                float(r_vec[i]) + float(drag_coeffs[i] * r_vec[i])
            ) * w_r.cost_rate

            acct_months[cust.id] = acct_months.get(cust.id, 0) + 1
            if cust.id not in acct_accum:
                acct_accum[cust.id] = {
                    "total_hours": 0.0,
                    "fixed_fee_hours": 0.0,
                    "tm_hours": 0.0,
                    "senior_hours": 0.0,
                    "regular_hours": 0.0,
                    "senior_share": 0.0,
                    "mentoring_hours": 0.0,
                    "context_hours": 0.0,
                    "unserved_hours": 0.0,
                    "revenue": 0.0,
                    "fixed_fee_revenue": 0.0,
                    "tm_revenue": 0.0,
                    "cost": 0.0,
                }
            acct_accum[cust.id]["total_hours"] += acc_tot
            acct_accum[cust.id]["fixed_fee_hours"] += acc_ff_h
            acct_accum[cust.id]["tm_hours"] += acc_tm_h
            acct_accum[cust.id]["senior_hours"] += float(s_vec[i])
            acct_accum[cust.id]["regular_hours"] += float(r_vec[i])
            acct_accum[cust.id]["senior_share"] += (float(s_vec[i]) / acc_tot) if acc_tot > 1e-6 else 0.0
            acct_accum[cust.id]["mentoring_hours"] += acc_m
            acct_accum[cust.id]["context_hours"] += acc_cs
            acct_accum[cust.id]["unserved_hours"] += float(u_vec[i])
            acct_accum[cust.id]["revenue"] += acc_rev
            acct_accum[cust.id]["fixed_fee_revenue"] += acc_ff_rev
            acct_accum[cust.id]["tm_revenue"] += acc_tm_rev
            acct_accum[cust.id]["cost"] += acc_cost

        cost_m = (
            s_nom * w_s.cost_rate
            + r_nom * w_r.cost_rate
            + h_s_extra * w_s.cost_rate * params.contractor_rate_multiplier
            + h_r_extra * w_r.cost_rate * params.contractor_rate_multiplier
        )

        s_eff_total = s_bill + s_mentor + s_cs_h
        r_eff_total = r_bill + r_cs_h
        s_util = compute_utilization_triple(s_bill, s_mentor, s_cs_h, s_nom, s_avail)
        r_util = compute_utilization_triple(r_bill, 0.0, r_cs_h, r_nom, r_avail)

        s_req_fte = fte_needed_for_effective_hours(s_eff_total, w_s, w_s.target_utilization)
        r_req_fte = fte_needed_for_effective_hours(r_eff_total, w_r, w_r.target_utilization)

        unserved_ratio = unserved_m / max(1.0, float(np.sum(target_hours)))
        max_eff = max(s_util.effective_cognitive, r_util.effective_cognitive)
        sla_risk = min(1.0, max(unserved_ratio * 1.5, max(0.0, (max_eff - 0.82) / 0.28)))

        margin_m = rev_m - cost_m
        monthly_series.append(
            MonthlyCapacityPoint(
                month=m,
                label=MONTH_LABELS[m - 1] if m <= len(MONTH_LABELS) else f"M{m}",
                active_customerships=n,
                senior_demand_hours=round(s_bill, 1),
                senior_mentoring_hours=round(s_mentor, 1),
                senior_context_hours=round(s_cs_h, 1),
                senior_available_hours=round(s_avail, 1),
                senior_nominal_hours=round(s_nom, 1),
                senior_required_fte=round(s_req_fte, 2),
                senior_supply_fte=round(w_s.fte_for_month(m), 2),
                senior_util=s_util,
                regular_demand_hours=round(r_bill, 1),
                regular_context_hours=round(r_cs_h, 1),
                regular_available_hours=round(r_avail, 1),
                regular_nominal_hours=round(r_nom, 1),
                regular_required_fte=round(r_req_fte, 2),
                regular_supply_fte=round(w_r.fte_for_month(m), 2),
                regular_util=r_util,
                revenue=round(rev_m, 2),
                cost=round(cost_m, 2),
                gross_margin=round(margin_m, 2),
                margin_pct=round((margin_m / rev_m * 100.0) if rev_m > 0 else 0.0, 2),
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
        total_extra_s += h_s_extra
        total_extra_r += h_r_extra

    allocations: list[CustomershipAllocation] = []
    for cust in scenario.customerships:
        if cust.id not in acct_accum:
            continue
        nm = max(1, acct_months[cust.id])
        a = acct_accum[cust.id]
        rev = a["revenue"] / nm
        cost = a["cost"] / nm
        s_rate, r_rate = effective_bill_rates(cust, scenario)
        allocations.append(
            CustomershipAllocation(
                customership_id=cust.id,
                name=cust.name,
                contract_type=cust.contract_type.value,
                senior_bill_rate_effective=round(s_rate, 2),
                regular_bill_rate_effective=round(r_rate, 2),
                complexity_tier=cust.complexity_tier,
                composite_complexity=round(cust.effective_factors().composite, 2),
                avg_monthly_billable_hours=round(a["total_hours"] / nm, 1),
                fixed_fee_hours=round(a["fixed_fee_hours"] / nm, 1),
                tm_hours=round(a["tm_hours"] / nm, 1),
                senior_hours=round(a["senior_hours"] / nm, 1),
                regular_hours=round(a["regular_hours"] / nm, 1),
                senior_share=round(a["senior_share"] / nm, 4),
                mentoring_hours=round(a["mentoring_hours"] / nm, 1),
                context_switch_hours=round(a["context_hours"] / nm, 1),
                unserved_hours=round(a["unserved_hours"] / nm, 1),
                monthly_revenue=round(rev, 2),
                fixed_fee_revenue=round(a["fixed_fee_revenue"] / nm, 2),
                tm_revenue=round(a["tm_revenue"] / nm, 2),
                monthly_cost=round(cost, 2),
                margin_pct=round(((rev - cost) / rev * 100.0) if rev > 0 else 0.0, 1),
                risk_score=round(
                    min(1.0, (a["unserved_hours"] / max(1.0, a["total_hours"] + a["unserved_hours"])) + 0.12 * cust.complexity_tier),
                    3,
                ),
            )
        )

    return _aggregate_summary(
        model_id="milp",
        model_name="LP / MILP Exact Optimizer (HiGHS)",
        category="Exact Operations Research",
        tagline="Optimal Senior/Regular mix maximizing margin under complexity & mentoring constraints",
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
            "solver": "SciPy HiGHS Simplex/Interior-Point",
            "monthly_statuses": solver_statuses,
            "contractor_overflow_senior_hours": round(total_extra_s, 1),
            "contractor_overflow_regular_hours": round(total_extra_r, 1),
            "senior_flex_band": params.senior_flex_band,
        },
    )
