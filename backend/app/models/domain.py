"""Pydantic v2 domain models for workforce utilization and capacity modeling."""

from __future__ import annotations

from datetime import datetime
from enum import StrEnum
from typing import Any
from uuid import uuid4

from pydantic import BaseModel, Field, model_validator


class BudgetType(StrEnum):
    MONETARY = "monetary"
    HOURS = "hours"


class ContractType(StrEnum):
    RETAINER = "retainer"
    FIXED_FEE = "fixed_fee"
    TM_CAP = "tm_cap"
    HYBRID = "hybrid"


class RoleTier(StrEnum):
    SENIOR = "senior"
    REGULAR = "regular"


class CalculationMode(StrEnum):
    DEMAND_DRIVEN = "demand_driven"
    SUPPLY_CONSTRAINED = "supply_constrained"
    TARGET_UTILIZATION = "target_utilization"


class AlgorithmPreset(StrEnum):
    CONSERVATIVE = "conservative"
    BALANCED = "balanced"
    AGGRESSIVE = "aggressive"
    CUSTOM = "custom"


class ComplexityFactors(BaseModel):
    """Expandable complexity sub-factors (each 1.0 - 5.0)."""

    technical_difficulty: float = Field(default=3.0, ge=1.0, le=5.0)
    scope_uncertainty: float = Field(default=3.0, ge=1.0, le=5.0)
    stakeholder_overhead: float = Field(default=3.0, ge=1.0, le=5.0)
    sla_criticality: float = Field(default=3.0, ge=1.0, le=5.0)

    @classmethod
    def from_tier(cls, tier: int) -> ComplexityFactors:
        t = float(max(1, min(5, tier)))
        return cls(
            technical_difficulty=t,
            scope_uncertainty=t,
            stakeholder_overhead=t,
            sla_criticality=t,
        )

    @property
    def composite(self) -> float:
        return (
            0.35 * self.technical_difficulty
            + 0.25 * self.scope_uncertainty
            + 0.20 * self.stakeholder_overhead
            + 0.20 * self.sla_criticality
        )


