import type {
  AlgorithmPreset,
  MethodologyDoc,
  ModelParameters,
  ScenarioConfig,
} from '../types/models';

export function presetParameters(preset: AlgorithmPreset): ModelParameters {
  if (preset === 'conservative') {
    return {
      preset: 'conservative',
      base_senior_share_tier1: 0.18,
      max_senior_share_tier5: 0.75,
      senior_complexity_exponent: 1.2,
      regular_complexity_drag: 0.34,
      mentoring_overhead_factor: 0.28,
      context_switch_penalty: 0.095,
      arrival_cv_squared: 1.05,
      base_service_cv_squared: 0.65,
      sla_wait_threshold_ratio: 0.25,
      rework_amplification: 0.18,
      mc_trials: 1800,
      mc_portfolio_correlation: 0.4,
      mc_base_volatility: 0.1,
      mc_complexity_volatility: 0.3,
      chance_constraint_confidence: 0.95,
      random_seed: 42,
      dro_wasserstein_radius: 0.18,
      dro_covariance_inflation: 1.35,
      dro_shortfall_penalty_mult: 2.8,
      contractor_rate_multiplier: 1.55,
      unserved_penalty_multiplier: 2.2,
      senior_flex_band: 0.08,
      pareto_grid_points: 28,
    };
  }
  if (preset === 'aggressive') {
    return {
      preset: 'aggressive',
      base_senior_share_tier1: 0.08,
      max_senior_share_tier5: 0.58,
      senior_complexity_exponent: 1.55,
      regular_complexity_drag: 0.18,
      mentoring_overhead_factor: 0.15,
      context_switch_penalty: 0.05,
      arrival_cv_squared: 0.65,
      base_service_cv_squared: 0.38,
      sla_wait_threshold_ratio: 0.5,
      rework_amplification: 0.09,
      mc_trials: 1600,
      mc_portfolio_correlation: 0.2,
      mc_base_volatility: 0.06,
      mc_complexity_volatility: 0.18,
      chance_constraint_confidence: 0.8,
      random_seed: 42,
      dro_wasserstein_radius: 0.07,
      dro_covariance_inflation: 1.1,
      dro_shortfall_penalty_mult: 1.7,
      contractor_rate_multiplier: 1.3,
      unserved_penalty_multiplier: 1.5,
      senior_flex_band: 0.18,
      pareto_grid_points: 28,
    };
  }
  return {
    preset: 'balanced',
    base_senior_share_tier1: 0.12,
    max_senior_share_tier5: 0.68,
    senior_complexity_exponent: 1.35,
    regular_complexity_drag: 0.28,
    mentoring_overhead_factor: 0.22,
    context_switch_penalty: 0.075,
    arrival_cv_squared: 0.85,
    base_service_cv_squared: 0.5,
    sla_wait_threshold_ratio: 0.35,
    rework_amplification: 0.14,
    mc_trials: 1600,
    mc_portfolio_correlation: 0.3,
    mc_base_volatility: 0.08,
    mc_complexity_volatility: 0.24,
    chance_constraint_confidence: 0.9,
    random_seed: 42,
    dro_wasserstein_radius: 0.12,
    dro_covariance_inflation: 1.2,
    dro_shortfall_penalty_mult: 2.2,
    contractor_rate_multiplier: 1.45,
    unserved_penalty_multiplier: 1.8,
    senior_flex_band: 0.12,
    pareto_grid_points: 28,
  };
}

