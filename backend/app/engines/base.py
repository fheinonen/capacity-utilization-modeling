"""Shared mathematical primitives, presets, complexity curves, and utilization accounting."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from app.models.domain import (
    AlgorithmPreset,
    BudgetType,
    ContractType,
    Customership,
    ModelParameters,
    RolePoolConfig,
    ScenarioConfig,
    UtilizationTriple,
)

MONTH_LABELS = [
    "M1", "M2", "M3", "M4", "M5", "M6",
    "M7", "M8", "M9", "M10", "M11", "M12",
]


def preset_parameters(preset: AlgorithmPreset) -> ModelParameters:
    """Return research-calibrated parameter presets."""
    if preset == AlgorithmPreset.CONSERVATIVE:
        return ModelParameters(
            preset=AlgorithmPreset.CONSERVATIVE,
            base_senior_share_tier1=0.18,
            max_senior_share_tier5=0.75,
            senior_complexity_exponent=1.20,
            regular_complexity_drag=0.34,
            mentoring_overhead_factor=0.28,
            context_switch_penalty=0.095,
            arrival_cv_squared=1.05,
            base_service_cv_squared=0.65,
            sla_wait_threshold_ratio=0.25,
            rework_amplification=0.18,
            mc_trials=2500,
            mc_portfolio_correlation=0.40,
            mc_base_volatility=0.10,
            mc_complexity_volatility=0.30,
            chance_constraint_confidence=0.95,
            dro_wasserstein_radius=0.18,
            dro_covariance_inflation=1.35,
            dro_shortfall_penalty_mult=2.8,
            contractor_rate_multiplier=1.55,
            unserved_penalty_multiplier=2.2,
            senior_flex_band=0.08,
            pareto_grid_points=28,
        )
    if preset == AlgorithmPreset.AGGRESSIVE:
        return ModelParameters(
            preset=AlgorithmPreset.AGGRESSIVE,
            base_senior_share_tier1=0.08,
            max_senior_share_tier5=0.58,
            senior_complexity_exponent=1.55,
            regular_complexity_drag=0.18,
            mentoring_overhead_factor=0.15,
            context_switch_penalty=0.050,
            arrival_cv_squared=0.65,
            base_service_cv_squared=0.38,
            sla_wait_threshold_ratio=0.50,
            rework_amplification=0.09,
            mc_trials=2000,
            mc_portfolio_correlation=0.20,
            mc_base_volatility=0.06,
            mc_complexity_volatility=0.18,
            chance_constraint_confidence=0.80,
            dro_wasserstein_radius=0.07,
            dro_covariance_inflation=1.10,
            dro_shortfall_penalty_mult=1.7,
            contractor_rate_multiplier=1.30,
            unserved_penalty_multiplier=1.5,
            senior_flex_band=0.18,
            pareto_grid_points=28,
        )
    return ModelParameters(preset=AlgorithmPreset.BALANCED)


def norm_factor(val: float) -> float:
    """Normalize a 1..5 complexity score into [0, 1]."""
    return max(0.0, min(1.0, (val - 1.0) / 4.0))


def compute_senior_share(c: Customership, params: ModelParameters) -> float:
    """Map customership complexity sub-factors to target Senior share."""
    f = c.effective_factors()
    d = norm_factor(f.technical_difficulty)
    s = norm_factor(f.sla_criticality)
    u = norm_factor(f.scope_uncertainty)

    driver = 0.65 * d + 0.20 * s + 0.15 * u
    raw = params.base_senior_share_tier1 + (
        params.max_senior_share_tier5 - params.base_senior_share_tier1
    ) * (driver ** params.senior_complexity_exponent)

    low = c.min_senior_share_override if c.min_senior_share_override is not None else 0.05
    high = c.max_senior_share_override if c.max_senior_share_override is not None else 0.95
    return max(low, min(high, raw))


def senior_share_bounds(c: Customership, params: ModelParameters) -> tuple[float, float]:
    """Compute allowable [min, max] Senior share band around complexity target."""
    target = compute_senior_share(c, params)
    low = (
        c.min_senior_share_override
        if c.min_senior_share_override is not None
        else max(0.05, target - params.senior_flex_band)
    )
    high = (
        c.max_senior_share_override
        if c.max_senior_share_override is not None
        else min(0.95, target + params.senior_flex_band)
    )
    return (low, max(low, high))


def effective_bill_rates(c: Customership, scenario: ScenarioConfig) -> tuple[float, float]:
    """Return (senior_bill_rate, regular_bill_rate) for customership (per-customer override or global default)."""
    s_rate = c.senior_bill_rate if c.senior_bill_rate is not None else scenario.workforce.senior.bill_rate
    r_rate = c.regular_bill_rate if c.regular_bill_rate is not None else scenario.workforce.regular.bill_rate
    return (s_rate, r_rate)


@dataclass
class AccountMonthStream:
    total_hours: float
    senior_hours: float
    regular_hours: float
    fixed_fee_hours: float
    tm_hours: float
    fixed_fee_revenue: float
    tm_revenue: float
    total_revenue: float
    senior_rate: float
    regular_rate: float


def monthly_account_streams(
    c: Customership,
    scenario: ScenarioConfig,
    senior_share: float,
    month: int,
) -> AccountMonthStream:
    """Compute Fixed-Fee and T&M hours & revenue streams for a customership in a given month."""
    s_rate, r_rate = effective_bill_rates(c, scenario)
    weight = c.activity_weight(month)
    if weight <= 0.0:
        return AccountMonthStream(0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, s_rate, r_rate)

    blended = max(1.0, senior_share * s_rate + (1.0 - senior_share) * r_rate)

    if c.contract_type == ContractType.HYBRID:
        # Fixed-fee Run/SLA base + T&M Continuous Dev stream
        if c.fixed_fee_revenue is None and c.fixed_fee_hours is None and c.tm_budget is None:
            # Sensible 55/45 split fallback if user switched to hybrid without setting split fields yet
            base_rev = c.monthly_budget * weight if c.budget_type == BudgetType.MONETARY else c.monthly_budget * blended * weight
            ff_rev = base_rev * 0.55
            ff_hours = ff_rev / blended
            tm_rev = base_rev * 0.45
            tm_hours = tm_rev / blended
        else:
            ff_rev = (c.fixed_fee_revenue or 0.0) * weight
            if c.fixed_fee_hours is not None and c.fixed_fee_hours > 0:
                ff_hours = c.fixed_fee_hours * weight
            else:
                ff_hours = ff_rev / blended if ff_rev > 0 else 0.0

            tm_val = (c.tm_budget or 0.0) * weight
            if c.tm_budget_type == BudgetType.HOURS:
                tm_hours = tm_val
                tm_rev = tm_hours * blended
            else:
                tm_rev = tm_val
                tm_hours = tm_rev / blended if tm_rev > 0 else 0.0

    elif c.contract_type == ContractType.FIXED_FEE:
        # Pure Fixed-Fee: revenue stays flat regardless of effort overruns or rate mix
        if c.fixed_fee_revenue is not None:
            ff_rev = c.fixed_fee_revenue * weight
        elif c.budget_type == BudgetType.MONETARY:
            ff_rev = c.monthly_budget * weight
        else:
            ff_rev = c.monthly_budget * blended * weight

        if c.fixed_fee_hours is not None and c.fixed_fee_hours > 0:
            ff_hours = c.fixed_fee_hours * weight
        elif c.budget_type == BudgetType.HOURS:
            ff_hours = c.monthly_budget * weight
        else:
            ff_hours = ff_rev / blended if ff_rev > 0 else 0.0

        tm_hours = 0.0
        tm_rev = 0.0

    else:
        # Retainer / T&M Cap: hourly billing against budget or hours cap
        ff_hours = 0.0
        ff_rev = 0.0
        if c.budget_type == BudgetType.HOURS:
            tm_hours = c.monthly_budget * weight
            tm_rev = tm_hours * blended
        else:
            tm_rev = c.monthly_budget * weight
            tm_hours = tm_rev / blended

    total_h = ff_hours + tm_hours
    return AccountMonthStream(
        total_hours=total_h,
        senior_hours=total_h * senior_share,
        regular_hours=total_h * (1.0 - senior_share),
        fixed_fee_hours=ff_hours,
        tm_hours=tm_hours,
        fixed_fee_revenue=ff_rev,
        tm_revenue=tm_rev,
        total_revenue=ff_rev + tm_rev,
        senior_rate=s_rate,
        regular_rate=r_rate,
    )


def monthly_billable_hours(
    c: Customership,
    scenario: ScenarioConfig,
    senior_share: float,
    month: int,
) -> tuple[float, float, float]:
    """Return (total_billable_hours, senior_hours, regular_hours) for a customership in a month."""
    st = monthly_account_streams(c, scenario, senior_share, month)
    return (st.total_hours, st.senior_hours, st.regular_hours)


def mentoring_hours_for_account(
    c: Customership,
    regular_hours: float,
    params: ModelParameters,
) -> float:
    """Brooks' Law mentoring/review load placed on Seniors per Regular hour."""
    if regular_hours <= 0.0:
        return 0.0
    f = c.effective_factors()
    d = norm_factor(f.technical_difficulty)
    u = norm_factor(f.scope_uncertainty)
    intensity = 0.20 + 0.60 * d + 0.20 * u
    return regular_hours * params.mentoring_overhead_factor * intensity