class Customership(BaseModel):
    """A client/account engagement with hybrid Fixed-Fee + T&M commercials, custom pricing, and complexity."""

    id: str = Field(default_factory=lambda: f"cust-{uuid4().hex[:8]}")
    name: str = Field(min_length=1, max_length=120)
    segment: str = Field(default="Enterprise", max_length=64)
    budget_type: BudgetType = BudgetType.MONETARY
    contract_type: ContractType = ContractType.RETAINER
    # Monetary budget per active month (e.g., EUR/month) OR total hours per active month
    monthly_budget: float = Field(gt=0, description="EUR/month if monetary, or hours/month if hours")
    # Optional Fixed-Fee + T&M split fields (for fixed_fee and hybrid contracts)
    fixed_fee_revenue: float | None = Field(
        default=None, ge=0, description="Fixed monthly fee (EUR/mo) for fixed_fee or hybrid accounts"
    )
    fixed_fee_hours: float | None = Field(
        default=None, ge=0, description="Expected monthly run/SLA hours covered by the fixed fee"
    )
    tm_budget: float | None = Field(
        default=None, ge=0, description="Monthly T&M variable budget (EUR/mo or h/mo) for hybrid accounts"
    )
    tm_budget_type: BudgetType = Field(
        default=BudgetType.MONETARY, description="Whether hybrid tm_budget is monetary or hours"
    )
    # Optional per-customer rate overrides (falls back to global rate card when None)
    senior_bill_rate: float | None = Field(default=None, gt=0)
    regular_bill_rate: float | None = Field(default=None, gt=0)

    # Hybrid complexity: quick 1-5 tier + optional expandable sub-factors
    complexity_tier: int = Field(default=3, ge=1, le=5)
    complexity_factors: ComplexityFactors | None = None

    # Schedule over planning horizon (1-indexed months)
    is_ongoing: bool = True
    start_month: int = Field(default=1, ge=1, le=24)
    end_month: int = Field(default=12, ge=1, le=24)
    ramp_months: int = Field(default=0, ge=0, le=6)

    # Constraints & preferences
    priority: float = Field(default=1.0, ge=0.1, le=5.0)
    min_senior_share_override: float | None = Field(default=None, ge=0.0, le=1.0)
    max_senior_share_override: float | None = Field(default=None, ge=0.0, le=1.0)
    preferred_team_id: str | None = None
    responsible_team_ids: list[str] = Field(
        default_factory=list,
        description="One or more delivery teams responsible for this customer",
    )
    required_skills: list[str] = Field(default_factory=list)
    required_skill_weights: dict[str, float] = Field(default_factory=dict)
    mandatory_member_ids: list[str] = Field(
        default_factory=list,
        description="Selected named staff members that this customership MUST have assigned",
    )
    active: bool = True

    @model_validator(mode="after")
    def populate_factors_and_validate(self) -> Customership:
        if self.complexity_factors is None:
            self.complexity_factors = ComplexityFactors.from_tier(self.complexity_tier)
        if not self.is_ongoing and self.end_month < self.start_month:
            self.end_month = self.start_month
        if (
            self.min_senior_share_override is not None
            and self.max_senior_share_override is not None
            and self.min_senior_share_override > self.max_senior_share_override
        ):
            self.max_senior_share_override = self.min_senior_share_override
        # Synchronize multi-team responsible_team_ids with legacy single preferred_team_id
        seen_teams: list[str] = []
        for tid in self.responsible_team_ids:
            cleaned = str(tid).strip()
            if cleaned and cleaned not in seen_teams:
                seen_teams.append(cleaned)
        if not seen_teams and self.preferred_team_id:
            cleaned_pref = str(self.preferred_team_id).strip()
            if cleaned_pref:
                seen_teams.append(cleaned_pref)
        self.responsible_team_ids = seen_teams
        self.preferred_team_id = seen_teams[0] if seen_teams else None

        # Keep required_skills and required_skill_weights synchronized (1.0 - 5.0 scale)
        if self.required_skill_weights:
            norm_req: dict[str, float] = {}
            for k, v in self.required_skill_weights.items():
                fv = float(v)
                if fv <= 0.0:
                    continue
                if fv < 1.0:
                    fv = fv * 5.0
                norm_req[k] = round(max(1.0, min(5.0, fv)), 1)
            self.required_skill_weights = norm_req
            if not self.required_skills:
                self.required_skills = list(self.required_skill_weights.keys())
        elif self.required_skills:
            self.required_skill_weights = {s: 4.0 for s in self.required_skills}
        return self

    def effective_team_ids(self) -> list[str]:
        """Return ordered deduplicated responsible team IDs for this customer."""
        if self.responsible_team_ids:
            return list(self.responsible_team_ids)
        return [self.preferred_team_id] if self.preferred_team_id else []

    def effective_factors(self) -> ComplexityFactors:
        return self.complexity_factors or ComplexityFactors.from_tier(self.complexity_tier)

    def activity_weight(self, month: int) -> float:
        """Returns 0.0 if inactive in `month`, or ramp-adjusted weight in (0, 1]."""
        if not self.active:
            return 0.0
        if not self.is_ongoing and (month < self.start_month or month > self.end_month):
            return 0.0
        if self.ramp_months > 0 and not self.is_ongoing:
            elapsed = month - self.start_month
            if elapsed < self.ramp_months:
                return (elapsed + 1) / (self.ramp_months + 1)
        return 1.0