export function getSeedScenarios(): ScenarioConfig[] {
  const now = new Date().toISOString();
  const raw: ScenarioConfig[] = [
  {
    "id": "scen-nordic-consultancy",
    "name": "Nordic Cloud Consultancy",
    "description": "9 cloud retainer & migration customerships (EUR + hours budgets) across 3 AWS, Kubernetes/GCP, and Azure squads with Q2 PCI-DSS cloud surge.",
    "currency": "EUR",
    "horizon_months": 6,
    "calculation_mode": "demand_driven",
    "workforce": {
      "senior": {
        "fte_count": 5.0,
        "monthly_fte_overrides": {},
        "nominal_hours_per_month": 160.0,
        "pto_holiday_pct": 0.12,
        "internal_admin_pct": 0.1,
        "target_utilization": 0.78,
        "max_utilization": 0.92,
        "bill_rate": 158.0,
        "cost_rate": 88.0
      },
      "regular": {
        "fte_count": 9.0,
        "monthly_fte_overrides": {},
        "nominal_hours_per_month": 160.0,
        "pto_holiday_pct": 0.12,
        "internal_admin_pct": 0.07,
        "target_utilization": 0.82,
        "max_utilization": 0.95,
        "bill_rate": 112.0,
        "cost_rate": 58.0
      }
    },
    "teams": [
      {
        "id": "team-cloud",
        "name": "AWS & Multi-Cloud Squad",
        "description": "AWS landing zones, cloud architecture, and hybrid multi-cloud delivery",
        "color": "#0F6E6E",
        "target_senior_ratio": 0.4,
        "target_skill_weights": {
          "AWS": 5.0,
          "Azure": 3.0,
          "Google Cloud": 3.0,
          "Kubernetes": 4.0
        }
      },
      {
        "id": "team-k8s",
        "name": "Kubernetes & GCP Squad",
        "description": "EKS/AKS/GKE container platforms, service mesh, and Google Cloud workloads",
        "color": "#2E5A88",
        "target_senior_ratio": 0.38,
        "target_skill_weights": {
          "AWS": 3.5,
          "Azure": 3.0,
          "Google Cloud": 4.5,
          "Kubernetes": 5.0
        }
      },
      {
        "id": "team-azure",
        "name": "Azure Cloud Squad",
        "description": "Enterprise Azure landing zones, migrations, and AKS operations",
        "color": "#B86B1A",
        "target_senior_ratio": 0.32,
        "target_skill_weights": {
          "AWS": 3.0,
          "Azure": 5.0,
          "Google Cloud": 2.5,
          "Kubernetes": 4.0
        }
      }
    ],
    "customerships": [
      {
        "id": "cust-nordbank",
        "name": "NordBank AWS Landing Zone",
        "segment": "Cloud Financial Services",
        "budget_type": "monetary",
        "contract_type": "hybrid",
        "monthly_budget": 48000.0,
        "fixed_fee_revenue": 26000.0,
        "fixed_fee_hours": 165.0,
        "tm_budget": 22000.0,
        "tm_budget_type": "monetary",
        "senior_bill_rate": 168.0,
        "regular_bill_rate": 118.0,
        "complexity_tier": 5,
        "complexity_factors": {
          "technical_difficulty": 4.8,
          "scope_uncertainty": 4.1,
          "stakeholder_overhead": 4.5,
          "sla_criticality": 5.0
        },
        "is_ongoing": true,
        "start_month": 1,
        "end_month": 12,
        "ramp_months": 0,
        "priority": 4.5,
        "min_senior_share_override": null,
        "max_senior_share_override": null,
        "preferred_team_id": "team-cloud",
        "responsible_team_ids": [
          "team-cloud",
          "team-k8s"
        ],
        "required_skills": [
          "AWS",
          "Azure",
          "Google Cloud",
          "Kubernetes"
        ],
        "required_skill_weights": {
          "AWS": 5.0,
          "Azure": 2.0,
          "Google Cloud": 1.0,
          "Kubernetes": 4.5
        },
        "mandatory_member_ids": [
          "emp-mikko",
          "emp-anna"
        ],
        "active": true
      },
      {
        "id": "cust-balticgrid",
        "name": "BalticGrid Multi-Region GKE",
        "segment": "Cloud Energy & Utilities",
        "budget_type": "monetary",
        "contract_type": "fixed_fee",
        "monthly_budget": 39000.0,
        "fixed_fee_revenue": 39000.0,
        "fixed_fee_hours": 285.0,
        "tm_budget": null,
        "tm_budget_type": "monetary",
        "senior_bill_rate": 162.0,
        "regular_bill_rate": 114.0,
        "complexity_tier": 4,
        "complexity_factors": {
          "technical_difficulty": 4.4,
          "scope_uncertainty": 4.3,
          "stakeholder_overhead": 3.6,
          "sla_criticality": 4.2
        },
        "is_ongoing": true,
        "start_month": 1,
        "end_month": 12,
        "ramp_months": 0,
        "priority": 4.0,
        "min_senior_share_override": null,
        "max_senior_share_override": null,
        "preferred_team_id": "team-k8s",
        "responsible_team_ids": [
          "team-k8s"
        ],
        "required_skills": [
          "AWS",
          "Azure",
          "Google Cloud",
          "Kubernetes"
        ],
        "required_skill_weights": {
          "AWS": 3.0,
          "Azure": 2.0,
          "Google Cloud": 5.0,
          "Kubernetes": 5.0
        },
        "mandatory_member_ids": [
          "emp-sami"
        ],
        "active": true
      },
      {
        "id": "cust-koneflow",
        "name": "KoneFlow Azure AKS Platform",
        "segment": "Industrial Cloud",
        "budget_type": "hours",
        "contract_type": "hybrid",
        "monthly_budget": 260.0,
        "fixed_fee_revenue": 16500.0,
        "fixed_fee_hours": 120.0,
        "tm_budget": 140.0,
        "tm_budget_type": "hours",
        "senior_bill_rate": 158.0,
        "regular_bill_rate": 112.0,
        "complexity_tier": 4,
        "complexity_factors": {
          "technical_difficulty": 4.2,
          "scope_uncertainty": 3.8,
          "stakeholder_overhead": 3.5,
          "sla_criticality": 4.0
        },
        "is_ongoing": true,
        "start_month": 1,
        "end_month": 12,
        "ramp_months": 0,
        "priority": 3.5,
        "min_senior_share_override": null,
        "max_senior_share_override": null,
        "preferred_team_id": "team-k8s",
        "responsible_team_ids": [
          "team-k8s",
          "team-azure"
        ],
        "required_skills": [
          "AWS",
          "Azure",
          "Google Cloud",
          "Kubernetes"
        ],
        "required_skill_weights": {
          "AWS": 2.0,
          "Azure": 4.5,
          "Google Cloud": 2.0,
          "Kubernetes": 5.0
        },
        "mandatory_member_ids": [
          "emp-elena"
        ],
        "active": true
      },
      {
        "id": "cust-helhealth",
        "name": "HelHealth Zero-Trust Azure Cloud",
        "segment": "Healthcare Cloud",
        "budget_type": "monetary",
        "contract_type": "retainer",
        "monthly_budget": 34000.0,
        "fixed_fee_revenue": null,
        "fixed_fee_hours": null,
        "tm_budget": null,
        "tm_budget_type": "monetary",
        "senior_bill_rate": null,
        "regular_bill_rate": null,
        "complexity_tier": 3,
        "complexity_factors": {
          "technical_difficulty": 3.1,
          "scope_uncertainty": 3.2,
          "stakeholder_overhead": 3.8,
          "sla_criticality": 4.1
        },
        "is_ongoing": true,
        "start_month": 1,
        "end_month": 12,
        "ramp_months": 0,
        "priority": 3.2,
        "min_senior_share_override": null,
        "max_senior_share_override": null,
        "preferred_team_id": "team-azure",
        "required_skills": [
          "AWS",
          "Azure",
          "Google Cloud",
          "Kubernetes"
        ],
        "required_skill_weights": {
          "AWS": 1.5,
          "Azure": 5.0,
          "Google Cloud": 1.5,
          "Kubernetes": 3.5
        },
        "mandatory_member_ids": [
          "emp-tuomas"
        ],
        "active": true
      },
      {
        "id": "cust-arcticlog",
        "name": "ArcticLog Hybrid AWS Cloud",
        "segment": "Cloud Logistics",
        "budget_type": "monetary",
        "contract_type": "tm_cap",
        "monthly_budget": 28500.0,
        "fixed_fee_revenue": null,
        "fixed_fee_hours": null,
        "tm_budget": null,
        "tm_budget_type": "monetary",
        "senior_bill_rate": null,
        "regular_bill_rate": null,
        "complexity_tier": 3,
        "complexity_factors": {
          "technical_difficulty": 3.2,
          "scope_uncertainty": 3.4,
          "stakeholder_overhead": 2.8,
          "sla_criticality": 3.0
        },
        "is_ongoing": true,
        "start_month": 1,
        "end_month": 12,
        "ramp_months": 0,
        "priority": 2.5,
        "min_senior_share_override": null,
        "max_senior_share_override": null,
        "preferred_team_id": "team-cloud",
        "required_skills": [
          "AWS",
          "Azure",
          "Google Cloud",
          "Kubernetes"
        ],
        "required_skill_weights": {
          "AWS": 4.5,
          "Azure": 2.5,
          "Google Cloud": 2.0,
          "Kubernetes": 3.5
        },
        "mandatory_member_ids": [],
        "active": true
      },
      {
        "id": "cust-nordicretail",
        "name": "NordicRetail Azure Modernization",
        "segment": "Retail Cloud",
        "budget_type": "monetary",
        "contract_type": "fixed_fee",
        "monthly_budget": 31000.0,
        "fixed_fee_revenue": null,
        "fixed_fee_hours": null,
        "tm_budget": null,
        "tm_budget_type": "monetary",
        "senior_bill_rate": null,
        "regular_bill_rate": null,
        "complexity_tier": 2,
        "complexity_factors": {
          "technical_difficulty": 2.3,
          "scope_uncertainty": 2.5,
          "stakeholder_overhead": 2.9,
          "sla_criticality": 2.4
        },
        "is_ongoing": false,
        "start_month": 2,
        "end_month": 6,
        "ramp_months": 1,
        "priority": 2.2,
        "min_senior_share_override": null,
        "max_senior_share_override": null,
        "preferred_team_id": "team-azure",
        "required_skills": [
          "AWS",
          "Azure",
          "Google Cloud",
          "Kubernetes"
        ],
        "required_skill_weights": {
          "AWS": 1.5,
          "Azure": 4.5,
          "Google Cloud": 1.5,
          "Kubernetes": 3.0
        },
        "mandatory_member_ids": [
          "emp-veera"
        ],
        "active": true
      },
      {
        "id": "cust-forestgrid",
        "name": "ForestGrid Multi-Cloud Governance",
        "segment": "CleanTech Cloud",
        "budget_type": "hours",
        "contract_type": "retainer",
        "monthly_budget": 180.0,
        "fixed_fee_revenue": null,
        "fixed_fee_hours": null,
        "tm_budget": null,
        "tm_budget_type": "monetary",
        "senior_bill_rate": null,
        "regular_bill_rate": null,
        "complexity_tier": 2,
        "complexity_factors": {
          "technical_difficulty": 2.2,
          "scope_uncertainty": 2.0,
          "stakeholder_overhead": 2.4,
          "sla_criticality": 2.2
        },
        "is_ongoing": true,
        "start_month": 1,
        "end_month": 12,
        "ramp_months": 0,
        "priority": 1.8,
        "min_senior_share_override": null,
        "max_senior_share_override": null,
        "preferred_team_id": "team-cloud",
        "required_skills": [
          "AWS",
          "Azure",
          "Google Cloud",
          "Kubernetes"
        ],
        "required_skill_weights": {
          "AWS": 4.0,
          "Azure": 3.0,
          "Google Cloud": 3.0,
          "Kubernetes": 3.0
        },
        "mandatory_member_ids": [],
        "active": true
      },
      {
        "id": "cust-metrocloud",
        "name": "MetroCloud Managed Kubernetes",
        "segment": "Public Sector Cloud",
        "budget_type": "monetary",
        "contract_type": "retainer",
        "monthly_budget": 16500.0,
        "fixed_fee_revenue": null,
        "fixed_fee_hours": null,
        "tm_budget": null,
        "tm_budget_type": "monetary",
        "senior_bill_rate": null,
        "regular_bill_rate": null,
        "complexity_tier": 1,
        "complexity_factors": {
          "technical_difficulty": 1.4,
          "scope_uncertainty": 1.5,
          "stakeholder_overhead": 2.2,
          "sla_criticality": 2.0
        },
        "is_ongoing": true,
        "start_month": 1,
        "end_month": 12,
        "ramp_months": 0,
        "priority": 1.5,
        "min_senior_share_override": null,
        "max_senior_share_override": null,
        "preferred_team_id": "team-k8s",
        "required_skills": [
          "AWS",
          "Azure",
          "Google Cloud",
          "Kubernetes"
        ],
        "required_skill_weights": {
          "AWS": 2.0,
          "Azure": 2.0,
          "Google Cloud": 3.5,
          "Kubernetes": 4.5
        },
        "mandatory_member_ids": [],
        "active": true
      },
      {
        "id": "cust-fintech-launch",
        "name": "VeloPay PCI-DSS AWS Launch (Q2)",
        "segment": "FinTech Cloud",
        "budget_type": "monetary",
        "contract_type": "fixed_fee",
        "monthly_budget": 42000.0,
        "fixed_fee_revenue": null,
        "fixed_fee_hours": null,
        "tm_budget": null,
        "tm_budget_type": "monetary",
        "senior_bill_rate": 172.0,
        "regular_bill_rate": 122.0,
        "complexity_tier": 5,
        "complexity_factors": {
          "technical_difficulty": 4.7,
          "scope_uncertainty": 4.6,
          "stakeholder_overhead": 4.0,
          "sla_criticality": 4.9
        },
        "is_ongoing": false,
        "start_month": 3,
        "end_month": 6,
        "ramp_months": 1,
        "priority": 4.2,
        "min_senior_share_override": null,
        "max_senior_share_override": null,
        "preferred_team_id": "team-cloud",
        "required_skills": [
          "AWS",
          "Azure",
          "Google Cloud",
          "Kubernetes"
        ],
        "required_skill_weights": {
          "AWS": 5.0,
          "Azure": 2.0,
          "Google Cloud": 2.0,
          "Kubernetes": 4.5
        },
        "mandatory_member_ids": [
          "emp-mikko"
        ],
        "active": true
      }
    ],
    "roster": [
      {
        "id": "emp-mikko",
        "name": "Mikko Korhonen",
        "role": "senior",
        "team_id": "team-cloud",
        "fte": 1.0,
        "skills": [
          "AWS",
          "Azure",
          "Google Cloud",
          "Kubernetes"
        ],
        "skill_weights": {
          "AWS": 5.0,
          "Azure": 3.5,
          "Google Cloud": 3.5,
          "Kubernetes": 4.5
        },
        "max_concurrent_accounts": 3,
        "pto_pct_override": null,
        "active": true
      },
      {
        "id": "emp-anna",
        "name": "Anna Lindqvist",
        "role": "senior",
        "team_id": "team-cloud",
        "fte": 1.0,
        "skills": [
          "AWS",
          "Azure",
          "Google Cloud",
          "Kubernetes"
        ],
        "skill_weights": {
          "AWS": 5.0,
          "Azure": 3.0,
          "Google Cloud": 3.0,
          "Kubernetes": 4.0
        },
        "max_concurrent_accounts": 3,
        "pto_pct_override": null,
        "active": true
      },
      {
        "id": "emp-sami",
        "name": "Sami Virtanen",
        "role": "senior",
        "team_id": "team-k8s",
        "fte": 1.0,
        "skills": [
          "AWS",
          "Azure",
          "Google Cloud",
          "Kubernetes"
        ],
        "skill_weights": {
          "AWS": 4.0,
          "Azure": 3.0,
          "Google Cloud": 5.0,
          "Kubernetes": 5.0
        },
        "max_concurrent_accounts": 3,
        "pto_pct_override": null,
        "active": true
      },
      {
        "id": "emp-elena",
        "name": "Elena M\u00e4kinen",
        "role": "senior",
        "team_id": "team-k8s",
        "fte": 0.8,
        "skills": [
          "AWS",
          "Azure",
          "Google Cloud",
          "Kubernetes"
        ],
        "skill_weights": {
          "AWS": 3.5,
          "Azure": 4.5,
          "Google Cloud": 4.0,
          "Kubernetes": 5.0
        },
        "max_concurrent_accounts": 2,
        "pto_pct_override": null,
        "active": true
      },
      {
        "id": "emp-tuomas",
        "name": "Tuomas Heikkinen",
        "role": "senior",
        "team_id": "team-azure",
        "fte": 1.0,
        "skills": [
          "AWS",
          "Azure",
          "Google Cloud",
          "Kubernetes"
        ],
        "skill_weights": {
          "AWS": 3.0,
          "Azure": 5.0,
          "Google Cloud": 2.5,
          "Kubernetes": 4.0
        },
        "max_concurrent_accounts": 3,
        "pto_pct_override": null,
        "active": true
      },
      {
        "id": "emp-laura",
        "name": "Laura Nieminen",
        "role": "regular",
        "team_id": "team-cloud",
        "fte": 1.0,
        "skills": [
          "AWS",
          "Azure",
          "Google Cloud",
          "Kubernetes"
        ],
        "skill_weights": {
          "AWS": 4.5,
          "Azure": 2.5,
          "Google Cloud": 3.0,
          "Kubernetes": 3.5
        },
        "max_concurrent_accounts": 3,
        "pto_pct_override": null,
        "active": true
      },
      {
        "id": "emp-jesse",
        "name": "Jesse Laine",
        "role": "regular",
        "team_id": "team-cloud",
        "fte": 1.0,
        "skills": [
          "AWS",
          "Azure",
          "Google Cloud",
          "Kubernetes"
        ],
        "skill_weights": {
          "AWS": 4.0,
          "Azure": 3.0,
          "Google Cloud": 2.5,
          "Kubernetes": 3.5
        },
        "max_concurrent_accounts": 3,
        "pto_pct_override": null,
        "active": true
      },
      {
        "id": "emp-noora",
        "name": "Noora Koskinen",
        "role": "regular",
        "team_id": "team-cloud",
        "fte": 1.0,
        "skills": [
          "AWS",
          "Azure",
          "Google Cloud",
          "Kubernetes"
        ],
        "skill_weights": {
          "AWS": 4.0,
          "Azure": 2.5,
          "Google Cloud": 3.5,
          "Kubernetes": 3.5
        },
        "max_concurrent_accounts": 2,
        "pto_pct_override": null,
        "active": true
      },
      {
        "id": "emp-otso",
        "name": "Otso J\u00e4rvinen",
        "role": "regular",
        "team_id": "team-k8s",
        "fte": 1.0,
        "skills": [
          "AWS",
          "Azure",
          "Google Cloud",
          "Kubernetes"
        ],
        "skill_weights": {
          "AWS": 3.5,
          "Azure": 2.5,
          "Google Cloud": 4.5,
          "Kubernetes": 4.5
        },
        "max_concurrent_accounts": 3,
        "pto_pct_override": null,
        "active": true
      },
      {
        "id": "emp-sofia",
        "name": "Sofia H\u00e4m\u00e4l\u00e4inen",
        "role": "regular",
        "team_id": "team-k8s",
        "fte": 1.0,
        "skills": [
          "AWS",
          "Azure",
          "Google Cloud",
          "Kubernetes"
        ],
        "skill_weights": {
          "AWS": 3.0,
          "Azure": 3.0,
          "Google Cloud": 4.0,
          "Kubernetes": 4.5
        },
        "max_concurrent_accounts": 3,
        "pto_pct_override": null,
        "active": true
      },
      {
        "id": "emp-kalle",
        "name": "Kalle Lehtonen",
        "role": "regular",
        "team_id": "team-k8s",
        "fte": 0.8,
        "skills": [
          "AWS",
          "Azure",
          "Google Cloud",
          "Kubernetes"
        ],
        "skill_weights": {
          "AWS": 3.0,
          "Azure": 4.0,
          "Google Cloud": 3.5,
          "Kubernetes": 4.0
        },
        "max_concurrent_accounts": 2,
        "pto_pct_override": null,
        "active": true
      },
      {
        "id": "emp-veera",
        "name": "Veera Salonen",
        "role": "regular",
        "team_id": "team-azure",
        "fte": 1.0,
        "skills": [
          "AWS",
          "Azure",
          "Google Cloud",
          "Kubernetes"
        ],
        "skill_weights": {
          "AWS": 2.5,
          "Azure": 4.5,
          "Google Cloud": 2.0,
          "Kubernetes": 3.5
        },
        "max_concurrent_accounts": 3,
        "pto_pct_override": null,
        "active": true
      },
      {
        "id": "emp-markus",
        "name": "Markus Rantanen",
        "role": "regular",
        "team_id": "team-azure",
        "fte": 1.0,
        "skills": [
          "AWS",
          "Azure",
          "Google Cloud",
          "Kubernetes"
        ],
        "skill_weights": {
          "AWS": 3.0,
          "Azure": 4.5,
          "Google Cloud": 2.5,
          "Kubernetes": 4.0
        },
        "max_concurrent_accounts": 3,
        "pto_pct_override": null,
        "active": true
      },
      {
        "id": "emp-iida",
        "name": "Iida Hakala",
        "role": "regular",
        "team_id": "team-azure",
        "fte": 1.0,
        "skills": [
          "AWS",
          "Azure",
          "Google Cloud",
          "Kubernetes"
        ],
        "skill_weights": {
          "AWS": 2.5,
          "Azure": 4.0,
          "Google Cloud": 3.0,
          "Kubernetes": 3.5
        },
        "max_concurrent_accounts": 3,
        "pto_pct_override": null,
        "active": true
      }
    ],
    "parameters": {
      "preset": "balanced",
      "base_senior_share_tier1": 0.12,
      "max_senior_share_tier5": 0.68,
      "senior_complexity_exponent": 1.35,
      "regular_complexity_drag": 0.28,
      "mentoring_overhead_factor": 0.22,
      "context_switch_penalty": 0.075,
      "arrival_cv_squared": 0.85,
      "base_service_cv_squared": 0.5,
      "sla_wait_threshold_ratio": 0.35,
      "rework_amplification": 0.14,
      "mc_trials": 2000,
      "mc_portfolio_correlation": 0.3,
      "mc_base_volatility": 0.08,
      "mc_complexity_volatility": 0.24,
      "chance_constraint_confidence": 0.9,
      "random_seed": 42,
      "dro_wasserstein_radius": 0.12,
      "dro_covariance_inflation": 1.2,
      "dro_shortfall_penalty_mult": 2.2,
      "contractor_rate_multiplier": 1.45,
      "unserved_penalty_multiplier": 1.8,
      "senior_flex_band": 0.12,
      "pareto_grid_points": 28
    },
    "created_at": null,
    "updated_at": null
  },
  {
    "id": "scen-managed-platforms",
    "name": "Enterprise Cloud SRE & Managed Platforms (12m)",
    "description": "12-month managed cloud SRE portfolio demonstrating Kingman congestion risk when SLA-critical cloud retainers cluster.",
    "currency": "EUR",
    "horizon_months": 12,
    "calculation_mode": "demand_driven",
    "workforce": {
      "senior": {
        "fte_count": 3.5,
        "monthly_fte_overrides": {},
        "nominal_hours_per_month": 157.5,
        "pto_holiday_pct": 0.13,
        "internal_admin_pct": 0.09,
        "target_utilization": 0.75,
        "max_utilization": 0.9,
        "bill_rate": 162.0,
        "cost_rate": 90.0
      },
      "regular": {
        "fte_count": 6.0,
        "monthly_fte_overrides": {},
        "nominal_hours_per_month": 157.5,
        "pto_holiday_pct": 0.13,
        "internal_admin_pct": 0.07,
        "target_utilization": 0.8,
        "max_utilization": 0.92,
        "bill_rate": 108.0,
        "cost_rate": 56.0
      }
    },
    "teams": [
      {
        "id": "team-sre-alpha",
        "name": "Cloud SRE Tier-1 Mission Critical",
        "description": "24/7 high-availability Kubernetes & multi-cloud operations",
        "color": "#0F6E6E",
        "target_senior_ratio": 0.45,
        "target_skill_weights": {
          "AWS": 4.5,
          "Azure": 4.0,
          "Google Cloud": 3.5,
          "Kubernetes": 5.0
        }
      },
      {
        "id": "team-sre-beta",
        "name": "Multi-Cloud Landing Zone Ops",
        "description": "Enterprise AWS, Azure, and Google Cloud landing zones & DR",
        "color": "#2E5A88",
        "target_senior_ratio": 0.3,
        "target_skill_weights": {
          "AWS": 4.0,
          "Azure": 4.5,
          "Google Cloud": 3.5,
          "Kubernetes": 4.0
        }
      }
    ],
    "customerships": [
      {
        "id": "cust-mp-1",
        "name": "EuroRail Sovereign Cloud",
        "segment": "Critical Cloud Infra",
        "budget_type": "monetary",
        "contract_type": "retainer",
        "monthly_budget": 42000.0,
        "fixed_fee_revenue": null,
        "fixed_fee_hours": null,
        "tm_budget": null,
        "tm_budget_type": "monetary",
        "senior_bill_rate": null,
        "regular_bill_rate": null,
        "complexity_tier": 5,
        "complexity_factors": {
          "technical_difficulty": 5.0,
          "scope_uncertainty": 5.0,
          "stakeholder_overhead": 5.0,
          "sla_criticality": 5.0
        },
        "is_ongoing": true,
        "start_month": 1,
        "end_month": 12,
        "ramp_months": 0,
        "priority": 4.8,
        "min_senior_share_override": null,
        "max_senior_share_override": null,
        "preferred_team_id": "team-sre-alpha",
        "required_skills": [
          "AWS",
          "Azure",
          "Google Cloud",
          "Kubernetes"
        ],
        "required_skill_weights": {
          "AWS": 4.5,
          "Azure": 3.5,
          "Google Cloud": 3.5,
          "Kubernetes": 5.0
        },
        "mandatory_member_ids": [
          "emp-m1"
        ],
        "active": true
      },
      {
        "id": "cust-mp-2",
        "name": "ScanInsure Multi-Cloud Security",
        "segment": "Regulated Cloud",
        "budget_type": "monetary",
        "contract_type": "retainer",
        "monthly_budget": 34000.0,
        "fixed_fee_revenue": null,
        "fixed_fee_hours": null,
        "tm_budget": null,
        "tm_budget_type": "monetary",
        "senior_bill_rate": null,
        "regular_bill_rate": null,
        "complexity_tier": 4,
        "complexity_factors": {
          "technical_difficulty": 4.0,
          "scope_uncertainty": 4.0,
          "stakeholder_overhead": 4.0,
          "sla_criticality": 4.0
        },
        "is_ongoing": true,
        "start_month": 1,
        "end_month": 12,
        "ramp_months": 0,
        "priority": 4.0,
        "min_senior_share_override": null,
        "max_senior_share_override": null,
        "preferred_team_id": "team-sre-alpha",
        "required_skills": [
          "AWS",
          "Azure",
          "Google Cloud",
          "Kubernetes"
        ],
        "required_skill_weights": {
          "AWS": 5.0,
          "Azure": 4.0,
          "Google Cloud": 2.5,
          "Kubernetes": 4.5
        },
        "mandatory_member_ids": [
          "emp-m2"
        ],
        "active": true
      },
      {
        "id": "cust-mp-3",
        "name": "PortHub Azure Landing Zone",
        "segment": "Cloud Networking",
        "budget_type": "hours",
        "contract_type": "retainer",
        "monthly_budget": 240.0,
        "fixed_fee_revenue": null,
        "fixed_fee_hours": null,
        "tm_budget": null,
        "tm_budget_type": "monetary",
        "senior_bill_rate": null,
        "regular_bill_rate": null,
        "complexity_tier": 3,
        "complexity_factors": {
          "technical_difficulty": 3.0,
          "scope_uncertainty": 3.0,
          "stakeholder_overhead": 3.0,
          "sla_criticality": 3.0
        },
        "is_ongoing": true,
        "start_month": 1,
        "end_month": 12,
        "ramp_months": 0,
        "priority": 3.0,
        "min_senior_share_override": null,
        "max_senior_share_override": null,
        "preferred_team_id": "team-sre-beta",
        "required_skills": [
          "AWS",
          "Azure",
          "Google Cloud",
          "Kubernetes"
        ],
        "required_skill_weights": {
          "AWS": 2.5,
          "Azure": 5.0,
          "Google Cloud": 2.0,
          "Kubernetes": 3.5
        },
        "mandatory_member_ids": [
          "emp-m3"
        ],
        "active": true
      },
      {
        "id": "cust-mp-4",
        "name": "MediCloud Active-Active DR",
        "segment": "Cloud Resilience",
        "budget_type": "monetary",
        "contract_type": "retainer",
        "monthly_budget": 26000.0,
        "fixed_fee_revenue": null,
        "fixed_fee_hours": null,
        "tm_budget": null,
        "tm_budget_type": "monetary",
        "senior_bill_rate": null,
        "regular_bill_rate": null,
        "complexity_tier": 3,
        "complexity_factors": {
          "technical_difficulty": 3.0,
          "scope_uncertainty": 3.0,
          "stakeholder_overhead": 3.0,
          "sla_criticality": 3.0
        },
        "is_ongoing": false,
        "start_month": 4,
        "end_month": 10,
        "ramp_months": 1,
        "priority": 3.2,
        "min_senior_share_override": null,
        "max_senior_share_override": null,
        "preferred_team_id": "team-sre-beta",
        "required_skills": [
          "AWS",
          "Azure",
          "Google Cloud",
          "Kubernetes"
        ],
        "required_skill_weights": {
          "AWS": 4.0,
          "Azure": 4.0,
          "Google Cloud": 3.0,
          "Kubernetes": 4.0
        },
        "mandatory_member_ids": [],
        "active": true
      },
      {
        "id": "cust-mp-5",
        "name": "GreenPower Google Cloud Ops",
        "segment": "Cloud Monitoring",
        "budget_type": "monetary",
        "contract_type": "retainer",
        "monthly_budget": 19000.0,
        "fixed_fee_revenue": null,
        "fixed_fee_hours": null,
        "tm_budget": null,
        "tm_budget_type": "monetary",
        "senior_bill_rate": null,
        "regular_bill_rate": null,
        "complexity_tier": 2,
        "complexity_factors": {
          "technical_difficulty": 2.0,
          "scope_uncertainty": 2.0,
          "stakeholder_overhead": 2.0,
          "sla_criticality": 2.0
        },
        "is_ongoing": true,
        "start_month": 1,
        "end_month": 12,
        "ramp_months": 0,
        "priority": 2.0,
        "min_senior_share_override": null,
        "max_senior_share_override": null,
        "preferred_team_id": "team-sre-beta",
        "required_skills": [
          "AWS",
          "Azure",
          "Google Cloud",
          "Kubernetes"
        ],
        "required_skill_weights": {
          "AWS": 2.0,
          "Azure": 2.0,
          "Google Cloud": 4.5,
          "Kubernetes": 4.0
        },
        "mandatory_member_ids": [],
        "active": true
      }
    ],
    "roster": [
      {
        "id": "emp-m1",
        "name": "Olli Kemppainen",
        "role": "senior",
        "team_id": "team-sre-alpha",
        "fte": 1.0,
        "skills": [
          "AWS",
          "Azure",
          "Google Cloud",
          "Kubernetes"
        ],
        "skill_weights": {
          "AWS": 4.5,
          "Azure": 3.5,
          "Google Cloud": 4.0,
          "Kubernetes": 5.0
        },
        "max_concurrent_accounts": 3,
        "pto_pct_override": null,
        "active": true
      },
      {
        "id": "emp-m2",
        "name": "Katja R\u00e4s\u00e4nen",
        "role": "senior",
        "team_id": "team-sre-alpha",
        "fte": 1.0,
        "skills": [
          "AWS",
          "Azure",
          "Google Cloud",
          "Kubernetes"
        ],
        "skill_weights": {
          "AWS": 5.0,
          "Azure": 4.0,
          "Google Cloud": 3.0,
          "Kubernetes": 4.5
        },
        "max_concurrent_accounts": 3,
        "pto_pct_override": null,
        "active": true
      },
      {
        "id": "emp-m3",
        "name": "Jari Salmi",
        "role": "senior",
        "team_id": "team-sre-beta",
        "fte": 1.0,
        "skills": [
          "AWS",
          "Azure",
          "Google Cloud",
          "Kubernetes"
        ],
        "skill_weights": {
          "AWS": 4.0,
          "Azure": 5.0,
          "Google Cloud": 3.5,
          "Kubernetes": 4.0
        },
        "max_concurrent_accounts": 3,
        "pto_pct_override": null,
        "active": true
      },
      {
        "id": "emp-m4",
        "name": "Riikka Tuominen",
        "role": "regular",
        "team_id": "team-sre-alpha",
        "fte": 1.0,
        "skills": [
          "AWS",
          "Azure",
          "Google Cloud",
          "Kubernetes"
        ],
        "skill_weights": {
          "AWS": 4.0,
          "Azure": 3.0,
          "Google Cloud": 3.5,
          "Kubernetes": 4.5
        },
        "max_concurrent_accounts": 3,
        "pto_pct_override": null,
        "active": true
      },
      {
        "id": "emp-m5",
        "name": "Antti Ahonen",
        "role": "regular",
        "team_id": "team-sre-alpha",
        "fte": 1.0,
        "skills": [
          "AWS",
          "Azure",
          "Google Cloud",
          "Kubernetes"
        ],
        "skill_weights": {
          "AWS": 4.0,
          "Azure": 3.5,
          "Google Cloud": 3.0,
          "Kubernetes": 4.0
        },
        "max_concurrent_accounts": 3,
        "pto_pct_override": null,
        "active": true
      },
      {
        "id": "emp-m6",
        "name": "Emilia Laitinen",
        "role": "regular",
        "team_id": "team-sre-beta",
        "fte": 1.0,
        "skills": [
          "AWS",
          "Azure",
          "Google Cloud",
          "Kubernetes"
        ],
        "skill_weights": {
          "AWS": 3.5,
          "Azure": 4.5,
          "Google Cloud": 3.0,
          "Kubernetes": 3.5
        },
        "max_concurrent_accounts": 4,
        "pto_pct_override": null,
        "active": true
      },
      {
        "id": "emp-m7",
        "name": "Petri Jokinen",
        "role": "regular",
        "team_id": "team-sre-beta",
        "fte": 1.0,
        "skills": [
          "AWS",
          "Azure",
          "Google Cloud",
          "Kubernetes"
        ],
        "skill_weights": {
          "AWS": 3.5,
          "Azure": 4.0,
          "Google Cloud": 3.5,
          "Kubernetes": 3.5
        },
        "max_concurrent_accounts": 4,
        "pto_pct_override": null,
        "active": true
      },
      {
        "id": "emp-m8",
        "name": "Hanna Ojala",
        "role": "regular",
        "team_id": "team-sre-beta",
        "fte": 1.0,
        "skills": [
          "AWS",
          "Azure",
          "Google Cloud",
          "Kubernetes"
        ],
        "skill_weights": {
          "AWS": 3.5,
          "Azure": 4.0,
          "Google Cloud": 4.0,
          "Kubernetes": 4.0
        },
        "max_concurrent_accounts": 3,
        "pto_pct_override": null,
        "active": true
      }
    ],
    "parameters": {
      "preset": "conservative",
      "base_senior_share_tier1": 0.18,
      "max_senior_share_tier5": 0.75,
      "senior_complexity_exponent": 1.2,
      "regular_complexity_drag": 0.34,
      "mentoring_overhead_factor": 0.28,
      "context_switch_penalty": 0.095,
      "arrival_cv_squared": 1.05,
      "base_service_cv_squared": 0.65,
      "sla_wait_threshold_ratio": 0.25,
      "rework_amplification": 0.18,
      "mc_trials": 2500,
      "mc_portfolio_correlation": 0.4,
      "mc_base_volatility": 0.1,
      "mc_complexity_volatility": 0.3,
      "chance_constraint_confidence": 0.95,
      "random_seed": 42,
      "dro_wasserstein_radius": 0.18,
      "dro_covariance_inflation": 1.35,
      "dro_shortfall_penalty_mult": 2.8,
      "contractor_rate_multiplier": 1.55,
      "unserved_penalty_multiplier": 2.2,
      "senior_flex_band": 0.08,
      "pareto_grid_points": 28
    },
    "created_at": null,
    "updated_at": null
  },
  {
    "id": "scen-cloud-migration",
    "name": "Cloud Migration & Modernization Wave (3m)",
    "description": "High-volatility Tier 4\u20135 datacenter exit & multi-cloud modernization engagements highlighting Senior bottlenecking and DRO buffers.",
    "currency": "EUR",
    "horizon_months": 3,
    "calculation_mode": "demand_driven",
    "workforce": {
      "senior": {
        "fte_count": 3.0,
        "monthly_fte_overrides": {},
        "nominal_hours_per_month": 160.0,
        "pto_holiday_pct": 0.1,
        "internal_admin_pct": 0.1,
        "target_utilization": 0.78,
        "max_utilization": 0.92,
        "bill_rate": 185.0,
        "cost_rate": 98.0
      },
      "regular": {
        "fte_count": 4.0,
        "monthly_fte_overrides": {},
        "nominal_hours_per_month": 160.0,
        "pto_holiday_pct": 0.1,
        "internal_admin_pct": 0.07,
        "target_utilization": 0.82,
        "max_utilization": 0.95,
        "bill_rate": 130.0,
        "cost_rate": 64.0
      }
    },
    "teams": [
      {
        "id": "team-mig-arch",
        "name": "Cloud Migration Architecture",
        "description": "Google Cloud, AWS, and Azure landing zones and datacenter exits",
        "color": "#0F6E6E",
        "target_senior_ratio": 0.5,
        "target_skill_weights": {
          "AWS": 4.5,
          "Azure": 4.0,
          "Google Cloud": 5.0,
          "Kubernetes": 4.0
        }
      },
      {
        "id": "team-mig-devops",
        "name": "Cloud-Native Modernization",
        "description": "Kubernetes containerization and multi-cloud app modernization",
        "color": "#B86B1A",
        "target_senior_ratio": 0.35,
        "target_skill_weights": {
          "AWS": 4.0,
          "Azure": 4.0,
          "Google Cloud": 4.0,
          "Kubernetes": 5.0
        }
      }
    ],
    "customerships": [
      {
        "id": "cust-cm-1",
        "name": "BioCloud Regulated GCP Landing Zone",
        "segment": "Life Sciences Cloud",
        "budget_type": "monetary",
        "contract_type": "retainer",
        "monthly_budget": 54000.0,
        "fixed_fee_revenue": null,
        "fixed_fee_hours": null,
        "tm_budget": null,
        "tm_budget_type": "monetary",
        "senior_bill_rate": null,
        "regular_bill_rate": null,
        "complexity_tier": 5,
        "complexity_factors": {
          "technical_difficulty": 5.0,
          "scope_uncertainty": 5.0,
          "stakeholder_overhead": 5.0,
          "sla_criticality": 5.0
        },
        "is_ongoing": true,
        "start_month": 1,
        "end_month": 12,
        "ramp_months": 0,
        "priority": 4.8,
        "min_senior_share_override": null,
        "max_senior_share_override": null,
        "preferred_team_id": "team-mig-arch",
        "required_skills": [
          "AWS",
          "Azure",
          "Google Cloud",
          "Kubernetes"
        ],
        "required_skill_weights": {
          "AWS": 2.0,
          "Azure": 2.0,
          "Google Cloud": 5.0,
          "Kubernetes": 4.5
        },
        "mandatory_member_ids": [
          "emp-a1"
        ],
        "active": true
      },
      {
        "id": "cust-cm-2",
        "name": "LexNordic Kubernetes Modernization",
        "segment": "Cloud Modernization",
        "budget_type": "monetary",
        "contract_type": "retainer",
        "monthly_budget": 38000.0,
        "fixed_fee_revenue": null,
        "fixed_fee_hours": null,
        "tm_budget": null,
        "tm_budget_type": "monetary",
        "senior_bill_rate": null,
        "regular_bill_rate": null,
        "complexity_tier": 4,
        "complexity_factors": {
          "technical_difficulty": 4.0,
          "scope_uncertainty": 4.0,
          "stakeholder_overhead": 4.0,
          "sla_criticality": 4.0
        },
        "is_ongoing": true,
        "start_month": 1,
        "end_month": 12,
        "ramp_months": 0,
        "priority": 4.0,
        "min_senior_share_override": null,
        "max_senior_share_override": null,
        "preferred_team_id": "team-mig-devops",
        "required_skills": [
          "AWS",
          "Azure",
          "Google Cloud",
          "Kubernetes"
        ],
        "required_skill_weights": {
          "AWS": 3.5,
          "Azure": 4.0,
          "Google Cloud": 3.0,
          "Kubernetes": 5.0
        },
        "mandatory_member_ids": [
          "emp-a3"
        ],
        "active": true
      },
      {
        "id": "cust-cm-3",
        "name": "AutoInsure AWS Datacenter Exit",
        "segment": "Cloud Migration",
        "budget_type": "hours",
        "contract_type": "retainer",
        "monthly_budget": 220.0,
        "fixed_fee_revenue": null,
        "fixed_fee_hours": null,
        "tm_budget": null,
        "tm_budget_type": "monetary",
        "senior_bill_rate": null,
        "regular_bill_rate": null,
        "complexity_tier": 4,
        "complexity_factors": {
          "technical_difficulty": 4.0,
          "scope_uncertainty": 4.0,
          "stakeholder_overhead": 4.0,
          "sla_criticality": 4.0
        },
        "is_ongoing": true,
        "start_month": 1,
        "end_month": 12,
        "ramp_months": 0,
        "priority": 3.5,
        "min_senior_share_override": null,
        "max_senior_share_override": null,
        "preferred_team_id": "team-mig-arch",
        "required_skills": [
          "AWS",
          "Azure",
          "Google Cloud",
          "Kubernetes"
        ],
        "required_skill_weights": {
          "AWS": 5.0,
          "Azure": 2.5,
          "Google Cloud": 2.0,
          "Kubernetes": 4.0
        },
        "mandatory_member_ids": [
          "emp-a2"
        ],
        "active": true
      }
    ],
    "roster": [
      {
        "id": "emp-a1",
        "name": "Aino Kivel\u00e4",
        "role": "senior",
        "team_id": "team-mig-arch",
        "fte": 1.0,
        "skills": [
          "AWS",
          "Azure",
          "Google Cloud",
          "Kubernetes"
        ],
        "skill_weights": {
          "AWS": 4.5,
          "Azure": 3.5,
          "Google Cloud": 5.0,
          "Kubernetes": 4.0
        },
        "max_concurrent_accounts": 3,
        "pto_pct_override": null,
        "active": true
      },
      {
        "id": "emp-a2",
        "name": "Henri Nyman",
        "role": "senior",
        "team_id": "team-mig-arch",
        "fte": 1.0,
        "skills": [
          "AWS",
          "Azure",
          "Google Cloud",
          "Kubernetes"
        ],
        "skill_weights": {
          "AWS": 5.0,
          "Azure": 4.0,
          "Google Cloud": 4.0,
          "Kubernetes": 4.5
        },
        "max_concurrent_accounts": 3,
        "pto_pct_override": null,
        "active": true
      },
      {
        "id": "emp-a3",
        "name": "Sanna Peltonen",
        "role": "senior",
        "team_id": "team-mig-devops",
        "fte": 1.0,
        "skills": [
          "AWS",
          "Azure",
          "Google Cloud",
          "Kubernetes"
        ],
        "skill_weights": {
          "AWS": 4.0,
          "Azure": 4.0,
          "Google Cloud": 4.0,
          "Kubernetes": 5.0
        },
        "max_concurrent_accounts": 3,
        "pto_pct_override": null,
        "active": true
      },
      {
        "id": "emp-a4",
        "name": "Lukas Berg",
        "role": "regular",
        "team_id": "team-mig-arch",
        "fte": 1.0,
        "skills": [
          "AWS",
          "Azure",
          "Google Cloud",
          "Kubernetes"
        ],
        "skill_weights": {
          "AWS": 4.0,
          "Azure": 3.5,
          "Google Cloud": 4.5,
          "Kubernetes": 3.5
        },
        "max_concurrent_accounts": 3,
        "pto_pct_override": null,
        "active": true
      },
      {
        "id": "emp-a5",
        "name": "Milla Rinne",
        "role": "regular",
        "team_id": "team-mig-devops",
        "fte": 1.0,
        "skills": [
          "AWS",
          "Azure",
          "Google Cloud",
          "Kubernetes"
        ],
        "skill_weights": {
          "AWS": 3.5,
          "Azure": 4.0,
          "Google Cloud": 3.5,
          "Kubernetes": 4.5
        },
        "max_concurrent_accounts": 3,
        "pto_pct_override": null,
        "active": true
      },
      {
        "id": "emp-a6",
        "name": "Eero Koskela",
        "role": "regular",
        "team_id": "team-mig-devops",
        "fte": 1.0,
        "skills": [
          "AWS",
          "Azure",
          "Google Cloud",
          "Kubernetes"
        ],
        "skill_weights": {
          "AWS": 4.0,
          "Azure": 3.5,
          "Google Cloud": 3.5,
          "Kubernetes": 4.5
        },
        "max_concurrent_accounts": 3,
        "pto_pct_override": null,
        "active": true
      }
    ],
    "parameters": {
      "preset": "balanced",
      "base_senior_share_tier1": 0.12,
      "max_senior_share_tier5": 0.68,
      "senior_complexity_exponent": 1.35,
      "regular_complexity_drag": 0.28,
      "mentoring_overhead_factor": 0.22,
      "context_switch_penalty": 0.075,
      "arrival_cv_squared": 0.85,
      "base_service_cv_squared": 0.5,
      "sla_wait_threshold_ratio": 0.35,
      "rework_amplification": 0.14,
      "mc_trials": 2000,
      "mc_portfolio_correlation": 0.3,
      "mc_base_volatility": 0.08,
      "mc_complexity_volatility": 0.24,
      "chance_constraint_confidence": 0.9,
      "random_seed": 42,
      "dro_wasserstein_radius": 0.12,
      "dro_covariance_inflation": 1.2,
      "dro_shortfall_penalty_mult": 2.2,
      "contractor_rate_multiplier": 1.45,
      "unserved_penalty_multiplier": 1.8,
      "senior_flex_band": 0.12,
      "pareto_grid_points": 28
    },
    "created_at": null,
    "updated_at": null
  }
];
  return raw.map((s) => ({ ...s, created_at: now, updated_at: now }));
}