def regular_complexity_overhead(
    c: Customership,
    regular_hours: float,
    params: ModelParameters,
) -> float:
    """Extra non-billable learning/rework drag experienced by Regulars on high-complexity work."""
    if regular_hours <= 0.0:
        return 0.0
    f = c.effective_factors()
    d = norm_factor(f.technical_difficulty)
    return regular_hours * params.regular_complexity_drag * (d ** 1.3) * 0.35


def context_switch_rate(
    concurrent_accounts_per_fte: float,
    avg_stakeholder_norm: float,
    params: ModelParameters,
) -> float:
    """Weinberg non-linear context-switching overhead fraction."""
    extra = max(0.0, concurrent_accounts_per_fte - 1.0)
    if extra <= 0.0:
        return 0.0
    rate = params.context_switch_penalty * (extra ** 1.15) * (0.70 + 0.60 * avg_stakeholder_norm)
    return min(0.45, rate)


def compute_utilization_triple(
    billable_hours: float,
    mentoring_hours: float,
    context_hours: float,
    nominal_hours: float,
    available_hours: float,
) -> UtilizationTriple:
    """Compute Gross Billable, Net Available, and Effective Cognitive Load utilization."""
    nom = max(1e-6, nominal_hours)
    avail = max(1e-6, available_hours)
    return UtilizationTriple(
        gross_billable=round(billable_hours / nom, 4),
        net_available=round(billable_hours / avail, 4),
        effective_cognitive=round((billable_hours + mentoring_hours + context_hours) / avail, 4),
    )