class RolePoolConfig(BaseModel):
    """Supply configuration for Senior or Regular capacity pool."""

    fte_count: float = Field(gt=0, le=5000)
    # Optional per-month FTE overrides (1-indexed month -> FTE count)
    monthly_fte_overrides: dict[int, float] = Field(default_factory=dict)
    nominal_hours_per_month: float = Field(default=160.0, ge=40.0, le=260.0)
    pto_holiday_pct: float = Field(default=0.12, ge=0.0, le=0.4)
    internal_admin_pct: float = Field(default=0.08, ge=0.0, le=0.4)
    target_utilization: float = Field(default=0.80, ge=0.4, le=0.98)
    max_utilization: float = Field(default=0.95, ge=0.5, le=1.2)
    bill_rate: float = Field(gt=0)
    cost_rate: float = Field(gt=0)

    def fte_for_month(self, month: int) -> float:
        return self.monthly_fte_overrides.get(month, self.fte_count)

    @property
    def net_available_ratio(self) -> float:
        return max(0.3, 1.0 - self.pto_holiday_pct - self.internal_admin_pct)

    def nominal_hours(self, month: int) -> float:
        return self.fte_for_month(month) * self.nominal_hours_per_month

    def available_hours(self, month: int) -> float:
        return self.nominal_hours(month) * self.net_available_ratio


class WorkforceConfig(BaseModel):
    """Full Senior + Regular workforce pool configuration."""

    senior: RolePoolConfig = Field(
        default_factory=lambda: RolePoolConfig(
            fte_count=6.0,
            nominal_hours_per_month=160.0,
            pto_holiday_pct=0.12,
            internal_admin_pct=0.10,
            target_utilization=0.78,
            max_utilization=0.92,
            bill_rate=155.0,
            cost_rate=88.0,
        )
    )
    regular: RolePoolConfig = Field(
        default_factory=lambda: RolePoolConfig(
            fte_count=14.0,
            nominal_hours_per_month=160.0,
            pto_holiday_pct=0.12,
            internal_admin_pct=0.07,
            target_utilization=0.82,
            max_utilization=0.95,
            bill_rate=110.0,
            cost_rate=58.0,
        )
    )


class TeamConfig(BaseModel):
    """A delivery team / squad grouping Seniors and Regulars with target skill balance."""

    id: str = Field(default_factory=lambda: f"team-{uuid4().hex[:8]}")
    name: str = Field(min_length=1, max_length=100)
    description: str = Field(default="", max_length=300)
    color: str = Field(default="#0F6E6E", max_length=24)
    target_senior_ratio: float = Field(default=0.35, ge=0.05, le=0.90)
    # Target skill importance weights for balanced team composition (skill -> weight 1.0..5.0)
    target_skill_weights: dict[str, float] = Field(default_factory=dict)

    @model_validator(mode="after")
    def normalize_team_skill_scale(self) -> TeamConfig:
        if self.target_skill_weights:
            normalized: dict[str, float] = {}
            for k, v in self.target_skill_weights.items():
                fv = float(v)
                if fv <= 0.0:
                    continue
                if fv < 1.0:
                    fv = fv * 5.0
                normalized[k] = round(max(1.0, min(5.0, fv)), 1)
            self.target_skill_weights = normalized
        return self


class RosterMember(BaseModel):
    """Named employee with team membership and weighted skill proficiencies (1.0 - 5.0)."""

    id: str = Field(default_factory=lambda: f"emp-{uuid4().hex[:8]}")
    name: str = Field(min_length=1, max_length=100)
    role: RoleTier
    team_id: str | None = None
    fte: float = Field(default=1.0, gt=0.1, le=1.0)
    skills: list[str] = Field(default_factory=list)
    skill_weights: dict[str, float] = Field(
        default_factory=dict,
        description="Weighted proficiency per skill on a 1.0 - 5.0 scale for balanced team modeling",
    )
    max_concurrent_accounts: int = Field(default=3, ge=1, le=10)
    pto_pct_override: float | None = Field(default=None, ge=0.0, le=0.5)
    active: bool = True

    @model_validator(mode="after")
    def sync_skill_weights(self) -> RosterMember:
        if self.skill_weights:
            normalized: dict[str, float] = {}
            for k, v in self.skill_weights.items():
                fv = float(v)
                if fv <= 0.0:
                    continue
                if fv < 1.0:
                    fv = fv * 5.0
                normalized[k] = round(max(1.0, min(5.0, fv)), 1)
            self.skill_weights = normalized
            if not self.skills:
                self.skills = list(self.skill_weights.keys())
        elif self.skills:
            self.skill_weights = {s: 4.0 for s in self.skills}
        return self


