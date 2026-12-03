export type BudgetType = 'monetary' | 'hours';
export type ContractType = 'retainer' | 'fixed_fee' | 'tm_cap' | 'hybrid';
export type RoleTier = 'senior' | 'regular';
export type CalculationMode = 'demand_driven' | 'supply_constrained' | 'target_utilization';
export type AlgorithmPreset = 'conservative' | 'balanced' | 'aggressive' | 'custom';

export interface ComplexityFactors {
  technical_difficulty: number;
  scope_uncertainty: number;
  stakeholder_overhead: number;
  sla_criticality: number;
}

export interface Customership {
  id: string;
  name: string;
  segment: string;
  budget_type: BudgetType;
  contract_type: ContractType;
  monthly_budget: number;
  fixed_fee_revenue?: number | null;
  fixed_fee_hours?: number | null;
  tm_budget?: number | null;
  tm_budget_type?: BudgetType;
  senior_bill_rate?: number | null;
  regular_bill_rate?: number | null;
  complexity_tier: number;
  complexity_factors: ComplexityFactors;
  is_ongoing: boolean;
  start_month: number;
  end_month: number;
  ramp_months: number;
  priority: number;
  min_senior_share_override?: number | null;
  max_senior_share_override?: number | null;
  preferred_team_id?: string | null;
  responsible_team_ids?: string[];
  required_skills: string[];
  required_skill_weights: Record<string, number>;
  mandatory_member_ids: string[];
  active: boolean;
}

export function getCustomerTeamIds(c: Pick<Customership, 'responsible_team_ids' | 'preferred_team_id'>): string[] {
  if (c.responsible_team_ids && c.responsible_team_ids.length > 0) {
    return Array.from(new Set(c.responsible_team_ids.filter(Boolean)));
  }
  return c.preferred_team_id ? [c.preferred_team_id] : [];
}

export interface RolePoolConfig {
  fte_count: number;
  monthly_fte_overrides: Record<number, number>;
  nominal_hours_per_month: number;
  pto_holiday_pct: number;
  internal_admin_pct: number;
  target_utilization: number;
  max_utilization: number;
  bill_rate: number;
  cost_rate: number;
}

export interface WorkforceConfig {
  senior: RolePoolConfig;
  regular: RolePoolConfig;
}

export interface TeamConfig {
  id: string;
  name: string;
  description: string;
  color: string;
  target_senior_ratio: number;
  target_skill_weights: Record<string, number>;
}

export interface RosterMember {
  id: string;
  name: string;
  role: RoleTier;
  team_id?: string | null;
  fte: number;
  skills: string[];
  skill_weights: Record<string, number>;
  max_concurrent_accounts: number;
  pto_pct_override?: number | null;
  active: boolean;
}

export interface ModelParameters {
  preset: AlgorithmPreset;
  base_senior_share_tier1: number;
  max_senior_share_tier5: number;
  senior_complexity_exponent: number;
  regular_complexity_drag: number;
  mentoring_overhead_factor: number;
  context_switch_penalty: number;
  arrival_cv_squared: number;
  base_service_cv_squared: number;
  sla_wait_threshold_ratio: number;
  rework_amplification: number;
  mc_trials: number;
  mc_portfolio_correlation: number;
  mc_base_volatility: number;
  mc_complexity_volatility: number;
  chance_constraint_confidence: number;
  random_seed: number;
  dro_wasserstein_radius: number;
  dro_covariance_inflation: number;
  dro_shortfall_penalty_mult: number;
  contractor_rate_multiplier: number;
  unserved_penalty_multiplier: number;
  senior_flex_band: number;
  pareto_grid_points: number;
}

export interface ScenarioDefaults {
  default_max_concurrent_accounts: number;
  default_member_fte: number;
  default_contract_type: ContractType;
  default_monthly_budget: number;
  default_complexity_tier: number;
  default_skill_level: number;
}

export const DEFAULT_SCENARIO_DEFAULTS: ScenarioDefaults = {
  default_max_concurrent_accounts: 3,
  default_member_fte: 1.0,
  default_contract_type: 'retainer',
  default_monthly_budget: 25000,
  default_complexity_tier: 3,
  default_skill_level: 3.0,
};