def fte_needed_for_effective_hours(
    effective_hours: float,
    pool: RolePoolConfig,
    target_util: float | None = None,
) -> float:
    """Convert required effective hours into FTE count given target utilization."""
    u = target_util if target_util is not None else pool.target_utilization
    hours_per_fte = pool.nominal_hours_per_month * pool.net_available_ratio * max(0.2, u)
    return effective_hours / max(1.0, hours_per_fte)


def customership_effort_sigma(c: Customership, params: ModelParameters) -> float:
    """Effort coefficient of variation (std/mean) driven by scope uncertainty and complexity."""
    f = c.effective_factors()
    u = norm_factor(f.scope_uncertainty)
    d = norm_factor(f.technical_difficulty)
    return params.mc_base_volatility + params.mc_complexity_volatility * (0.70 * u + 0.30 * d)


@dataclass
class MonthDemandSnapshot:
    month: int
    active_customerships: list[Customership]
    senior_billable: float
    regular_billable: float
    senior_mentoring: float
    senior_context: float
    regular_context: float
    revenue: float
    cost: float
    per_account: dict[str, dict[str, float]]
    fixed_fee_revenue: float = 0.0
    tm_revenue: float = 0.0
    fixed_fee_hours: float = 0.0
    tm_hours: float = 0.0