class ModelParameters(BaseModel):
    """Tunable research parameters exposed via progressive disclosure."""

    preset: AlgorithmPreset = AlgorithmPreset.BALANCED
    # Complexity -> Seniority & Cognitive Overhead
    base_senior_share_tier1: float = Field(default=0.12, ge=0.0, le=0.6)
    max_senior_share_tier5: float = Field(default=0.68, ge=0.2, le=0.95)
    senior_complexity_exponent: float = Field(default=1.35, ge=0.5, le=3.0)
    # Regular productivity penalty at high technical difficulty (0..0.5)
    regular_complexity_drag: float = Field(default=0.28, ge=0.0, le=0.6)
    # Brooks' Law mentoring load: Senior review/mentoring hours per Regular hour at max complexity
    mentoring_overhead_factor: float = Field(default=0.22, ge=0.0, le=0.6)
    # Weinberg context-switching overhead per extra concurrent account beyond 1
    context_switch_penalty: float = Field(default=0.075, ge=0.0, le=0.25)

    # Queueing (Kingman VUT / Erlang-C)
    arrival_cv_squared: float = Field(default=0.85, ge=0.1, le=3.0)
    base_service_cv_squared: float = Field(default=0.50, ge=0.1, le=3.0)
    sla_wait_threshold_ratio: float = Field(default=0.35, ge=0.05, le=2.0)
    rework_amplification: float = Field(default=0.14, ge=0.0, le=0.5)

    # Stochastic Monte Carlo & Chance Constraints
    mc_trials: int = Field(default=2000, ge=200, le=10000)
    mc_portfolio_correlation: float = Field(default=0.30, ge=0.0, le=0.9)
    mc_base_volatility: float = Field(default=0.08, ge=0.01, le=0.5)
    mc_complexity_volatility: float = Field(default=0.24, ge=0.02, le=0.8)
    chance_constraint_confidence: float = Field(default=0.90, ge=0.50, le=0.99)
    random_seed: int = Field(default=42, ge=0, le=999999)

    # Distributionally Robust Optimization (Wasserstein + Moment Ambiguity)
    dro_wasserstein_radius: float = Field(default=0.12, ge=0.0, le=0.5)
    dro_covariance_inflation: float = Field(default=1.20, ge=1.0, le=2.5)
    dro_shortfall_penalty_mult: float = Field(default=2.2, ge=1.1, le=6.0)

    # MILP & Recourse
    contractor_rate_multiplier: float = Field(default=1.45, ge=1.0, le=3.0)
    unserved_penalty_multiplier: float = Field(default=1.8, ge=1.0, le=5.0)
    senior_flex_band: float = Field(default=0.12, ge=0.0, le=0.4)

    # Pareto Frontier
    pareto_grid_points: int = Field(default=28, ge=10, le=60)


class ScenarioDefaults(BaseModel):
    """User-configurable default values applied to newly added people/accounts and blank CSV fields."""

    default_max_concurrent_accounts: int = Field(default=3, ge=1, le=10)
    default_member_fte: float = Field(default=1.0, ge=0.2, le=1.0)
    default_contract_type: ContractType = ContractType.RETAINER
    default_monthly_budget: float = Field(default=25000.0, gt=0)
    default_complexity_tier: int = Field(default=3, ge=1, le=5)
    default_skill_level: float = Field(default=3.0, ge=1.0, le=5.0)


