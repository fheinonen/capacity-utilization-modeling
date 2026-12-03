import React, { useState } from 'react';
import { ChevronDown, ChevronRight, Lock, Plus, Trash2, Upload } from 'lucide-react';
import type {
  BudgetType,
  ContractType,
  Customership,
  RolePoolConfig,
  ScenarioConfig,
} from '../types/models';
import { NumericInput } from './NumericInput';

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

export const PortfolioWorkforceEditor: React.FC<Props> = ({ scenario, onChange, onOpenImport }) => {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [newSkillKey, setNewSkillKey] = useState('');
  const [newSkillWeight, setNewSkillWeight] = useState(4);

  const updateCustomership = (id: string, patch: Partial<Customership>) => {
    onChange({
      ...scenario,
      customerships: scenario.customerships.map((c) => (c.id === id ? { ...c, ...patch } : c)),
    });
  };

  const addCustomership = () => {
    const fresh: Customership = {
      id: `cust-${Math.random().toString(36).slice(2, 8)}`,
      name: `New Cloud Account ${scenario.customerships.length + 1}`,
      segment: 'Cloud Platform',
      budget_type: 'monetary',
      contract_type: 'retainer',
      monthly_budget: 25000,
      complexity_tier: 3,
      complexity_factors: DEFAULT_FACTORS(3),
      is_ongoing: true,
      start_month: 1,
      end_month: scenario.horizon_months,
      ramp_months: 0,
      priority: 2.5,
      preferred_team_id: scenario.teams[0]?.id ?? null,
      required_skills: ['AWS', 'Azure', 'Google Cloud', 'Kubernetes'],
      required_skill_weights: { AWS: 4, Azure: 3, 'Google Cloud': 3, Kubernetes: 4 },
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
            <h2 className="panel-title">Scenario Settings &amp; Workforce Capacity Pools</h2>
            <p className="panel-subtitle">
              Configure Senior and Regular FTE supply, working hours, PTO/admin deductions, utilization targets, and rate cards
            </p>
          </div>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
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
              <span className="field-label">Horizon (Months)</span>
              <select
                className="select"
                style={{ width: 140 }}
                value={scenario.horizon_months}
                onChange={(e) => onChange({ ...scenario, horizon_months: Number(e.target.value) })}
              >
                <option value={1}>1 mo (Steady-State)</option>
                <option value={3}>3 months (Quarter)</option>
                <option value={6}>6 months (Half-Year)</option>
                <option value={12}>12 months (Annual)</option>
              </select>
            </div>
          </div>
        </div>

        <div className="two-col">
          {(['senior', 'regular'] as const).map((roleKey) => {
            const pool = scenario.workforce[roleKey];
            const isSenior = roleKey === 'senior';
            const netPct = Math.round((1 - pool.pto_holiday_pct - pool.internal_admin_pct) * 100);
            const availPerFte = Math.round(pool.nominal_hours_per_month * (1 - pool.pto_holiday_pct - pool.internal_admin_pct));
            return (
              <div
                key={roleKey}
                style={{
                  border: '1px solid var(--border-subtle)',
                  borderRadius: 10,
                  padding: 14,
                  background: 'var(--bg-canvas)',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
                  <h3 style={{ fontSize: 14, color: isSenior ? 'var(--accent-teal)' : 'var(--accent-blue)' }}>
                    {isSenior ? 'Senior Capacity Pool' : 'Regular Capacity Pool'}
                  </h3>
                  <span className={isSenior ? 'badge badge-teal' : 'badge badge-blue'}>
                    Net Avail: {netPct}% ({availPerFte}h / FTE / mo)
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
                    <label className="field-label">Bill Rate ({scenario.currency}/h)</label>
                    <NumericInput
                      min={1}
                      value={pool.bill_rate}
                      onChange={(val) => updatePool(roleKey, { bill_rate: val })}
                    />
                  </div>
                  <div>
                    <label className="field-label">Cost Rate ({scenario.currency}/h)</label>
                    <NumericInput
                      min={1}
                      value={pool.cost_rate}
                      onChange={(val) => updatePool(roleKey, { cost_rate: val })}
                    />
                  </div>
                  <div>
                    <label className="field-label">PTO / Holiday %</label>
                    <NumericInput
                      min={0}
                      max={40}
                      integer
                      value={Math.round(pool.pto_holiday_pct * 100)}
                      onChange={(val) => updatePool(roleKey, { pto_holiday_pct: val / 100 })}
                    />
                  </div>
                  <div>
                    <label className="field-label">Internal Admin %</label>
                    <NumericInput
                      min={0}
                      max={40}
                      integer
                      value={Math.round(pool.internal_admin_pct * 100)}
                      onChange={(val) => updatePool(roleKey, { internal_admin_pct: val / 100 })}
                    />
                  </div>
                  <div>
                    <label className="field-label">Target Util %</label>
                    <NumericInput
                      min={40}
                      max={98}
                      integer
                      value={Math.round(pool.target_utilization * 100)}
                      onChange={(val) => updatePool(roleKey, { target_utilization: val / 100 })}
                    />
                  </div>
                  <div>
                    <label className="field-label">Max Cap Util %</label>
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
      </section>

      {/* Customerships Portfolio Table */}
      <section className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">Customerships Portfolio (Hybrid Budgets, Complexity &amp; Mandatory Staff)</h2>
            <p className="panel-subtitle">
              Click the chevron on any customership to tune its 4 complexity sub-factors, weighted skill demand, and mandatory selected people
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {onOpenImport && (
              <button className="btn" onClick={onOpenImport}>
                <Upload size={14} /> Import CSV
              </button>
            )}
            <button className="btn btn-primary" onClick={addCustomership}>
              <Plus size={14} /> Add Customership
            </button>
          </div>
        </div>

        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th style={{ width: 28 }}></th>
                <th>Active</th>
                <th>Customership</th>
                <th>Preferred Team</th>
                <th>Budget Mode</th>
                <th className="num">Monthly Budget</th>
                <th>Complexity (1–5)</th>
                <th>Timeline</th>
                <th>Mandatory People</th>
                <th style={{ width: 42 }}></th>
              </tr>
            </thead>
            <tbody>
              {scenario.customerships.map((c) => {
                const isExp = expandedId === c.id;
                const mandNames = c.mandatory_member_ids
                  .map((id) => scenario.roster.find((r) => r.id === id)?.name)
                  .filter(Boolean);
                return (
                  <React.Fragment key={c.id}>
                    <tr style={{ opacity: c.active ? 1 : 0.5 }}>
                      <td>
                        <button
                          className="btn btn-sm"
                          style={{ padding: '3px 5px', border: 'none', background: 'transparent' }}
                          onClick={() => setExpandedId(isExp ? null : c.id)}
                          title="Expand sub-factors, skills & mandatory staff"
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
                      <td style={{ minWidth: 185 }}>
                        <input
                          className="input"
                          value={c.name}
                          onChange={(e) => updateCustomership(c.id, { name: e.target.value })}
                        />
                      </td>
                      <td style={{ minWidth: 145 }}>
                        <select
                          className="select"
                          value={c.preferred_team_id ?? ''}
                          onChange={(e) => updateCustomership(c.id, { preferred_team_id: e.target.value || null })}
                        >
                          <option value="">Any Team</option>
                          {scenario.teams.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.name}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td style={{ minWidth: 112 }}>
                        <select
                          className="select"
                          value={c.budget_type}
                          onChange={(e) => updateCustomership(c.id, { budget_type: e.target.value as BudgetType })}
                        >
                          <option value="monetary">{scenario.currency}/mo</option>
                          <option value="hours">Hours/mo</option>
                        </select>
                      </td>
                      <td style={{ minWidth: 112 }}>
                        <NumericInput
                          min={1}
                          style={{ textAlign: 'right' }}
                          value={c.monthly_budget}
                          onChange={(val) => updateCustomership(c.id, { monthly_budget: val })}
                        />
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
                        <td colSpan={10} style={{ background: 'var(--bg-canvas)', padding: '14px 18px' }}>
                          <div className="three-col">
                            {/* Column 1: 4 Complexity Sub-Factors */}
                            <div>
                              <div className="field-label" style={{ marginBottom: 4 }}>
                                Complexity Sub-Factors (1.0 – 5.0)
                              </div>
                              <p style={{ fontSize: 11.5, color: 'var(--ink-muted)', margin: '0 0 10px', lineHeight: 1.4 }}>
                                Each score feeds different capacity drivers and rolls up into the 1–5 Tier pill (35% Tech, 25% Scope, 20% Stakeholder, 20% SLA).
                              </p>
                              {(
                                [
                                  [
                                    'technical_difficulty',
                                    'Technical Difficulty',
                                    'Main driver of Senior share (65%), Senior mentoring on Regular hours, and Regular learning/rework drag.',
                                  ],
                                  [
                                    'scope_uncertainty',
                                    'Scope Uncertainty (σ)',
                                    'Drives effort volatility in Monte Carlo / DRO buffers, queue variance, plus minor Senior share (15%) & mentoring.',
                                  ],
                                  [
                                    'stakeholder_overhead',
                                    'Stakeholder Overhead',
                                    'Increases Senior account-touch load and Weinberg context-switching overhead across concurrent accounts.',
                                  ],
                                  [
                                    'sla_criticality',
                                    'SLA Criticality',
                                    'Raises Senior share (20%) and tightens the sustainable utilization ceiling & SLA breach threshold in Queueing.',
                                  ],
                                ] as const
                              ).map(([key, label, hint]) => (
                                <div key={key} className="slider-field" style={{ marginBottom: 10 }}>
                                  <div className="slider-label">
                                    <span>{label}</span>
                                    <strong className="mono">{c.complexity_factors[key].toFixed(1)}</strong>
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
                                  <div style={{ fontSize: 11, color: 'var(--ink-muted)', lineHeight: 1.35 }}>
                                    {hint}
                                  </div>
                                </div>
                              ))}
                              <div className="form-grid" style={{ marginTop: 8 }}>
                                <div>
                                  <label className="field-label">Contract</label>
                                  <select
                                    className="select"
                                    value={c.contract_type}
                                    onChange={(e) => updateCustomership(c.id, { contract_type: e.target.value as ContractType })}
                                  >
                                    <option value="retainer">Retainer</option>
                                    <option value="fixed_fee">Fixed Fee</option>
                                    <option value="tm_cap">T&amp;M Cap</option>
                                  </select>
                                </div>
                                <div>
                                  <label className="field-label">Schedule</label>
                                  <select
                                    className="select"
                                    value={c.is_ongoing ? 'ongoing' : 'dated'}
                                    onChange={(e) => updateCustomership(c.id, { is_ongoing: e.target.value === 'ongoing' })}
                                  >
                                    <option value="ongoing">Ongoing Retainer</option>
                                    <option value="dated">Dated Engagement</option>
                                  </select>
                                </div>
                              </div>
                            </div>

                            {/* Column 2: Weighted Skill Demand */}
                            <div>
                              <div className="field-label" style={{ marginBottom: 8 }}>
                                Required Skill Weights (1 – 5)
                              </div>
                              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 10 }}>
                                {Object.entries(c.required_skill_weights).map(([sk, wt]) => (
                                  <div
                                    key={sk}
                                    style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}
                                  >
                                    <span style={{ minWidth: 88, fontWeight: 500 }}>{sk}</span>
                                    <input
                                      type="range"
                                      min="1"
                                      max="5"
                                      step="0.5"
                                      style={{ flex: 1, accentColor: 'var(--accent-teal)' }}
                                      value={wt}
                                      onChange={(e) => {
                                        const nextW = { ...c.required_skill_weights, [sk]: Number(e.target.value) };
                                        updateCustomership(c.id, {
                                          required_skill_weights: nextW,
                                          required_skills: Object.keys(nextW),
                                        });
                                      }}
                                    />
                                    <span className="mono" style={{ width: 32 }}>{wt}/5</span>
                                    <button
                                      className="btn btn-sm"
                                      style={{ padding: '2px 5px' }}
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

                            {/* Column 3: Mandatory Selected People */}
                            <div>
                              <div className="field-label" style={{ marginBottom: 6 }}>
                                <Lock size={12} style={{ verticalAlign: -2, marginRight: 4 }} />
                                Mandatory People (Hard MILP Constraint)
                              </div>
                              <p style={{ fontSize: 11.5, color: 'var(--ink-muted)', margin: '0 0 8px' }}>
                                Select named people who MUST be assigned to {c.name}:
                              </p>
                              <div
                                style={{
                                  maxHeight: 175,
                                  overflowY: 'auto',
                                  border: '1px solid var(--border-subtle)',
                                  borderRadius: 6,
                                  background: '#fff',
                                  padding: 8,
                                  display: 'flex',
                                  flexDirection: 'column',
                                  gap: 5,
                                }}
                              >
                                {scenario.roster.map((emp) => {
                                  const checked = c.mandatory_member_ids.includes(emp.id);
                                  const tName = scenario.teams.find((t) => t.id === emp.team_id)?.name ?? 'No Team';
                                  return (
                                    <label
                                      key={emp.id}
                                      style={{
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'space-between',
                                        fontSize: 12,
                                        cursor: 'pointer',
                                        padding: '2px 4px',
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
                                      <span style={{ fontSize: 11, color: 'var(--ink-muted)' }}>{tName}</span>
                                    </label>
                                  );
                                })}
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