def evaluate_month_baseline(
    scenario: ScenarioConfig,
    month: int,
    senior_share_overrides: dict[str, float] | None = None,
    demand_scale_overrides: dict[str, float] | None = None,
) -> MonthDemandSnapshot:
    """Evaluate baseline demand, mentoring, context-switching, and financials for one month."""
    params = scenario.parameters
    active: list[Customership] = []
    per_account: dict[str, dict[str, float]] = {}

    s_bill_total = 0.0
    r_bill_total = 0.0
    s_mentor_total = 0.0
    r_drag_total = 0.0
    revenue_total = 0.0
    ff_rev_total = 0.0
    tm_rev_total = 0.0
    ff_h_total = 0.0
    tm_h_total = 0.0
    stakeholder_weights: list[float] = []
    senior_touches = 0.0
    regular_touches = 0.0

    for c in scenario.customerships:
        if c.activity_weight(month) <= 0.0:
            continue
        active.append(c)
        share = (
            senior_share_overrides[c.id]
            if senior_share_overrides and c.id in senior_share_overrides
            else compute_senior_share(c, params)
        )
        scale = (
            demand_scale_overrides[c.id]
            if demand_scale_overrides and c.id in demand_scale_overrides
            else 1.0
        )
        st = monthly_account_streams(c, scenario, share, month)
        ff_h = st.fixed_fee_hours * scale
        tm_h = st.tm_hours * scale
        total_h = ff_h + tm_h
        s_h = total_h * share
        r_h = total_h * (1.0 - share)

        # Fixed-Fee revenue stays flat when effort scales; T&M revenue scales with T&M hours
        ff_rev = st.fixed_fee_revenue
        tm_rev = st.tm_revenue * scale
        rev = ff_rev + tm_rev

        m_h = mentoring_hours_for_account(c, r_h, params)
        drag_h = regular_complexity_overhead(c, r_h, params)

        f = c.effective_factors()
        stakeholder_weights.append(norm_factor(f.stakeholder_overhead))

        # Seniors engage on nearly every active account; Regulars focus on larger accounts
        senior_touches += 0.65 + 0.35 * norm_factor(f.stakeholder_overhead)
        if r_h > 8.0:
            regular_touches += 0.85

        s_bill_total += s_h
        r_bill_total += r_h
        s_mentor_total += m_h
        r_drag_total += drag_h
        revenue_total += rev
        ff_rev_total += ff_rev
        tm_rev_total += tm_rev
        ff_h_total += ff_h
        tm_h_total += tm_h

        per_account[c.id] = {
            "total_hours": total_h,
            "fixed_fee_hours": ff_h,
            "tm_hours": tm_h,
            "senior_hours": s_h,
            "regular_hours": r_h,
            "senior_share": share,
            "mentoring_hours": m_h,
            "regular_drag_hours": drag_h,
            "revenue": rev,
            "fixed_fee_revenue": ff_rev,
            "tm_revenue": tm_rev,
        }

    avg_stakeholder = sum(stakeholder_weights) / len(stakeholder_weights) if stakeholder_weights else 0.3
    s_fte = scenario.workforce.senior.fte_for_month(month)
    r_fte = scenario.workforce.regular.fte_for_month(month)

    s_concurrent = senior_touches / max(0.5, s_fte)
    r_concurrent = regular_touches / max(0.5, r_fte)

    s_cs_rate = context_switch_rate(s_concurrent, avg_stakeholder, params)
    r_cs_rate = context_switch_rate(r_concurrent, avg_stakeholder, params)

    s_cs_total = s_bill_total * s_cs_rate
    r_cs_total = r_bill_total * r_cs_rate + r_drag_total

    # Distribute context-switch hours proportionally back to accounts for reporting
    for cid, entry in per_account.items():
        s_frac = entry["senior_hours"] / s_bill_total if s_bill_total > 0 else 0.0
        r_frac = entry["regular_hours"] / r_bill_total if r_bill_total > 0 else 0.0
        entry["context_hours"] = s_cs_total * s_frac + (r_bill_total * r_cs_rate) * r_frac + entry["regular_drag_hours"]
        entry["cost"] = (
            (entry["senior_hours"] + entry["mentoring_hours"] + s_cs_total * s_frac)
            * scenario.workforce.senior.cost_rate
            + (entry["regular_hours"] + entry["regular_drag_hours"])
            * scenario.workforce.regular.cost_rate
        )

    # Pool payroll cost (loaded cost on nominal hours for fixed staff + overtime if overloaded)
    s_nom = scenario.workforce.senior.nominal_hours(month)
    r_nom = scenario.workforce.regular.nominal_hours(month)
    s_avail = scenario.workforce.senior.available_hours(month)
    r_avail = scenario.workforce.regular.available_hours(month)

    s_overtime = max(0.0, (s_bill_total + s_mentor_total + s_cs_total) - s_avail)
    r_overtime = max(0.0, (r_bill_total + r_cs_total) - r_avail)
    cost_total = (
        s_nom * scenario.workforce.senior.cost_rate
        + r_nom * scenario.workforce.regular.cost_rate
        + s_overtime * scenario.workforce.senior.cost_rate * params.contractor_rate_multiplier
        + r_overtime * scenario.workforce.regular.cost_rate * params.contractor_rate_multiplier
    )

    return MonthDemandSnapshot(
        month=month,
        active_customerships=active,
        senior_billable=s_bill_total,
        regular_billable=r_bill_total,
        senior_mentoring=s_mentor_total,
        senior_context=s_cs_total,
        regular_context=r_cs_total,
        revenue=revenue_total,
        cost=cost_total,
        per_account=per_account,
        fixed_fee_revenue=ff_rev_total,
        tm_revenue=tm_rev_total,
        fixed_fee_hours=ff_h_total,
        tm_hours=tm_h_total,
    )