class ScenarioConfig(BaseModel):
    """Complete scenario state persisted in SQLite and sent to engines."""

    id: str = Field(default_factory=lambda: f"scen-{uuid4().hex[:8]}")
    name: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=500)
    currency: str = Field(default="EUR", max_length=8)
    horizon_months: int = Field(default=6, ge=1, le=12)
    calculation_mode: CalculationMode = CalculationMode.DEMAND_DRIVEN
    workforce: WorkforceConfig = Field(default_factory=WorkforceConfig)
    defaults: ScenarioDefaults = Field(default_factory=ScenarioDefaults)
    teams: list[TeamConfig] = Field(default_factory=list)
    customerships: list[Customership] = Field(default_factory=list)
    roster: list[RosterMember] = Field(default_factory=list)
    parameters: ModelParameters = Field(default_factory=ModelParameters)
    created_at: datetime | None = None
    updated_at: datetime | None = None


class ScenarioSummary(BaseModel):
    id: str
    name: str
    description: str
    currency: str
    horizon_months: int
    customership_count: int
    senior_fte: float
    regular_fte: float
    updated_at: datetime | None = None


# ---------------------------------------------------------------------------
# Standardized Output Models Across All 6 Algorithmic Engines
# ---------------------------------------------------------------------------


class UtilizationTriple(BaseModel):
    """Three-tier utilization reporting (0.0 - 2.0+ ratio)."""

    gross_billable: float
    net_available: float
    effective_cognitive: float


class MonthlyCapacityPoint(BaseModel):
    month: int
    label: str
    active_customerships: int
    senior_demand_hours: float
    senior_mentoring_hours: float
    senior_context_hours: float
    senior_available_hours: float
    senior_nominal_hours: float
    senior_required_fte: float
    senior_supply_fte: float
    senior_util: UtilizationTriple

    regular_demand_hours: float
    regular_context_hours: float
    regular_available_hours: float
    regular_nominal_hours: float
    regular_required_fte: float
    regular_supply_fte: float
    regular_util: UtilizationTriple

    revenue: float
    cost: float
    gross_margin: float
    margin_pct: float
    unserved_hours: float = 0.0
    sla_breach_prob: float = 0.0


class CustomershipAllocation(BaseModel):
    customership_id: str
    name: str
    contract_type: str = "retainer"
    senior_bill_rate_effective: float = 0.0
    regular_bill_rate_effective: float = 0.0
    complexity_tier: int
    composite_complexity: float
    avg_monthly_billable_hours: float
    fixed_fee_hours: float = 0.0
    tm_hours: float = 0.0
    senior_hours: float
    regular_hours: float
    senior_share: float
    mentoring_hours: float
    context_switch_hours: float
    unserved_hours: float = 0.0
    monthly_revenue: float
    fixed_fee_revenue: float = 0.0
    tm_revenue: float = 0.0
    monthly_cost: float
    margin_pct: float
    risk_score: float = 0.0


class ModelSummaryMetrics(BaseModel):
    """Headline KPIs for side-by-side comparison across all 6 algorithms."""

    model_id: str
    model_name: str
    category: str
    tagline: str

    # Peak & Average Required vs Supply FTE
    avg_senior_required_fte: float
    peak_senior_required_fte: float
    avg_regular_required_fte: float
    peak_regular_required_fte: float
    senior_fte_gap: float  # positive = hiring need, negative = surplus
    regular_fte_gap: float

    # Utilization (average across horizon & peak effective)
    senior_util: UtilizationTriple
    regular_util: UtilizationTriple
    peak_senior_effective_util: float
    peak_regular_effective_util: float

    # Financial & Risk
    total_revenue: float
    total_fixed_fee_revenue: float = 0.0
    total_tm_revenue: float = 0.0
    total_cost: float
    total_margin: float
    margin_pct: float
    unserved_hours: float
    sla_breach_risk: float  # 0..1
    overload_probability: float  # 0..1
    recommended_senior_share: float

    # Per-model rich payload (histograms, curves, Pareto points, etc.)
    monthly_series: list[MonthlyCapacityPoint] = Field(default_factory=list)
    customership_allocations: list[CustomershipAllocation] = Field(default_factory=list)
    diagnostics: dict[str, Any] = Field(default_factory=dict)


