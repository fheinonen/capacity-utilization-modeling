"""Inverse Target-Utilization, What-If Simulator & Onboarding Headroom Engine."""

from __future__ import annotations

import copy

from app.engines.base import (
    compute_senior_share,
    fte_needed_for_effective_hours,
    mentoring_hours_for_account,
    monthly_billable_hours,
    regular_complexity_overhead,
)
from app.engines.deterministic import run_deterministic
from app.engines.queueing import run_queueing
from app.models.domain import (
    BudgetType,
    ComplexityFactors,
    ContractType,
    Customership,
    HeadroomByTier,
    WhatIfRequest,
    WhatIfResponse,
)

TIER_LABELS = {
    1: "Tier 1 — Low / Routine",
    2: "Tier 2 — Standard",
    3: "Tier 3 — Moderate Complex",
    4: "Tier 4 — High Complex",
    5: "Tier 5 — Mission Critical",
}


def run_what_if(req: WhatIfRequest) -> WhatIfResponse:
    """Evaluate what-if adjustments, target-utilization hiring gaps, and onboarding headroom."""
    base_scenario = req.scenario
    base_det = run_deterministic(base_scenario)

    sim = copy.deepcopy(base_scenario)
    sim.workforce.senior.fte_count = max(0.5, sim.workforce.senior.fte_count + req.senior_fte_delta)
    sim.workforce.regular.fte_count = max(0.5, sim.workforce.regular.fte_count + req.regular_fte_delta)

    # Shift existing monthly FTE overrides by the same delta
    for m, val in list(sim.workforce.senior.monthly_fte_overrides.items()):
        sim.workforce.senior.monthly_fte_overrides[m] = max(0.5, val + req.senior_fte_delta)
    for m, val in list(sim.workforce.regular.monthly_fte_overrides.items()):
        sim.workforce.regular.monthly_fte_overrides[m] = max(0.5, val + req.regular_fte_delta)

    sim.workforce.senior.target_utilization = req.target_net_utilization
    sim.workforce.regular.target_utilization = req.target_net_utilization
    sim.workforce.senior.max_utilization = req.max_effective_utilization
    sim.workforce.regular.max_utilization = req.max_effective_utilization

    budget_mult = 1.0 + req.budget_scale_pct / 100.0
    for c in sim.customerships:
        c.monthly_budget = max(10.0, c.monthly_budget * budget_mult)
        if req.complexity_shift != 0.0:
            f = c.effective_factors()
            c.complexity_factors = ComplexityFactors(
                technical_difficulty=max(1.0, min(5.0, f.technical_difficulty + req.complexity_shift)),
                scope_uncertainty=max(1.0, min(5.0, f.scope_uncertainty + req.complexity_shift)),
                stakeholder_overhead=max(1.0, min(5.0, f.stakeholder_overhead + req.complexity_shift)),
                sla_criticality=max(1.0, min(5.0, f.sla_criticality + req.complexity_shift)),
            )
            c.complexity_tier = max(1, min(5, int(round(c.complexity_factors.composite))))

    # Append hypothetical customerships
    for idx in range(req.hypothetical_count):
        sim.customerships.append(
            Customership(
                id=f"hyp-{idx + 1}",
                name=f"New Account #{idx + 1} (T{req.hypothetical_complexity_tier})",
                segment="Pipeline",
                budget_type=BudgetType.MONETARY,
                contract_type=ContractType.RETAINER,
                monthly_budget=req.hypothetical_budget,
                complexity_tier=req.hypothetical_complexity_tier,
                is_ongoing=True,
                start_month=1,
                end_month=sim.horizon_months,
            )
        )

    sim_det = run_deterministic(sim)
    sim_q = run_queueing(sim)

    # Required hires to stay inside BOTH target_net_utilization AND max_effective_utilization
    peak_s_eff = max(
        (p.senior_demand_hours + p.senior_mentoring_hours + p.senior_context_hours for p in sim_q.monthly_series),
        default=0.0,
    )
    peak_r_eff = max(
        (p.regular_demand_hours + p.regular_context_hours for p in sim_q.monthly_series),
        default=0.0,
    )
    peak_s_bill = max((p.senior_demand_hours for p in sim_det.monthly_series), default=0.0)
    peak_r_bill = max((p.regular_demand_hours for p in sim_det.monthly_series), default=0.0)

    s_needed_net = fte_needed_for_effective_hours(peak_s_bill, sim.workforce.senior, req.target_net_utilization)
    s_needed_eff = fte_needed_for_effective_hours(peak_s_eff, sim.workforce.senior, req.max_effective_utilization)
    r_needed_net = fte_needed_for_effective_hours(peak_r_bill, sim.workforce.regular, req.target_net_utilization)
    r_needed_eff = fte_needed_for_effective_hours(peak_r_eff, sim.workforce.regular, req.max_effective_utilization)

    s_req = max(s_needed_net, s_needed_eff)
    r_req = max(r_needed_net, r_needed_eff)

    rec_s_hires = round(s_req - sim.workforce.senior.fte_count, 2)
    rec_r_hires = round(r_req - sim.workforce.regular.fte_count, 2)

    # Compute onboarding headroom by complexity tier (1..5) for sample monthly budget
    # Available spare effective hours in peak month before breaching max_effective_utilization
    peak_month = max(
        sim_det.monthly_series,
        key=lambda p: max(p.senior_util.effective_cognitive, p.regular_util.effective_cognitive),
        default=None,
    )
    if peak_month:
        spare_s = max(
            0.0,
            peak_month.senior_available_hours * req.max_effective_utilization
            - (peak_month.senior_demand_hours + peak_month.senior_mentoring_hours + peak_month.senior_context_hours),
        )
        spare_r = max(
            0.0,
            peak_month.regular_available_hours * req.max_effective_utilization
            - (peak_month.regular_demand_hours + peak_month.regular_context_hours),
        )
    else:
        spare_s, spare_r = 0.0, 0.0

    headroom: list[HeadroomByTier] = []
    for tier in range(1, 6):
        sample_c = Customership(
            id=f"probe-t{tier}",
            name=f"Probe T{tier}",
            budget_type=BudgetType.MONETARY,
            monthly_budget=req.hypothetical_budget,
            complexity_tier=tier,
        )
        share = compute_senior_share(sample_c, sim.parameters)
        _, s_h, r_h = monthly_billable_hours(sample_c, sim, share, 1)
        m_h = mentoring_hours_for_account(sample_c, r_h, sim.parameters)
        d_h = regular_complexity_overhead(sample_c, r_h, sim.parameters)

        # Effective incremental load per added account (including slight context-switching margin)
        s_eff_per = (s_h + m_h) * 1.06
        r_eff_per = (r_h + d_h) * 1.04

        cap_by_s = int(spare_s // max(1.0, s_eff_per))
        cap_by_r = int(spare_r // max(1.0, r_eff_per))
        max_add = min(cap_by_s, cap_by_r)
        limiting = "Senior" if cap_by_s <= cap_by_r else "Regular"

        headroom.append(
            HeadroomByTier(
                complexity_tier=tier,
                label=TIER_LABELS[tier],
                sample_monthly_budget=req.hypothetical_budget,
                max_additional_accounts=max_add,
                limiting_role=limiting,
                senior_hours_per_account=round(s_h + m_h, 1),
                regular_hours_per_account=round(r_h + d_h, 1),
            )
        )

    return WhatIfResponse(
        baseline_senior_util=base_det.senior_util,
        baseline_regular_util=base_det.regular_util,
        simulated_senior_util=sim_q.senior_util,
        simulated_regular_util=sim_q.regular_util,
        recommended_senior_hires=rec_s_hires,
        recommended_regular_hires=rec_r_hires,
        optimal_senior_share=sim_det.recommended_senior_share,
        simulated_margin_pct=sim_q.margin_pct,
        simulated_sla_risk=sim_q.sla_breach_risk,
        queue_wait_multiplier=float(sim_q.diagnostics.get("avg_senior_wait_multiplier", 0.0)),
        headroom_by_tier=headroom,
        monthly_series=sim_q.monthly_series,
    )