def get_methodology_docs() -> list[dict[str, Any]]:
    """Return structured methodology, equations, and academic citations for UI disclosure."""
    return [
        {
            "model_id": "deterministic",
            "name": "1. Deterministic Baseline & Cognitive Overhead",
            "category": "Analytical Benchmark",
            "summary": "Maps complexity sub-factors into Senior/Regular hour splits, adds Brooks' Law mentoring load on Seniors, and models Weinberg multi-account context-switching friction.",
            "equations": [
                "p_S(i) = p_min + (p_max - p_min) * (0.65*d_i + 0.20*s_i + 0.15*u_i)^gamma",
                "H_mentor(i) = H_R(i) * m * (0.20 + 0.60*d_i + 0.20*u_i)",
                "r_cs(k) = min(0.45, c_pen * max(0, k - 1)^1.15 * (0.70 + 0.60*h_bar))",
                "U_eff = (H_billable + H_mentoring + H_context_switch) / H_available",
            ],
            "citations": [
                "Brooks, F. P. (1975). The Mythical Man-Month: Essays on Software Engineering.",
                "Weinberg, G. M. (1992). Quality Software Management: Systems Thinking (Multi-project context-switching loss).",
            ],
            "key_parameters": [
                "base_senior_share_tier1",
                "max_senior_share_tier5",
                "senior_complexity_exponent",
                "mentoring_overhead_factor",
                "context_switch_penalty",
            ],
        },
        {
            "model_id": "milp",
            "name": "2. Mathematical Optimization (LP / MILP — HiGHS)",
            "category": "Exact Operations Research",
            "summary": "Jointly optimizes Senior and Regular hour allocations across all customerships and months using the HiGHS exact LP/MILP solver, respecting complexity-driven Seniority floors, mentoring balance, and recourse/unserved penalties.",
            "equations": [
                "min sum_t [ c_S*h_S_extra(t) + c_R*h_R_extra(t) + c_unserved*u(i,t) ] - margin",
                "s.t. p_min(i) <= s(i,t) / (s(i,t) + r(i,t)) <= p_max(i)",
                "sum_i [ s(i,t) + m_i*r(i,t) + cs_S*s(i,t) ] <= C_S(t) + h_S_extra(t)",
                "sum_i [ r(i,t) + cs_R*r(i,t) ] <= C_R(t) + h_R_extra(t)",
            ],
            "citations": [
                "Huangfu, Q., & Hall, J. A. J. (2018). Parallelizing the dual revised simplex method (HiGHS). Mathematical Programming Computation.",
                "Ernst, A. T. et al. (2004). Staff scheduling and rostering: A review of applications, methods and models. European Journal of Operational Research.",
            ],
            "key_parameters": [
                "senior_flex_band",
                "contractor_rate_multiplier",
                "unserved_penalty_multiplier",
            ],
        },
        {
            "model_id": "queueing",
            "name": "3. Queueing & Congestion-Aware (Kingman VUT / Erlang-C)",
            "category": "Stochastic Service Operations",
            "summary": "Captures the non-linear hockey-stick explosion in lead time, rework, and SLA breaches as effective utilization approaches 100%, deriving sustainable effective utilization ceilings per role.",
            "equations": [
                "W_q / tau ≈ [P_C(c, c*rho) / (c*(1 - rho))] * ((c_a^2 + c_s^2) / 2)",
                "c_s^2 = c_s0^2 * (1 + 1.4*u_bar + 0.6*d_bar)",
                "H_rework = alpha_rw * (W_q / tau) * H_billable",
                "rho* = max rho s.t. (W_q / tau)(rho) <= SLA_threshold",
            ],
            "citations": [
                "Kingman, J. F. C. (1961). The single server queue in heavy traffic. Mathematical Proceedings of the Cambridge Philosophical Society.",
                "Whitt, W. (1993). Approximations for the GI/G/m queue. Production and Operations Management.",
                "Hopp, W. J., & Spearman, M. L. (2011). Factory Physics (Utilization-Cycle Time Trade-off).",
            ],
            "key_parameters": [
                "arrival_cv_squared",
                "base_service_cv_squared",
                "sla_wait_threshold_ratio",
                "rework_amplification",
            ],
        },
        {
            "model_id": "monte_carlo",
            "name": "4. Stochastic Monte Carlo & Chance-Constrained",
            "category": "Risk-Aware Simulation",
            "summary": "Samples correlated lognormal effort shocks (Cholesky decomposition across portfolio accounts) to quantify P50/P80/P90/P95 FTE requirements, overload probability, and Conditional Value-at-Risk (CVaR95).",
            "equations": [
                "Z ~ N(0, Sigma),  Sigma_ij = rho_corr (i != j), 1 (i == j)",
                "M_i = exp(sigma_i * Z_i - 0.5 * sigma_i^2)  (E[M_i] = 1)",
                "FTE_alpha = Quantile_alpha( { Load^(k) / H_avail_per_FTE } )",
                "CVaR_95 = E[ max(0, Load - C) | Load >= VaR_95 ]",
            ],
            "citations": [
                "Rockafellar, R. T., & Uryasev, S. (2000). Optimization of Conditional Value-at-Risk. Journal of Risk.",
                "Charnes, A., & Cooper, W. W. (1959). Chance-Constrained Programming. Management Science.",
            ],
            "key_parameters": [
                "mc_trials",
                "mc_portfolio_correlation",
                "mc_base_volatility",
                "mc_complexity_volatility",
                "chance_constraint_confidence",
            ],
        },
        {
            "model_id": "dro",
            "name": "5. Distributionally Robust Optimization (DRO)",
            "category": "Modern Robust OR (2018–2026)",
            "summary": "Protects staffing plans against misestimated complexity distributions by optimizing against the worst-case distribution inside a Type-1 Wasserstein ball of radius epsilon and moment ambiguity set.",
            "equations": [
                "min_x  sup_{Q in B_eps(P_hat)} E_Q[ c_staff*x + c_short*max(0, D - x) ]",
                "Wasserstein Dual:  E_{P_hat}[loss] + eps * L_lip(c_short)  (Esfahani & Kuhn)",
                "Scarf / Delage-Ye Moment Bound:  x* = mu + (sigma_inf / 2) * (sqrt(r) - 1/sqrt(r))",
            ],
            "citations": [
                "Mohajerin Esfahani, P., & Kuhn, D. (2018). Data-driven distributionally robust optimization using the Wasserstein metric. Mathematical Programming.",
                "Delage, E., & Ye, Y. (2010). Distributionally robust optimization under moment uncertainty. Operations Research.",
                "Scarf, H. (1958). A min-max solution of an inventory problem. Studies in the Mathematical Theory of Inventory and Production.",
            ],
            "key_parameters": [
                "dro_wasserstein_radius",
                "dro_covariance_inflation",
                "dro_shortfall_penalty_mult",
            ],
        },
        {
            "model_id": "pareto",
            "name": "6. Multi-Objective Pareto Frontier Optimization",
            "category": "Multi-Criteria Decision Analysis",
            "summary": "Generates the non-dominated Pareto trade-off frontier across Gross Margin, Congestion/SLA Risk, and Senior Cognitive Load, identifying the knee-point balanced optimum and interactive alternatives.",
            "equations": [
                "max f_1(x) = Portfolio Gross Margin(x)",
                "min f_2(x) = Combined SLA & Overload Risk(x)",
                "min f_3(x) = Senior Effective Cognitive Load(x)",
                "Knee point = argmin_x || normalize(f(x)) - z_utopia ||_2",
            ],
            "citations": [
                "Deb, K. et al. (2002). A fast and elitist multiobjective genetic algorithm: NSGA-II. IEEE Transactions on Evolutionary Computation.",
                "Mavrotas, G. (2009). Effective implementation of the epsilon-constraint method in Multi-Objective Mathematical Programming problems. Applied Mathematics and Computation.",
            ],
            "key_parameters": [
                "pareto_grid_points",
                "senior_flex_band",
                "sla_wait_threshold_ratio",
            ],
        },
    ]