class ComparisonResponse(BaseModel):
    scenario_id: str
    scenario_name: str
    currency: str
    horizon_months: int
    calculation_mode: CalculationMode
    preset: AlgorithmPreset
    models: list[ModelSummaryMetrics]
    executive_insights: list[str]


class WhatIfRequest(BaseModel):
    scenario: ScenarioConfig
    senior_fte_delta: float = Field(default=0.0, ge=-50.0, le=100.0)
    regular_fte_delta: float = Field(default=0.0, ge=-100.0, le=200.0)
    target_net_utilization: float = Field(default=0.80, ge=0.50, le=0.95)
    max_effective_utilization: float = Field(default=0.90, ge=0.60, le=1.05)
    complexity_shift: float = Field(default=0.0, ge=-2.0, le=2.0)
    budget_scale_pct: float = Field(default=0.0, ge=-50.0, le=200.0)
    hypothetical_budget: float = Field(default=25000.0, gt=0)
    hypothetical_complexity_tier: int = Field(default=3, ge=1, le=5)
    hypothetical_count: int = Field(default=0, ge=0, le=20)


class HeadroomByTier(BaseModel):
    complexity_tier: int
    label: str
    sample_monthly_budget: float
    max_additional_accounts: int
    limiting_role: str
    senior_hours_per_account: float
    regular_hours_per_account: float


class WhatIfResponse(BaseModel):
    baseline_senior_util: UtilizationTriple
    baseline_regular_util: UtilizationTriple
    simulated_senior_util: UtilizationTriple
    simulated_regular_util: UtilizationTriple
    recommended_senior_hires: float
    recommended_regular_hires: float
    optimal_senior_share: float
    simulated_margin_pct: float
    simulated_sla_risk: float
    queue_wait_multiplier: float
    headroom_by_tier: list[HeadroomByTier]
    monthly_series: list[MonthlyCapacityPoint]


class TeamSummaryMetrics(BaseModel):
    """Per-team utilization, seniority balance, and weighted skill coverage summary."""

    team_id: str
    name: str
    color: str
    senior_fte: float
    regular_fte: float
    total_fte: float
    actual_senior_ratio: float
    target_senior_ratio: float
    seniority_balance_score: float  # 0..100
    skill_balance_score: float  # 0..100
    overall_balance_score: float  # 0..100
    weighted_skill_profile: dict[str, float]
    skill_gaps: dict[str, float]
    utilization: UtilizationTriple
    assigned_customerships: list[str]
    member_names: list[str]


class RosterPersonLoad(BaseModel):
    member_id: str
    name: str
    role: RoleTier
    team_id: str | None = None
    team_name: str = "Unassigned"
    fte: float
    available_hours: float
    billable_hours: float
    mentoring_hours: float
    context_switch_hours: float
    assigned_accounts: int
    max_concurrent_accounts: int
    skill_weights: dict[str, float] = Field(default_factory=dict)
    utilization: UtilizationTriple
    assignments: list[dict[str, Any]]


class RosterAssignmentResponse(BaseModel):
    month: int
    solver_status: str
    objective_value: float
    total_context_switch_hours: float
    unassigned_hours: float
    mandatory_constraints_met: int = 0
    mandatory_constraints_total: int = 0
    avg_skill_coverage: float = 1.0
    cross_team_assignments: int = 0
    team_summaries: list[TeamSummaryMetrics] = Field(default_factory=list)
    members: list[RosterPersonLoad]
    customership_coverage: list[dict[str, Any]]


class TeamBalanceResponse(BaseModel):
    """Result of MILP team rebalancing maximizing weighted skill & seniority balance."""

    solver_status: str
    before_avg_balance_score: float
    after_avg_balance_score: float
    proposed_member_teams: dict[str, str]  # member_id -> team_id
    team_summaries: list[TeamSummaryMetrics]

