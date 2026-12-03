import React, { useState } from 'react';
import { ChevronDown, ChevronRight, Lock, Plus, Trash2, Upload } from 'lucide-react';
import {
  DEFAULT_SCENARIO_DEFAULTS,
  getCustomerTeamIds,
  type BudgetType,
  type ContractType,
  type Customership,
  type RolePoolConfig,
  type ScenarioConfig,
  type ScenarioDefaults,
} from '../types/models';
import { NumericInput, OptionalNumericInput } from './NumericInput';
import { HelpTip } from './HelpTip';

interface Props {
  scenario: ScenarioConfig;
  onChange: (next: ScenarioConfig) => void;
  onOpenImport?: () => void;
}

const DEFAULT_FACTORS = (tier: number) => ({
  technical_difficulty: tier,
  scope_uncertainty: tier,
  stakeholder_overhead: tier,
  sla_criticality: tier,
});

const CONTRACT_LABELS: Record<ContractType, string> = {
  retainer: 'Retainer',
  tm_cap: 'T&M Cap',
  fixed_fee: 'Fixed Fee',
  hybrid: 'Hybrid (Fixed + T&M)',
};

export const PortfolioWorkforceEditor: React.FC<Props> = ({ scenario, onChange, onOpenImport }) => {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [newSkillKey, setNewSkillKey] = useState('');
  const [newSkillWeight, setNewSkillWeight] = useState(4);

  const defs: ScenarioDefaults = { ...DEFAULT_SCENARIO_DEFAULTS, ...(scenario.defaults ?? {}) };

  const activeRosterSeniorFte = Number(
    scenario.roster
      .filter((m) => m.active && m.role === 'senior')
      .reduce((acc, m) => acc + m.fte, 0)
      .toFixed(2),
  );
  const activeRosterRegularFte = Number(
    scenario.roster
      .filter((m) => m.active && m.role === 'regular')
      .reduce((acc, m) => acc + m.fte, 0)
      .toFixed(2),
  );
  const rosterDiffersFromPools =
    scenario.roster.length > 0 &&
    (Math.abs(activeRosterSeniorFte - scenario.workforce.senior.fte_count) > 0.01 ||
      Math.abs(activeRosterRegularFte - scenario.workforce.regular.fte_count) > 0.01);

  const syncPoolsFromRoster = () => {
    onChange({
      ...scenario,
      workforce: {
        ...scenario.workforce,
        senior: {
          ...scenario.workforce.senior,
          fte_count: Math.max(0.5, activeRosterSeniorFte),
        },
        regular: {
          ...scenario.workforce.regular,
          fte_count: Math.max(0.5, activeRosterRegularFte),
        },
      },
    });
  };

  const updateDefaults = (patch: Partial<ScenarioDefaults>) => {
    onChange({
      ...scenario,
      defaults: { ...defs, ...patch },
    });
  };

  const applyMaxAccountsToAll = () => {
    onChange({
      ...scenario,
      roster: scenario.roster.map((m) => ({
        ...m,
        max_concurrent_accounts: defs.default_max_concurrent_accounts,
      })),
    });
  };

  const updateCustomership = (id: string, patch: Partial<Customership>) => {
    onChange({
      ...scenario,
      customerships: scenario.customerships.map((c) => (c.id === id ? { ...c, ...patch } : c)),
    });
  };

  const setResponsibleTeams = (c: Customership, nextIds: string[]) => {
    const dedup = Array.from(new Set(nextIds.filter(Boolean)));
    updateCustomership(c.id, {
      responsible_team_ids: dedup,
      preferred_team_id: dedup[0] ?? null,
    });
  };

  const toggleResponsibleTeam = (c: Customership, teamId: string) => {
    const cur = getCustomerTeamIds(c);
    const next = cur.includes(teamId) ? cur.filter((id) => id !== teamId) : [...cur, teamId];
    setResponsibleTeams(c, next);
  };

  const switchContractType = (c: Customership, nextType: ContractType) => {
    const sRate = c.senior_bill_rate ?? scenario.workforce.senior.bill_rate;
    const rRate = c.regular_bill_rate ?? scenario.workforce.regular.bill_rate;
    const approxBlended = 0.4 * sRate + 0.6 * rRate;
    const baseRev = c.budget_type === 'monetary' ? c.monthly_budget : c.monthly_budget * approxBlended;

    if (nextType === 'hybrid') {
      const ffRev = c.fixed_fee_revenue ?? Math.round((baseRev * 0.55) / 500) * 500;
      const ffHrs = c.fixed_fee_hours ?? Math.max(10, Math.round(ffRev / approxBlended));
      const tmBud = c.tm_budget ?? Math.round((baseRev * 0.45) / 500) * 500;
      updateCustomership(c.id, {
        contract_type: 'hybrid',
        fixed_fee_revenue: ffRev,
        fixed_fee_hours: ffHrs,
        tm_budget: tmBud,
        tm_budget_type: c.tm_budget_type ?? 'monetary',
      });
      setExpandedId(c.id);
    } else if (nextType === 'fixed_fee') {
      const ffRev = c.fixed_fee_revenue ?? Math.round(baseRev / 500) * 500;
      const ffHrs = c.fixed_fee_hours ?? Math.max(10, Math.round(ffRev / approxBlended));
      updateCustomership(c.id, {
        contract_type: 'fixed_fee',
        fixed_fee_revenue: ffRev,
        fixed_fee_hours: ffHrs,
      });
      setExpandedId(c.id);
    } else {
      updateCustomership(c.id, { contract_type: nextType });
    }
  };

  const addCustomership = () => {
    const approxBlended = 0.4 * scenario.workforce.senior.bill_rate + 0.6 * scenario.workforce.regular.bill_rate;
    const dSk = defs.default_skill_level;
    const isHybrid = defs.default_contract_type === 'hybrid';
    const isFixed = defs.default_contract_type === 'fixed_fee';
    const ffRev = isHybrid ? Math.round((defs.default_monthly_budget * 0.55) / 500) * 500 : isFixed ? defs.default_monthly_budget : null;
    const ffHrs = ffRev ? Math.max(10, Math.round(ffRev / approxBlended)) : null;
    const tmBud = isHybrid ? Math.round((defs.default_monthly_budget * 0.45) / 500) * 500 : null;
    const defaultTeamId = scenario.teams[0]?.id ?? null;

    const fresh: Customership = {
      id: `cust-${Math.random().toString(36).slice(2, 8)}`,
      name: `New Cloud Account ${scenario.customerships.length + 1}`,
      segment: 'Cloud Platform',
      budget_type: 'monetary',
      contract_type: defs.default_contract_type,
      monthly_budget: defs.default_monthly_budget,
      fixed_fee_revenue: ffRev,
      fixed_fee_hours: ffHrs,
      tm_budget: tmBud,
      tm_budget_type: 'monetary',
      complexity_tier: defs.default_complexity_tier,
      complexity_factors: DEFAULT_FACTORS(defs.default_complexity_tier),
      is_ongoing: true,
      start_month: 1,
      end_month: scenario.horizon_months,
      ramp_months: 0,
      priority: 2.5,
      preferred_team_id: defaultTeamId,
      responsible_team_ids: defaultTeamId ? [defaultTeamId] : [],
      required_skills: ['AWS', 'Azure', 'Google Cloud', 'Kubernetes'],
      required_skill_weights: { AWS: dSk, Azure: dSk, 'Google Cloud': dSk, Kubernetes: dSk },
      mandatory_member_ids: [],
      active: true,
    };
    onChange({ ...scenario, customerships: [...scenario.customerships, fresh] });
    setExpandedId(fresh.id);
  };

  const removeCustomership = (id: string) => {
    onChange({
      ...scenario,
      customerships: scenario.customerships.filter((c) => c.id !== id),
    });
  };

  const toggleMandatoryMember = (cust: Customership, memberId: string) => {
    const exists = cust.mandatory_member_ids.includes(memberId);
    const next = exists
      ? cust.mandatory_member_ids.filter((id) => id !== memberId)
      : [...cust.mandatory_member_ids, memberId];
    updateCustomership(cust.id, { mandatory_member_ids: next });
  };

  const updatePool = (role: 'senior' | 'regular', patch: Partial<RolePoolConfig>) => {
    onChange({
      ...scenario,
      workforce: {
        ...scenario.workforce,
        [role]: {
          ...scenario.workforce[role],
          ...patch,
        },
      },
    });
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      {/* Scenario & Workforce Supply Configuration */}
      <section className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title with-help">
              <span>Scenario settings and workforce capacity pools</span>
              <HelpTip
                title="How Senior and Regular pools work"
                summary="These two pools are your aggregate delivery engine; they drive all 6 portfolio models, utilization heatmaps, hiring gaps, and margins."
                bullets={[
                  { label: 'Pools vs. Named Roster', text: 'Pools set aggregate FTE, hours, and rates for portfolio forecasting. Named people in Teams & people inherit working-time rules from their pool, but editing pool FTE does not add/remove named people.' },
                  { label: 'Net available hours', text: 'FTE × Nominal h/mo × (1 − PTO % − Admin %). This is your real monthly delivery supply.' },
                  { label: 'Target vs. Max cap util %', text: 'Target Util % sets your healthy hiring benchmark; Max Cap Util % is the hard overload ceiling.' },
                  { label: 'Why Seniors & Regulars couple', text: 'High-complexity accounts pull Senior share up, AND every Regular hour adds Brooks’ Law mentoring/review load onto Seniors.' },
                ]}
                tip="If you edited individual people in Teams & people, click Sync FTE from roster to align pool headcounts."
              />
            </h2>
            <p className="panel-subtitle">
              Configure Senior and Regular FTE supply, working hours, PTO and admin deductions, utilization targets, and rate cards
            </p>
          </div>
          <div style={{ display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap' }}>
            {rosterDiffersFromPools && (
              <button
                type="button"
                className="btn btn-sm"
                style={{ height: 34 }}
                onClick={syncPoolsFromRoster}
                title={`Set pool FTE to match active named roster (${activeRosterSeniorFte} Senior / ${activeRosterRegularFte} Regular)`}
              >
                Sync FTE from roster ({activeRosterSeniorFte} S / {activeRosterRegularFte} R)
              </button>
            )}
            <div style={{ minWidth: 200, flex: '1 1 200px' }}>
              <span className="field-label">Scenario name</span>
              <input
                className="input"
                value={scenario.name}
                onChange={(e) => onChange({ ...scenario, name: e.target.value })}
                placeholder="Scenario name..."
              />
            </div>
            <div>
              <span className="field-label">Currency</span>
              <select
                className="select"
                style={{ width: 92 }}
                value={scenario.currency}
                onChange={(e) => onChange({ ...scenario, currency: e.target.value })}
              >
                <option value="EUR">EUR (€)</option>
                <option value="USD">USD ($)</option>
                <option value="GBP">GBP (£)</option>
                <option value="SEK">SEK</option>
                <option value="NOK">NOK</option>
              </select>
            </div>
            <div>
              <span className="field-label">Horizon (months)</span>
              <select
                className="select"
                style={{ width: 150 }}
                value={scenario.horizon_months}
                onChange={(e) => onChange({ ...scenario, horizon_months: Number(e.target.value) })}
              >
                <option value={1}>1 mo (steady-state)</option>
                <option value={3}>3 months (quarter)</option>
                <option value={6}>6 months (half-year)</option>
                <option value={12}>12 months (annual)</option>
              </select>
            </div>
          </div>
        </div>

        <div className="split-columns" style={{ paddingTop: 14, borderTop: '1px solid var(--border-subtle)' }}>
          {(['senior', 'regular'] as const).map((roleKey) => {
            const pool = scenario.workforce[roleKey];
            const isSenior = roleKey === 'senior';
            const netPct = Math.round((1 - pool.pto_holiday_pct - pool.internal_admin_pct) * 100);
            const availPerFte = Math.round(pool.nominal_hours_per_month * (1 - pool.pto_holiday_pct - pool.internal_admin_pct));
            return (
              <div key={roleKey}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
                  <h3 className="with-help" style={{ fontSize: 14.5, color: isSenior ? 'var(--accent-primary)' : 'var(--accent-blue)' }}>
                    <span>{isSenior ? 'Senior capacity pool' : 'Regular capacity pool'}</span>
                    <HelpTip
                      title={isSenior ? 'Senior capacity pool' : 'Regular capacity pool'}
                      summary={
                        isSenior
                          ? 'Seniors lead architecture, high-complexity delivery (Tier 4–5), critical SLAs, and review/mentor Regular engineers.'
                          : 'Regular engineers deliver the bulk of routine and moderate cloud operations (Tier 1–3) and scale your delivery leverage.'
                      }
                      bullets={[
                        { label: 'Headcount (FTE)', text: 'Lower FTE increases both utilization and context-switching overhead because each person covers more accounts.' },
                        { label: 'Bill & Cost rate', text: 'Default hourly rate for customers without custom rates, and fully loaded internal hourly cost for margin calculations.' },
                        {
                          label: isSenior ? 'Hidden mentoring load' : 'Complexity drag',
                          text: isSenior
                            ? 'Regular billable hours automatically add non-billable mentoring/review load onto Seniors.'
                            : 'High technical difficulty accounts add extra learning/rework overhead for Regulars.',
                        },
                      ]}
                    />
                  </h3>
                  <span className={isSenior ? 'badge badge-teal' : 'badge badge-blue'}>
                    Net avail {netPct}% ({availPerFte}h / FTE / mo)
                  </span>
                </div>
                <div className="pool-form-grid">
                  <div>
                    <label className="field-label">Headcount (FTE)</label>
                    <NumericInput
                      min={0.5}
                      max={5000}
                      value={pool.fte_count}
                      onChange={(val) => updatePool(roleKey, { fte_count: val })}
                    />
                  </div>
                  <div>
                    <label className="field-label">Nominal h / mo</label>
                    <NumericInput
                      min={40}
                      max={260}
                      value={pool.nominal_hours_per_month}
                      onChange={(val) => updatePool(roleKey, { nominal_hours_per_month: val })}
                    />
                  </div>
                  <div>
                    <label className="field-label">Bill rate ({scenario.currency}/h)</label>
                    <NumericInput
                      min={1}
                      value={pool.bill_rate}
                      onChange={(val) => updatePool(roleKey, { bill_rate: val })}
                    />
                  </div>
                  <div>
                    <label className="field-label">Cost rate ({scenario.currency}/h)</label>
                    <NumericInput
                      min={1}
                      value={pool.cost_rate}
                      onChange={(val) => updatePool(roleKey, { cost_rate: val })}
                    />
                  </div>
                  <div>
                    <label className="field-label">PTO / holiday %</label>
                    <NumericInput
                      min={0}
                      max={40}
                      integer
                      value={Math.round(pool.pto_holiday_pct * 100)}
                      onChange={(val) => updatePool(roleKey, { pto_holiday_pct: val / 100 })}
                    />
                  </div>
                  <div>
                    <label className="field-label">Internal admin %</label>
                    <NumericInput
                      min={0}
                      max={40}
                      integer
                      value={Math.round(pool.internal_admin_pct * 100)}
                      onChange={(val) => updatePool(roleKey, { internal_admin_pct: val / 100 })}
                    />
                  </div>
                  <div>
                    <label className="field-label">Target util %</label>
                    <NumericInput
                      min={40}
                      max={98}
                      integer
                      value={Math.round(pool.target_utilization * 100)}
                      onChange={(val) => updatePool(roleKey, { target_utilization: val / 100 })}
                    />
                  </div>
                  <div>
                    <label className="field-label">Max cap util %</label>
                    <NumericInput
                      min={50}
                      max={120}
                      integer
                      value={Math.round(pool.max_utilization * 100)}
                      onChange={(val) => updatePool(roleKey, { max_utilization: val / 100 })}
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* Scenario Defaults Strip */}
        <div className="sub-region" style={{ marginTop: 18 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
            <div>
              <h3 className="with-help" style={{ fontSize: 14, marginBottom: 2 }}>
                <span>Default values for new entries and blank CSV columns</span>
                <HelpTip
                  title="Scenario defaults"
                  summary="Saves time when building a plan from scratch or importing sparse spreadsheets where only names are filled in."
                  bullets={[
                    { label: 'Max accounts / person', text: 'Hard cap on how many concurrent customers the roster solver assigns to one engineer.' },
                    { label: 'Apply to all people', text: 'Bulk-updates every existing engineer in this scenario to the current default max accounts.' },
                    { label: 'CSV fallback', text: 'Any blank optional column in an uploaded CSV automatically inherits these defaults.' },
                  ]}
                />
              </h3>
              <div style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                Applied automatically when adding a customer, adding a person, or importing CSVs with blank optional cells
              </div>
            </div>
            {scenario.roster.length > 0 && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={applyMaxAccountsToAll}
                title="Update max concurrent accounts for all existing people in this scenario"
              >
                Apply max accounts ({defs.default_max_concurrent_accounts}) to all people
              </button>
            )}
          </div>
          <div className="form-grid">
            <div>
              <label className="field-label">Max accounts / person</label>
              <NumericInput
                min={1}
                max={10}
                integer
                value={defs.default_max_concurrent_accounts}
                onChange={(val) => updateDefaults({ default_max_concurrent_accounts: val })}
              />
            </div>
            <div>
              <label className="field-label">Default person FTE</label>
              <NumericInput
                min={0.2}
                max={1.0}
                value={defs.default_member_fte}
                onChange={(val) => updateDefaults({ default_member_fte: val })}
              />
            </div>
            <div>
              <label className="field-label">Default contract type</label>
              <select
                className="select"
                value={defs.default_contract_type}
                onChange={(e) => updateDefaults({ default_contract_type: e.target.value as ContractType })}
              >
                <option value="retainer">{CONTRACT_LABELS.retainer}</option>
                <option value="tm_cap">{CONTRACT_LABELS.tm_cap}</option>
                <option value="fixed_fee">{CONTRACT_LABELS.fixed_fee}</option>
                <option value="hybrid">{CONTRACT_LABELS.hybrid}</option>
              </select>
            </div>
            <div>
              <label className="field-label">Default budget ({scenario.currency}/mo)</label>
              <NumericInput
                min={1}
                value={defs.default_monthly_budget}
                onChange={(val) => updateDefaults({ default_monthly_budget: val })}
              />
            </div>
            <div>
              <label className="field-label">Default complexity (1–5)</label>
              <NumericInput
                min={1}
                max={5}
                integer
                value={defs.default_complexity_tier}
                onChange={(val) => updateDefaults({ default_complexity_tier: val })}
              />
            </div>
            <div>
              <label className="field-label">Default skill level (1–5)</label>
              <NumericInput
                min={1}
                max={5}
                value={defs.default_skill_level}
                onChange={(val) => updateDefaults({ default_skill_level: val })}
              />
            </div>
          </div>
        </div>
      </section>

      {/* Customerships Portfolio Table */}
      <section className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title with-help">
              <span>Customer portfolio</span>
              <HelpTip
                title="Managing your customer portfolio"
                summary="Each active row generates Senior and Regular hours, mentoring overhead, and monthly revenue across the planning horizon."
                bullets={[
                  { label: 'Expand row (>)', text: 'Click the left arrow on any customer to set custom Senior/Regular hourly rates, Hybrid Fixed-Fee + T&M splits, complexity sub-factors, skills, and mandatory staff.' },
                  { label: 'Active toggle', text: 'Uncheck a customer to pause or simulate losing an account without deleting it.' },
                  { label: 'Timeline', text: 'Click Ongoing to switch a customer to a dated engagement (e.g. M2–M5) for project peaks.' },
                ]}
              />
            </h2>
            <p className="panel-subtitle">
              Expand any row to edit customer-specific rates, fixed-fee vs. T&amp;M split, complexity sub-factors, skill demand, and mandatory staff
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {onOpenImport && (
              <button className="btn" onClick={onOpenImport}>
                <Upload size={14} /> Import CSV
              </button>
            )}
            <button className="btn btn-primary" onClick={addCustomership}>
              <Plus size={14} /> Add customer
            </button>
          </div>
        </div>

        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th style={{ width: 28 }}></th>
                <th>Active</th>
                <th>Customer</th>
                <th>
                  <span className="with-help">
                    <span>Responsible teams</span>
                    <HelpTip
                      title="Responsible teams (1 or more)"
                      summary="Assign one or multiple squads responsible for delivering this customer."
                      bullets={[
                        { label: 'Joint ownership', text: 'Engineers in any selected team are treated as in-team with zero cross-team penalty.' },
                        { label: 'Any team', text: 'Leave empty if any squad can pick up the customer based purely on skills and availability.' },
                      ]}
                    />
                  </span>
                </th>
                <th>
                  <span className="with-help">
                    <span>Contract</span>
                    <HelpTip
                      title="Contract structures"
                      summary="Determines how hours translate into revenue and how overruns or capacity caps behave."
                      bullets={[
                        { label: 'Retainer / T&M Cap', text: 'Billed hourly up to the monthly budget or hours cap.' },
                        { label: 'Fixed Fee', text: 'Monthly revenue stays flat even if effort or rework spikes; overruns cut margin directly.' },
                        { label: 'Hybrid (Fixed + T&M)', text: 'Combines a protected Fixed-Fee Run/SLA base with a flexible T&M Continuous Dev stream.' },
                      ]}
                      tip="Expand a row to set per-customer Senior/Regular hourly rates that override the global pool rates."
                    />
                  </span>
                </th>
                <th className="num">Monthly commercials</th>
                <th>
                  <span className="with-help">
                    <span>Complexity (1–5)</span>
                    <HelpTip
                      title="Complexity tiers and sub-factors"
                      summary="Quickly sets how demanding an account is: 1 (routine) to 5 (mission-critical)."
                      bullets={[
                        { label: 'Senior share', text: 'Higher tiers require more Senior engineers and create more mentoring load on Regular hours.' },
                        { label: 'Volatility & SLAs', text: 'Higher tiers widen Monte Carlo / DRO risk buffers and tighten queueing ceilings.' },
                        { label: 'Fine-tuning', text: 'Expand the row to adjust Technical Difficulty, Scope Uncertainty, Stakeholder Overhead, and SLA Criticality individually.' },
                      ]}
                    />
                  </span>
                </th>
                <th>Timeline</th>
                <th>
                  <span className="with-help">
                    <span>Mandatory people</span>
                    <HelpTip
                      title="Mandatory people pins"
                      summary="Hard constraint for the monthly roster optimizer: guarantees selected named engineers are assigned to this customer."
                      tip="Expand the row to check or uncheck mandatory people. Pinning too many accounts on one person overrides their max-account limit."
                    />
                  </span>
                </th>
                <th style={{ width: 42 }}></th>
              </tr>
            </thead>
            <tbody>
              {scenario.customerships.length === 0 && (
                <tr>
                  <td colSpan={10} style={{ textAlign: 'center', padding: '24px 16px', color: 'var(--ink-muted)' }}>
                    No customers in this scenario yet. Select <strong>Add customer</strong> or <strong>Import CSV</strong> above to get started.
                  </td>
                </tr>
              )}
              {scenario.customerships.map((c) => {
                const isExp = expandedId === c.id;
                const mandNames = c.mandatory_member_ids
                  .map((id) => scenario.roster.find((r) => r.id === id)?.name)
                  .filter(Boolean);
                const respIds = getCustomerTeamIds(c);
                const respTeams = respIds
                  .map((tid) => scenario.teams.find((t) => t.id === tid))
                  .filter((t): t is NonNullable<typeof t> => Boolean(t));
                const availableTeams = scenario.teams.filter((t) => !respIds.includes(t.id));
                const hasCustomRates = c.senior_bill_rate != null || c.regular_bill_rate != null;
                const effSRate = c.senior_bill_rate ?? scenario.workforce.senior.bill_rate;
                const effRRate = c.regular_bill_rate ?? scenario.workforce.regular.bill_rate;
                return (
                  <React.Fragment key={c.id}>
                    <tr style={{ opacity: c.active ? 1 : 0.5 }}>
                      <td>
                        <button
                          className="btn btn-sm"
                          style={{ padding: '3px 5px', border: 'none', background: 'transparent' }}
                          onClick={() => setExpandedId(isExp ? null : c.id)}
                          title="Expand pricing, Fixed-Fee/T&M split, complexity, skills & mandatory staff"
                        >
                          {isExp ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                        </button>
                      </td>
                      <td>
                        <input
                          type="checkbox"
                          checked={c.active}
                          onChange={(e) => updateCustomership(c.id, { active: e.target.checked })}
                        />
                      </td>
                      <td style={{ minWidth: 195 }}>
                        <input
                          className="input"
                          value={c.name}
                          onChange={(e) => updateCustomership(c.id, { name: e.target.value })}
                        />
                        {hasCustomRates && (
                          <div style={{ fontSize: 11, color: 'var(--accent-primary)', marginTop: 3 }}>
                            Rates: <span className="tnum">{effSRate} / {effRRate} {scenario.currency}/h</span>
                          </div>
                        )}
                      </td>
                      <td style={{ minWidth: 190 }}>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                          {respTeams.length > 0 && (
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                              {respTeams.map((t) => (
                                <span
                                  key={t.id}
                                  className="skill-chip"
                                  style={{ display: 'inline-flex', alignItems: 'center', gap: 5, paddingRight: 4 }}
                                >
                                  <span
                                    style={{
                                      width: 7,
                                      height: 7,
                                      borderRadius: 99,
                                      background: t.color,
                                      flexShrink: 0,
                                    }}
                                  />
                                  <span>{t.name}</span>
                                  <button
                                    type="button"
                                    onClick={() => toggleResponsibleTeam(c, t.id)}
                                    title={`Remove ${t.name}`}
                                    aria-label={`Remove ${t.name}`}
                                    style={{
                                      border: 'none',
                                      background: 'transparent',
                                      color: 'var(--ink-muted)',
                                      cursor: 'pointer',
                                      padding: '0 2px',
                                      fontSize: 13,
                                      lineHeight: 1,
                                    }}
                                  >
                                    ×
                                  </button>
                                </span>
                              ))}
                            </div>
                          )}
                          {availableTeams.length > 0 ? (
                            <select
                              className="select"
                              style={{ height: 28, fontSize: 12 }}
                              value=""
                              aria-label={`Add responsible team for ${c.name}`}
                              onChange={(e) => {
                                if (e.target.value) {
                                  setResponsibleTeams(c, [...respIds, e.target.value]);
                                }
                              }}
                            >
                              <option value="">
                                {respTeams.length === 0 ? 'Any team (add team…)' : '+ Add another team…'}
                              </option>
                              {availableTeams.map((t) => (
                                <option key={t.id} value={t.id}>
                                  {t.name}
                                </option>
                              ))}
                            </select>
                          ) : respTeams.length === 0 ? (
                            <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>Any team</span>
                          ) : null}
                        </div>
                      </td>
                      <td style={{ minWidth: 132 }}>
                        <select
                          className="select"
                          value={c.contract_type}
                          onChange={(e) => switchContractType(c, e.target.value as ContractType)}
                        >
                          <option value="retainer">{CONTRACT_LABELS.retainer}</option>
                          <option value="tm_cap">{CONTRACT_LABELS.tm_cap}</option>
                          <option value="fixed_fee">{CONTRACT_LABELS.fixed_fee}</option>
                          <option value="hybrid">{CONTRACT_LABELS.hybrid}</option>
                        </select>
                      </td>
                      <td style={{ minWidth: 185 }}>
                        {c.contract_type === 'hybrid' ? (
                          <button
                            type="button"
                            className="btn btn-sm"
                            style={{ width: '100%', justifyContent: 'space-between', fontSize: 11.5 }}
                            onClick={() => setExpandedId(isExp ? null : c.id)}
                            title="Click to edit Fixed-Fee Run base & T&M Continuous Dev split"
                          >
                            <span className="mono">
                              FF {Math.round((c.fixed_fee_revenue ?? 0) / 1000 * 10) / 10}k ({c.fixed_fee_hours ?? 0}h)
                            </span>
                            <span className="mono" style={{ color: 'var(--accent-teal)' }}>
                              + T&amp;M {(c.tm_budget_type ?? 'monetary') === 'hours'
                                ? `${c.tm_budget ?? 0}h`
                                : `${Math.round((c.tm_budget ?? 0) / 1000 * 10) / 10}k`}
                            </span>
                          </button>
                        ) : c.contract_type === 'fixed_fee' ? (
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <NumericInput
                              min={1}
                              style={{ textAlign: 'right', flex: 1 }}
                              value={c.fixed_fee_revenue ?? c.monthly_budget}
                              onChange={(val) =>
                                updateCustomership(c.id, { fixed_fee_revenue: val, monthly_budget: val })
                              }
                            />
                            <button
                              type="button"
                              className="badge badge-neutral"
                              style={{ border: 'none', cursor: 'pointer' }}
                              onClick={() => setExpandedId(isExp ? null : c.id)}
                              title="Expected monthly run hours (click to edit)"
                            >
                              {c.fixed_fee_hours ?? 'auto'}h
                            </button>
                          </div>
                        ) : (
                          <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                            <select
                              className="select"
                              style={{ width: 82, padding: '0 6px' }}
                              value={c.budget_type}
                              onChange={(e) => updateCustomership(c.id, { budget_type: e.target.value as BudgetType })}
                            >
                              <option value="monetary">{scenario.currency}/m</option>
                              <option value="hours">h/mo</option>
                            </select>
                            <NumericInput
                              min={1}
                              style={{ textAlign: 'right', flex: 1 }}
                              value={c.monthly_budget}
                              onChange={(val) => updateCustomership(c.id, { monthly_budget: val })}
                            />
                          </div>
                        )}
                      </td>
                      <td>
                        <div className="tier-pills">
                          {[1, 2, 3, 4, 5].map((t) => (
                            <button
                              key={t}
                              type="button"
                              className={`tier-pill ${c.complexity_tier === t ? `active-${t}` : ''}`}
                              onClick={() =>
                                updateCustomership(c.id, {
                                  complexity_tier: t,
                                  complexity_factors: DEFAULT_FACTORS(t),
                                })
                              }
                            >
                              {t}
                            </button>
                          ))}
                        </div>
                      </td>
                      <td style={{ minWidth: 135 }}>
                        {c.is_ongoing ? (
                          <button
                            className="badge badge-neutral"
                            style={{ border: 'none', cursor: 'pointer' }}
                            onClick={() => updateCustomership(c.id, { is_ongoing: false, start_month: 1, end_month: scenario.horizon_months })}
                          >
                            Ongoing (M1–M{scenario.horizon_months})
                          </button>
                        ) : (
                          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                            <NumericInput
                              min={1}
                              max={scenario.horizon_months}
                              integer
                              style={{ width: 48, padding: '0 5px' }}
                              value={c.start_month}
                              onChange={(val) => updateCustomership(c.id, { start_month: val })}
                            />
                            <span>–</span>
                            <NumericInput
                              min={c.start_month}
                              max={scenario.horizon_months}
                              integer
                              style={{ width: 48, padding: '0 5px' }}
                              value={c.end_month}
                              onChange={(val) => updateCustomership(c.id, { end_month: val })}
                            />
                          </div>
                        )}
                      </td>
                      <td style={{ minWidth: 155 }}>
                        {mandNames.length > 0 ? (
                          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                            {mandNames.map((nm) => (
                              <span key={nm} className="mandatory-chip">
                                <Lock size={10} /> {nm?.split(' ')[0]}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <span style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>Flexible</span>
                        )}
                      </td>
                      <td>
                        <button
                          className="btn btn-danger btn-sm"
                          style={{ padding: '4px 6px' }}
                          onClick={() => removeCustomership(c.id)}
                          title="Delete customership"
                        >
                          <Trash2 size={13} />
                        </button>
                      </td>
                    </tr>

                    {isExp && (
                      <tr>
                        <td colSpan={10} style={{ background: 'var(--bg-canvas)', padding: '16px 18px' }}>
                          {/* Commercial Model & Per-Customer Pricing Strip */}
                          <div
                            style={{
                              paddingBottom: 16,
                              marginBottom: 16,
                              borderBottom: '1px solid var(--border-subtle)',
                              display: 'flex',
                              flexDirection: 'column',
                              gap: 12,
                            }}
                          >
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                              <div>
                                <div className="field-label" style={{ marginBottom: 2 }}>
                                  Commercial terms and customer-specific rate card
                                </div>
                                <div style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                                  Leave bill rates blank to inherit global pool defaults ({scenario.workforce.senior.bill_rate} / {scenario.workforce.regular.bill_rate} {scenario.currency}/h)
                                </div>
                              </div>
                              {hasCustomRates && (
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  onClick={() => updateCustomership(c.id, { senior_bill_rate: null, regular_bill_rate: null })}
                                >
                                  Reset to global rates
                                </button>
                              )}
                            </div>

                            <div className="pool-form-grid">
                              <div>
                                <label className="field-label">Contract type</label>
                                <select
                                  className="select"
                                  value={c.contract_type}
                                  onChange={(e) => switchContractType(c, e.target.value as ContractType)}
                                >
                                  <option value="retainer">{CONTRACT_LABELS.retainer}</option>
                                  <option value="tm_cap">{CONTRACT_LABELS.tm_cap}</option>
                                  <option value="fixed_fee">{CONTRACT_LABELS.fixed_fee}</option>
                                  <option value="hybrid">{CONTRACT_LABELS.hybrid}</option>
                                </select>
                              </div>
                              <div>
                                <label className="field-label">Schedule</label>
                                <select
                                  className="select"
                                  value={c.is_ongoing ? 'ongoing' : 'dated'}
                                  onChange={(e) => updateCustomership(c.id, { is_ongoing: e.target.value === 'ongoing' })}
                                >
                                  <option value="ongoing">Ongoing retainer</option>
                                  <option value="dated">Dated engagement</option>
                                </select>
                              </div>
                              <div>
                                <label className="field-label">Senior rate ({scenario.currency}/h)</label>
                                <OptionalNumericInput
                                  min={1}
                                  placeholder={`Default: ${scenario.workforce.senior.bill_rate}`}
                                  value={c.senior_bill_rate}
                                  onChange={(val) => updateCustomership(c.id, { senior_bill_rate: val })}
                                />
                              </div>
                              <div>
                                <label className="field-label">Regular rate ({scenario.currency}/h)</label>
                                <OptionalNumericInput
                                  min={1}
                                  placeholder={`Default: ${scenario.workforce.regular.bill_rate}`}
                                  value={c.regular_bill_rate}
                                  onChange={(val) => updateCustomership(c.id, { regular_bill_rate: val })}
                                />
                              </div>
                            </div>

                            {c.contract_type === 'fixed_fee' && (
                              <div
                                style={{
                                  borderTop: '1px solid var(--border-subtle)',
                                  paddingTop: 12,
                                  display: 'grid',
                                  gridTemplateColumns: 'repeat(auto-fit, minmax(min(180px, 100%), 1fr))',
                                  gap: 10,
                                  alignItems: 'end',
                                }}
                              >
                                <div>
                                  <label className="field-label">Fixed monthly fee ({scenario.currency}/mo)</label>
                                  <NumericInput
                                    min={1}
                                    value={c.fixed_fee_revenue ?? c.monthly_budget}
                                    onChange={(val) =>
                                      updateCustomership(c.id, { fixed_fee_revenue: val, monthly_budget: val })
                                    }
                                  />
                                </div>
                                <div>
                                  <label className="field-label">Expected run / SLA hours (h/mo)</label>
                                  <NumericInput
                                    min={1}
                                    value={c.fixed_fee_hours ?? Math.round((c.fixed_fee_revenue ?? c.monthly_budget) / Math.max(1, 0.4 * effSRate + 0.6 * effRRate))}
                                    onChange={(val) => updateCustomership(c.id, { fixed_fee_hours: val })}
                                  />
                                </div>
                                <div style={{ fontSize: 12, color: 'var(--ink-secondary)', lineHeight: 1.45 }}>
                                  Implied rate:{' '}
                                  <strong className="tnum">
                                    {Math.round((c.fixed_fee_revenue ?? c.monthly_budget) / Math.max(1, c.fixed_fee_hours ?? 1))} {scenario.currency}/h
                                  </strong>
                                  <br />
                                  <span style={{ color: 'var(--ink-muted)' }}>
                                    Revenue stays fixed if effort or rework spikes; extra hours reduce margin directly.
                                  </span>
                                </div>
                              </div>
                            )}

                            {c.contract_type === 'hybrid' && (
                              <div
                                className="split-columns"
                                style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 12 }}
                              >
                                <div style={{ borderLeft: '2px solid var(--accent-primary)', paddingLeft: 12 }}>
                                  <div className="field-label" style={{ color: 'var(--accent-primary)', marginBottom: 8 }}>
                                    Fixed-fee base (Run / SLA, protected first)
                                  </div>
                                  <div className="form-grid">
                                    <div>
                                      <label className="field-label">Fixed fee ({scenario.currency}/mo)</label>
                                      <NumericInput
                                        min={0}
                                        value={c.fixed_fee_revenue ?? 0}
                                        onChange={(val) => updateCustomership(c.id, { fixed_fee_revenue: val })}
                                      />
                                    </div>
                                    <div>
                                      <label className="field-label">Expected run hours (h/mo)</label>
                                      <NumericInput
                                        min={0}
                                        value={c.fixed_fee_hours ?? 0}
                                        onChange={(val) => updateCustomership(c.id, { fixed_fee_hours: val })}
                                      />
                                    </div>
                                  </div>
                                  <div style={{ fontSize: 11.5, color: 'var(--ink-muted)', marginTop: 6 }}>
                                    Implied fixed rate:{' '}
                                    <strong className="tnum">
                                      {(c.fixed_fee_hours ?? 0) > 0
                                        ? `${Math.round((c.fixed_fee_revenue ?? 0) / Math.max(1, c.fixed_fee_hours ?? 1))} ${scenario.currency}/h`
                                        : '—'}
                                    </strong>
                                    . Overruns reduce margin at 0 extra revenue.
                                  </div>
                                </div>

                                <div style={{ borderLeft: '2px solid var(--accent-blue)', paddingLeft: 12 }}>
                                  <div className="field-label" style={{ color: 'var(--accent-blue)', marginBottom: 8 }}>
                                    T&amp;M variable (Continuous dev and change requests)
                                  </div>
                                  <div className="form-grid">
                                    <div>
                                      <label className="field-label">T&amp;M budget unit</label>
                                      <select
                                        className="select"
                                        value={c.tm_budget_type ?? 'monetary'}
                                        onChange={(e) =>
                                          updateCustomership(c.id, { tm_budget_type: e.target.value as BudgetType })
                                        }
                                      >
                                        <option value="monetary">{scenario.currency}/mo</option>
                                        <option value="hours">Hours/mo</option>
                                      </select>
                                    </div>
                                    <div>
                                      <label className="field-label">
                                        T&amp;M budget ({(c.tm_budget_type ?? 'monetary') === 'hours' ? 'h/mo' : `${scenario.currency}/mo`})
                                      </label>
                                      <NumericInput
                                        min={0}
                                        value={c.tm_budget ?? 0}
                                        onChange={(val) => updateCustomership(c.id, { tm_budget: val })}
                                      />
                                    </div>
                                  </div>
                                  <div style={{ fontSize: 11.5, color: 'var(--ink-muted)', marginTop: 6 }}>
                                    Billed at customer rates (<strong className="tnum">{effSRate} / {effRRate} {scenario.currency}/h</strong>). Flexes under capacity cap.
                                  </div>
                                </div>
                              </div>
                            )}
                          </div>

                          <div className="three-col">
                            {/* Column 1: 4 Complexity Sub-Factors */}
                            <div>
                              <div className="field-label" style={{ marginBottom: 4 }}>
                                Complexity sub-factors (1.0 – 5.0)
                              </div>
                              <p style={{ fontSize: 12, color: 'var(--ink-secondary)', margin: '0 0 10px', lineHeight: 1.45 }}>
                                Each score feeds different capacity drivers and rolls up into the 1–5 tier (35% tech, 25% scope, 20% stakeholder, 20% SLA).
                              </p>
                              {(
                                [
                                  [
                                    'technical_difficulty',
                                    'Technical difficulty',
                                    'Main driver of Senior share (65%), Senior mentoring on Regular hours, and Regular learning/rework drag.',
                                  ],
                                  [
                                    'scope_uncertainty',
                                    'Scope uncertainty (σ)',
                                    'Drives effort volatility in Monte Carlo and DRO buffers, queue variance, plus minor Senior share (15%) and mentoring.',
                                  ],
                                  [
                                    'stakeholder_overhead',
                                    'Stakeholder overhead',
                                    'Increases Senior account-touch load and Weinberg context-switching overhead across concurrent accounts.',
                                  ],
                                  [
                                    'sla_criticality',
                                    'SLA criticality',
                                    'Raises Senior share (20%) and tightens the sustainable utilization ceiling and SLA breach threshold in queueing.',
                                  ],
                                ] as const
                              ).map(([key, label, hint]) => (
                                <div key={key} className="slider-field" style={{ marginBottom: 10 }}>
                                  <div className="slider-label">
                                    <span>{label}</span>
                                    <strong className="tnum">{c.complexity_factors[key].toFixed(1)}</strong>
                                  </div>
                                  <input
                                    type="range"
                                    min="1"
                                    max="5"
                                    step="0.1"
                                    value={c.complexity_factors[key]}
                                    onChange={(e) => {
                                      const nextFactors = {
                                        ...c.complexity_factors,
                                        [key]: Number(e.target.value),
                                      };
                                      const comp =
                                        0.35 * nextFactors.technical_difficulty +
                                        0.25 * nextFactors.scope_uncertainty +
                                        0.2 * nextFactors.stakeholder_overhead +
                                        0.2 * nextFactors.sla_criticality;
                                      updateCustomership(c.id, {
                                        complexity_factors: nextFactors,
                                        complexity_tier: Math.max(1, Math.min(5, Math.round(comp))),
                                      });
                                    }}
                                  />
                                  <div style={{ fontSize: 11.5, color: 'var(--ink-muted)', lineHeight: 1.4 }}>
                                    {hint}
                                  </div>
                                </div>
                              ))}
                            </div>

                            {/* Column 2: Weighted Skill Demand */}
                            <div>
                              <div className="field-label" style={{ marginBottom: 8 }}>
                                Required skill weights (1 – 5)
                              </div>
                              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 10 }}>
                                {Object.entries(c.required_skill_weights).map(([sk, wt]) => (
                                  <div
                                    key={sk}
                                    style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5 }}
                                  >
                                    <span style={{ minWidth: 88, fontWeight: 500 }}>{sk}</span>
                                    <input
                                      type="range"
                                      min="1"
                                      max="5"
                                      step="0.5"
                                      style={{ flex: 1, accentColor: 'var(--accent-primary)' }}
                                      value={wt}
                                      onChange={(e) => {
                                        const nextW = { ...c.required_skill_weights, [sk]: Number(e.target.value) };
                                        updateCustomership(c.id, {
                                          required_skill_weights: nextW,
                                          required_skills: Object.keys(nextW),
                                        });
                                      }}
                                    />
                                    <span className="tnum" style={{ width: 32 }}>{wt}/5</span>
                                    <button
                                      className="btn btn-sm"
                                      style={{ padding: '2px 6px' }}
                                      onClick={() => {
                                        const nextW = { ...c.required_skill_weights };
                                        delete nextW[sk];
                                        updateCustomership(c.id, {
                                          required_skill_weights: nextW,
                                          required_skills: Object.keys(nextW),
                                        });
                                      }}
                                    >
                                      ×
                                    </button>
                                  </div>
                                ))}
                              </div>
                              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                                <input
                                  className="input"
                                  style={{ flex: '1 1 140px', minWidth: 0 }}
                                  placeholder="Skill (e.g. AWS, Cloud Security)"
                                  value={newSkillKey}
                                  onChange={(e) => setNewSkillKey(e.target.value)}
                                />
                                <NumericInput
                                  min={1}
                                  max={5}
                                  style={{ width: 68 }}
                                  value={newSkillWeight}
                                  onChange={setNewSkillWeight}
                                />
                                <button
                                  className="btn btn-sm"
                                  onClick={() => {
                                    const k = newSkillKey.trim();
                                    if (!k) return;
                                    const nextW = { ...c.required_skill_weights, [k]: newSkillWeight };
                                    updateCustomership(c.id, {
                                      required_skill_weights: nextW,
                                      required_skills: Object.keys(nextW),
                                    });
                                    setNewSkillKey('');
                                  }}
                                >
                                  Add
                                </button>
                              </div>
                            </div>

                            {/* Column 3: Responsible Teams & Mandatory Selected People */}
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                              {scenario.teams.length > 0 && (
                                <div>
                                  <div className="field-label" style={{ marginBottom: 4 }}>
                                    Responsible teams (1 or more)
                                  </div>
                                  <p style={{ fontSize: 12, color: 'var(--ink-secondary)', margin: '0 0 6px' }}>
                                    Engineers from any selected team are treated as in-team with zero cross-team penalty:
                                  </p>
                                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                                    {scenario.teams.map((t) => {
                                      const selected = respIds.includes(t.id);
                                      return (
                                        <label
                                          key={t.id}
                                          style={{
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: 6,
                                            fontSize: 12,
                                            cursor: 'pointer',
                                            padding: '4px 8px',
                                            borderRadius: 'var(--radius-control)',
                                            border: `1px solid ${selected ? 'var(--accent-primary)' : 'var(--border-subtle)'}`,
                                            background: selected ? 'var(--accent-primary-soft)' : 'var(--bg-surface)',
                                          }}
                                        >
                                          <input
                                            type="checkbox"
                                            checked={selected}
                                            onChange={() => toggleResponsibleTeam(c, t.id)}
                                          />
                                          <span
                                            style={{
                                              width: 7,
                                              height: 7,
                                              borderRadius: 99,
                                              background: t.color,
                                              flexShrink: 0,
                                            }}
                                          />
                                          <span>{t.name}</span>
                                        </label>
                                      );
                                    })}
                                  </div>
                                </div>
                              )}

                              <div>
                                <div className="field-label" style={{ marginBottom: 6 }}>
                                  <Lock size={12} style={{ verticalAlign: -2, marginRight: 4 }} />
                                  Mandatory people (hard MILP constraint)
                                </div>
                                <p style={{ fontSize: 12, color: 'var(--ink-secondary)', margin: '0 0 8px' }}>
                                  Select named people who must be assigned to {c.name}:
                                </p>
                              <div
                                style={{
                                  maxHeight: 185,
                                  overflowY: 'auto',
                                  border: '1px solid var(--border-subtle)',
                                  borderRadius: 'var(--radius-control)',
                                  background: 'var(--bg-surface)',
                                  padding: 8,
                                  display: 'flex',
                                  flexDirection: 'column',
                                  gap: 5,
                                }}
                              >
                                {scenario.roster.map((emp) => {
                                  const checked = c.mandatory_member_ids.includes(emp.id);
                                  const tName = scenario.teams.find((t) => t.id === emp.team_id)?.name ?? 'No team';
                                  return (
                                    <label
                                      key={emp.id}
                                      style={{
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'space-between',
                                        fontSize: 12.5,
                                        cursor: 'pointer',
                                        padding: '3px 5px',
                                        borderRadius: 4,
                                        background: checked ? 'var(--accent-amber-soft)' : 'transparent',
                                      }}
                                    >
                                      <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                        <input
                                          type="checkbox"
                                          checked={checked}
                                          onChange={() => toggleMandatoryMember(c, emp.id)}
                                        />
                                        <strong>{emp.name}</strong>
                                        <span className={emp.role === 'senior' ? 'badge badge-teal' : 'badge badge-blue'}>
                                          {emp.role === 'senior' ? 'SR' : 'RG'}
                                        </span>
                                      </span>
                                      <span style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>{tName}</span>
                                    </label>
                                  );
                                })}
                              </div>
                            </div>
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