export interface ScenarioConfig {
  id: string;
  name: string;
  description: string;
  currency: string;
  horizon_months: number;
  calculation_mode: CalculationMode;
  workforce: WorkforceConfig;
  defaults?: ScenarioDefaults;
  teams: TeamConfig[];
  customerships: Customership[];
  roster: RosterMember[];
  parameters: ModelParameters;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface ScenarioSummary {
  id: string;
  name: string;
  description: string;
  currency: string;
  horizon_months: number;
  customership_count: number;
  senior_fte: number;
  regular_fte: number;
  updated_at?: string | null;
}

export interface UtilizationTriple {
  gross_billable: number;
  net_available: number;
  effective_cognitive: number;
}

export interface MonthlyCapacityPoint {
  month: number;
  label: string;
  active_customerships: number;
  senior_demand_hours: number;
  senior_mentoring_hours: number;
  senior_context_hours: number;
  senior_available_hours: number;
  senior_nominal_hours: number;
  senior_required_fte: number;
  senior_supply_fte: number;
  senior_util: UtilizationTriple;
  regular_demand_hours: number;
  regular_context_hours: number;
  regular_available_hours: number;
  regular_nominal_hours: number;
  regular_required_fte: number;
  regular_supply_fte: number;
  regular_util: UtilizationTriple;
  revenue: number;
  cost: number;
  gross_margin: number;
  margin_pct: number;
  unserved_hours: number;
  sla_breach_prob: number;
}

export interface CustomershipAllocation {
  customership_id: string;
  name: string;
  contract_type?: ContractType | string;
  senior_bill_rate_effective?: number;
  regular_bill_rate_effective?: number;
  complexity_tier: number;
  composite_complexity: number;
  avg_monthly_billable_hours: number;
  fixed_fee_hours?: number;
  tm_hours?: number;
  senior_hours: number;
  regular_hours: number;
  senior_share: number;
  mentoring_hours: number;
  context_switch_hours: number;
  unserved_hours: number;
  monthly_revenue: number;
  fixed_fee_revenue?: number;
  tm_revenue?: number;
  monthly_cost: number;
  margin_pct: number;
  risk_score: number;
}

export interface ModelSummaryMetrics {
  model_id: string;
  model_name: string;
  category: string;
  tagline: string;
  avg_senior_required_fte: number;
  peak_senior_required_fte: number;
  avg_regular_required_fte: number;
  peak_regular_required_fte: number;
  senior_fte_gap: number;
  regular_fte_gap: number;
  senior_util: UtilizationTriple;
  regular_util: UtilizationTriple;
  peak_senior_effective_util: number;
  peak_regular_effective_util: number;
  total_revenue: number;
  total_fixed_fee_revenue?: number;
  total_tm_revenue?: number;
  total_cost: number;
  total_margin: number;
  margin_pct: number;
  unserved_hours: number;
  sla_breach_risk: number;
  overload_probability: number;
  recommended_senior_share: number;
  monthly_series: MonthlyCapacityPoint[];
  customership_allocations: CustomershipAllocation[];
  diagnostics: Record<string, any>;
}

export interface ComparisonResponse {
  scenario_id: string;
  scenario_name: string;
  currency: string;
  horizon_months: number;
  calculation_mode: CalculationMode;
  preset: AlgorithmPreset;
  models: ModelSummaryMetrics[];
  executive_insights: string[];
}

export interface WhatIfRequest {
  scenario: ScenarioConfig;
  senior_fte_delta: number;
  regular_fte_delta: number;
  target_net_utilization: number;
  max_effective_utilization: number;
  complexity_shift: number;
  budget_scale_pct: number;
  hypothetical_budget: number;
  hypothetical_complexity_tier: number;
  hypothetical_count: number;
}

export interface HeadroomByTier {
  complexity_tier: number;
  label: string;
  sample_monthly_budget: number;
  max_additional_accounts: number;
  limiting_role: string;
  senior_hours_per_account: number;
  regular_hours_per_account: number;
}

export interface WhatIfResponse {
  baseline_senior_util: UtilizationTriple;
  baseline_regular_util: UtilizationTriple;
  simulated_senior_util: UtilizationTriple;
  simulated_regular_util: UtilizationTriple;
  recommended_senior_hires: number;
  recommended_regular_hires: number;
  optimal_senior_share: number;
  simulated_margin_pct: number;
  simulated_sla_risk: number;
  queue_wait_multiplier: number;
  headroom_by_tier: HeadroomByTier[];
  monthly_series: MonthlyCapacityPoint[];
}

export interface TeamSummaryMetrics {
  team_id: string;
  name: string;
  color: string;
  senior_fte: number;
  regular_fte: number;
  total_fte: number;
  actual_senior_ratio: number;
  target_senior_ratio: number;
  seniority_balance_score: number;
  skill_balance_score: number;
  overall_balance_score: number;
  weighted_skill_profile: Record<string, number>;
  skill_gaps: Record<string, number>;
  utilization: UtilizationTriple;
  assigned_customerships: string[];
  member_names: string[];
}

export interface RosterPersonLoad {
  member_id: string;
  name: string;
  role: RoleTier;
  team_id?: string | null;
  team_name: string;
  fte: number;
  available_hours: number;
  billable_hours: number;
  mentoring_hours: number;
  context_switch_hours: number;
  assigned_accounts: number;
  max_concurrent_accounts: number;
  skill_weights: Record<string, number>;
  utilization: UtilizationTriple;
  assignments: {
    customership_id: string;
    customership_name: string;
    complexity_tier: number;
    hours: number;
    mentoring_hours: number;
    skill_affinity: number;
    is_mandatory: boolean;
    is_cross_team: boolean;
  }[];
}

export interface CustomershipCoverage {
  customership_id: string;
  name: string;
  complexity_tier: number;
  preferred_team_id?: string | null;
  preferred_team_name: string;
  responsible_team_ids?: string[];
  responsible_team_names?: string[];
  senior_required: number;
  senior_assigned: number;
  regular_required: number;
  regular_assigned: number;
  mandatory_member_ids: string[];
  mandatory_met: number;
  mandatory_total: number;
  weighted_skill_coverage: number;
  assigned_staff: {
    member_id: string;
    name: string;
    role: string;
    team_name: string;
    hours: number;
    skill_affinity: number;
    is_mandatory: boolean;
  }[];
}

export interface RosterAssignmentResponse {
  month: number;
  solver_status: string;
  objective_value: number;
  total_context_switch_hours: number;
  unassigned_hours: number;
  mandatory_constraints_met: number;
  mandatory_constraints_total: number;
  avg_skill_coverage: number;
  cross_team_assignments: number;
  team_summaries: TeamSummaryMetrics[];
  members: RosterPersonLoad[];
  customership_coverage: CustomershipCoverage[];
}

export interface TeamBalanceResponse {
  solver_status: string;
  before_avg_balance_score: number;
  after_avg_balance_score: number;
  proposed_member_teams: Record<string, string>;
  team_summaries: TeamSummaryMetrics[];
}

export interface MethodologyDoc {
  model_id: string;
  name: string;
  category: string;
  summary: string;
  equations: string[];
  citations: string[];
  key_parameters: string[];
}
