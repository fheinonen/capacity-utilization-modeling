"""Orchestrator running all 6 research engines and synthesizing executive insights."""

from __future__ import annotations

from app.engines.deterministic import run_deterministic
from app.engines.dro import run_dro
from app.engines.milp_solver import run_milp
from app.engines.monte_carlo import run_monte_carlo
from app.engines.pareto import run_pareto
from app.engines.queueing import run_queueing
from app.models.domain import ComparisonResponse, ModelSummaryMetrics, ScenarioConfig


def run_all_models(scenario: ScenarioConfig) -> ComparisonResponse:
    """Execute all 6 algorithmic engines on `scenario` and produce comparative insights."""
    det = run_deterministic(scenario)
    milp_res = run_milp(scenario)
    queue_res = run_queueing(scenario)
    mc_res = run_monte_carlo(scenario)
    dro_res = run_dro(scenario)
    pareto_res = run_pareto(scenario)

    models: list[ModelSummaryMetrics] = [det, milp_res, queue_res, mc_res, dro_res, pareto_res]
    insights = _build_executive_insights(scenario, det, milp_res, queue_res, mc_res, dro_res, pareto_res)

    return ComparisonResponse(
        scenario_id=scenario.id,
        scenario_name=scenario.name,
        currency=scenario.currency,
        horizon_months=scenario.horizon_months,
        calculation_mode=scenario.calculation_mode,
        preset=scenario.parameters.preset,
        models=models,
        executive_insights=insights,
    )


def _build_executive_insights(
    scenario: ScenarioConfig,
    det: ModelSummaryMetrics,
    milp_res: ModelSummaryMetrics,
    queue_res: ModelSummaryMetrics,
    mc_res: ModelSummaryMetrics,
    dro_res: ModelSummaryMetrics,
    pareto_res: ModelSummaryMetrics,
) -> list[str]:
    insights: list[str] = []

    # 1. Hidden Senior Cognitive Load gap (Effective vs Net Billable)
    s_hidden_gap = (det.senior_util.effective_cognitive - det.senior_util.net_available) * 100.0
    if s_hidden_gap >= 10.0:
        insights.append(
            f"Hidden Senior Saturation: Seniors show {det.senior_util.net_available * 100:.1f}% net billable utilization, "
            f"but mentoring and context-switching add +{s_hidden_gap:.1f} pp, pushing effective cognitive load to "
            f"{det.senior_util.effective_cognitive * 100:.1f}%."
        )

    # 2. Kingman Congestion Cliff Check
    s_ceil = float(queue_res.diagnostics.get("sustainable_senior_ceiling", 0.85))
    if queue_res.peak_senior_effective_util > s_ceil:
        insights.append(
            f"Queueing Cliff Warning: Peak Senior effective load ({queue_res.peak_senior_effective_util * 100:.1f}%) "
            f"exceeds the Kingman sustainable ceiling ({s_ceil * 100:.1f}%), driving "
            f"{queue_res.diagnostics.get('total_rework_senior_hours', 0):.0f}h of congestion rework."
        )
    else:
        insights.append(
            f"Healthy Queueing Margin: Peak Senior load ({queue_res.peak_senior_effective_util * 100:.1f}%) remains "
            f"within the Kingman sustainable ceiling ({s_ceil * 100:.1f}%)."
        )

    # 3. Deterministic vs. Stochastic / DRO Divergence (Price of Uncertainty)
    s_det_fte = det.peak_senior_required_fte
    s_mc_fte = mc_res.peak_senior_required_fte
    s_dro_fte = dro_res.peak_senior_required_fte
    insights.append(
        f"Uncertainty Spread (Peak Senior FTE): Deterministic baseline calls for {s_det_fte:.2f} FTE, "
        f"Monte Carlo P{int(scenario.parameters.chance_constraint_confidence * 100)} requires {s_mc_fte:.2f} FTE, "
        f"and Wasserstein DRO (ε={scenario.parameters.dro_wasserstein_radius:.2f}) buffers to {s_dro_fte:.2f} FTE."
    )

    # 4. MILP optimization gain vs baseline
    margin_diff = milp_res.margin_pct - det.margin_pct
    if abs(margin_diff) >= 0.4:
        direction = "improves" if margin_diff > 0 else "adjusts"
        insights.append(
            f"HiGHS MILP Allocation {direction} portfolio margin by {margin_diff:+.1f} pp "
            f"(to {milp_res.margin_pct:.1f}%) by rebalancing Senior share within complexity bounds."
        )

    # 5. Pareto Knee recommendation
    knee = pareto_res.diagnostics.get("knee_point")
    if knee:
        insights.append(
            f"Pareto Balanced Optimum: {knee['senior_fte']:.1f} Senior + {knee['regular_fte']:.1f} Regular FTEs "
            f"achieves {knee['margin_pct']:.1f}% margin with {knee['sla_risk'] * 100:.1f}% SLA risk."
        )

    return insights