export function getMethodologyDocs(): MethodologyDoc[] {
  return [
    {
      model_id: 'deterministic',
      name: '1. Deterministic Baseline & Cognitive Overhead',
      category: 'Analytical Benchmark',
      summary: "Maps complexity sub-factors into Senior/Regular hour splits, adds Brooks' Law mentoring load on Seniors, and models Weinberg multi-account context-switching friction.",
      equations: [
        'p_S(i) = p_min + (p_max - p_min) * (0.65*d_i + 0.20*s_i + 0.15*u_i)^gamma',
        'H_mentor(i) = H_R(i) * m * (0.20 + 0.60*d_i + 0.20*u_i)',
        'U_eff = (H_billable + H_mentoring + H_context_switch) / H_available',
      ],
      citations: [
        'Brooks, F. P. (1975). The Mythical Man-Month.',
        'Weinberg, G. M. (1992). Quality Software Management: Systems Thinking.',
      ],
      key_parameters: ['mentoring_overhead_factor', 'context_switch_penalty', 'max_senior_share_tier5'],
    },
    {
      model_id: 'milp',
      name: '2. Mathematical Optimization (LP / MILP)',
      category: 'Exact Operations Research',
      summary: 'Optimizes Senior/Regular mix across accounts within complexity-driven seniority bounds to maximize margin and minimize overflow/unserved demand.',
      equations: [
        'min sum_t [ c_S*h_S_extra + c_R*h_R_extra + c_unserved*u(i,t) ] - margin',
        's.t. p_min(i) <= s(i,t) / (s(i,t) + r(i,t)) <= p_max(i)',
      ],
      citations: [
        'Huangfu, Q., & Hall, J. A. J. (2018). HiGHS Parallel Revised Simplex.',
        'Ernst, A. T. et al. (2004). Staff scheduling and rostering review. EJOR.',
      ],
      key_parameters: ['senior_flex_band', 'contractor_rate_multiplier'],
    },
    {
      model_id: 'queueing',
      name: '3. Queueing & Congestion (Kingman VUT / Erlang-C)',
      category: 'Stochastic Service Operations',
      summary: 'Captures the non-linear hockey-stick rise in queue wait time, rework, and SLA breach probability as utilization approaches 100%.',
      equations: [
        'W_q / tau ≈ [P_C(c, c*rho) / (c*(1 - rho))] * ((c_a^2 + c_s^2) / 2)',
        'rho* = max rho s.t. (W_q / tau)(rho) <= SLA_threshold',
      ],
      citations: [
        'Kingman, J. F. C. (1961). The single server queue in heavy traffic.',
        'Whitt, W. (1993). Approximations for the GI/G/m queue.',
      ],
      key_parameters: ['arrival_cv_squared', 'base_service_cv_squared', 'sla_wait_threshold_ratio'],
    },
    {
      model_id: 'monte_carlo',
      name: '4. Stochastic Monte Carlo & Chance-Constrained',
      category: 'Risk-Aware Simulation',
      summary: 'Samples Cholesky-correlated lognormal effort shocks across cloud customerships to quantify P50/P80/P90/P95 FTE requirements and CVaR95 tail deficits.',
      equations: [
        'Z ~ N(0, Sigma),  M_i = exp(sigma_i * Z_i - 0.5 * sigma_i^2)',
        'CVaR_95 = E[ max(0, Load - C) | Load >= VaR_95 ]',
      ],
      citations: [
        'Rockafellar, R. T., & Uryasev, S. (2000). Optimization of Conditional Value-at-Risk.',
        'Charnes, A., & Cooper, W. W. (1959). Chance-Constrained Programming.',
      ],
      key_parameters: ['mc_trials', 'mc_portfolio_correlation', 'chance_constraint_confidence'],
    },
    {
      model_id: 'dro',
      name: '5. Distributionally Robust Optimization (DRO)',
      category: 'Modern Robust OR (2018–2026)',
      summary: 'Protects staffing plans against misestimated complexity distributions using Scarf/Delage-Ye moment bounds and Type-1 Wasserstein ambiguity balls.',
      equations: [
        'min_x sup_{Q in B_eps(P_hat)} E_Q[ c_staff*x + c_short*max(0, D - x) ]',
        'x* = mu + (sigma_inf / 2)*(sqrt(r) - 1/sqrt(r)) + eps*mu*sqrt(s/2)',
      ],
      citations: [
        'Mohajerin Esfahani, P., & Kuhn, D. (2018). Data-driven DRO using the Wasserstein metric.',
        'Delage, E., & Ye, Y. (2010). DRO under moment uncertainty. Operations Research.',
      ],
      key_parameters: ['dro_wasserstein_radius', 'dro_covariance_inflation'],
    },
    {
      model_id: 'pareto',
      name: '6. Multi-Objective Pareto Frontier Optimization',
      category: 'Multi-Criteria Decision Analysis',
      summary: 'Traces non-dominated staffing trade-offs across Gross Margin %, SLA Risk %, and Senior Effective Load to highlight the balanced knee-point optimum.',
      equations: [
        'max Margin(x),  min SLA_Risk(x),  min Peak_Senior_Eff(x)',
        'Knee = argmin || normalize(f(x)) - z_utopia ||_2',
      ],
      citations: [
        'Deb, K. et al. (2002). NSGA-II. IEEE Trans. Evolutionary Computation.',
        'Mavrotas, G. (2009). Augmented epsilon-constraint method.',
      ],
      key_parameters: ['pareto_grid_points', 'senior_flex_band'],
    },
  ];
}
