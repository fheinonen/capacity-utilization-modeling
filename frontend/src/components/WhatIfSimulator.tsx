import React, { useEffect, useState } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { RotateCcw, Sliders } from 'lucide-react';
import { api } from '../api/client';
import type { ScenarioConfig, WhatIfResponse } from '../types/models';
import { fmtCurrency, fmtNum, fmtPct, riskBadgeClass, utilColor } from './FormatUtils';

interface Props {
  scenario: ScenarioConfig;
}

export const WhatIfSimulator: React.FC<Props> = ({ scenario }) => {
  const [seniorDelta, setSeniorDelta] = useState(0);
  const [regularDelta, setRegularDelta] = useState(0);
  const [targetNetUtil, setTargetNetUtil] = useState(0.8);
  const [maxEffUtil, setMaxEffUtil] = useState(0.9);
  const [complexityShift, setComplexityShift] = useState(0);
  const [budgetScalePct, setBudgetScalePct] = useState(0);
  const [hypBudget, setHypBudget] = useState(28000);
  const [hypTier, setHypTier] = useState(3);
  const [hypCount, setHypCount] = useState(0);

  const [result, setResult] = useState<WhatIfResponse | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await api.runWhatIf({
          scenario,
          senior_fte_delta: seniorDelta,
          regular_fte_delta: regularDelta,
          target_net_utilization: targetNetUtil,
          max_effective_utilization: maxEffUtil,
          complexity_shift: complexityShift,
          budget_scale_pct: budgetScalePct,
          hypothetical_budget: hypBudget,
          hypothetical_complexity_tier: hypTier,
          hypothetical_count: hypCount,
        });
        setResult(res);
      } finally {
        setLoading(false);
      }
    }, 150);
    return () => clearTimeout(timer);
  }, [
    scenario,
    seniorDelta,
    regularDelta,
    targetNetUtil,
    maxEffUtil,
    complexityShift,
    budgetScalePct,
    hypBudget,
    hypTier,
    hypCount,
  ]);

  const resetAll = () => {
    setSeniorDelta(0);
    setRegularDelta(0);
    setTargetNetUtil(0.8);
    setMaxEffUtil(0.9);
    setComplexityShift(0);
    setBudgetScalePct(0);
    setHypBudget(28000);
    setHypTier(3);
    setHypCount(0);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <div className="two-col">
        {/* Left: Interactive Controls */}
        <section className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title" style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                <Sliders size={16} color="var(--accent-teal)" />
                What-If &amp; Inverse Target-Utilization Controls
              </h2>
              <p className="panel-subtitle">
                Stress-test headcount shifts, target utilization bands, complexity drift, and incoming pipeline accounts
              </p>
            </div>
            <button className="btn btn-sm" onClick={resetAll}>
              <RotateCcw size={13} /> Reset
            </button>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div className="slider-field">
              <div className="slider-label">
                <span>Senior FTE Delta (Current: {scenario.workforce.senior.fte_count})</span>
                <strong className="mono">{seniorDelta >= 0 ? `+${seniorDelta}` : seniorDelta} FTE</strong>
              </div>
              <input type="range" min="-4" max="10" step="0.5" value={seniorDelta} onChange={(e) => setSeniorDelta(Number(e.target.value))} />
            </div>

            <div className="slider-field">
              <div className="slider-label">
                <span>Regular FTE Delta (Current: {scenario.workforce.regular.fte_count})</span>
                <strong className="mono">{regularDelta >= 0 ? `+${regularDelta}` : regularDelta} FTE</strong>
              </div>
              <input type="range" min="-6" max="16" step="0.5" value={regularDelta} onChange={(e) => setRegularDelta(Number(e.target.value))} />
            </div>

            <div className="slider-field">
              <div className="slider-label">
                <span>Target Net Billable Utilization</span>
                <strong className="mono">{Math.round(targetNetUtil * 100)}%</strong>
              </div>
              <input type="range" min="0.60" max="0.92" step="0.01" value={targetNetUtil} onChange={(e) => setTargetNetUtil(Number(e.target.value))} />
            </div>

            <div className="slider-field">
              <div className="slider-label">
                <span>Max Effective Cognitive Load Ceiling</span>
                <strong className="mono">{Math.round(maxEffUtil * 100)}%</strong>
              </div>
              <input type="range" min="0.72" max="1.00" step="0.01" value={maxEffUtil} onChange={(e) => setMaxEffUtil(Number(e.target.value))} />
            </div>

            <div className="slider-field">
              <div className="slider-label">
                <span>Portfolio Budget Scale</span>
                <strong className="mono">{budgetScalePct >= 0 ? `+${budgetScalePct}%` : `${budgetScalePct}%`}</strong>
              </div>
              <input type="range" min="-30" max="60" step="5" value={budgetScalePct} onChange={(e) => setBudgetScalePct(Number(e.target.value))} />
            </div>

            <div className="slider-field">
              <div className="slider-label">
                <span>Portfolio Complexity Drift</span>
                <strong className="mono">{complexityShift >= 0 ? `+${complexityShift.toFixed(1)}` : complexityShift.toFixed(1)} tiers</strong>
              </div>
              <input type="range" min="-1.5" max="1.5" step="0.1" value={complexityShift} onChange={(e) => setComplexityShift(Number(e.target.value))} />
            </div>

            <div
              style={{
                borderTop: '1px solid var(--border-subtle)',
                paddingTop: 12,
                display: 'grid',
                gridTemplateColumns: '1fr 1fr 1fr',
                gap: 10,
              }}
            >
              <div>
                <label className="field-label">Hypothetical Accounts</label>
                <input
                  type="number"
                  min="0"
                  max="12"
                  className="input mono"
                  value={hypCount}
                  onChange={(e) => setHypCount(Math.max(0, Number(e.target.value) || 0))}
                />
              </div>
              <div>
                <label className="field-label">Monthly Budget ({scenario.currency})</label>
                <input
                  type="number"
                  min="5000"
                  step="2500"
                  className="input mono"
                  value={hypBudget}
                  onChange={(e) => setHypBudget(Math.max(1000, Number(e.target.value) || 25000))}
                />
              </div>
              <div>
                <label className="field-label">Account Complexity</label>
                <select className="select" value={hypTier} onChange={(e) => setHypTier(Number(e.target.value))}>
                  <option value={1}>Tier 1 — Low</option>
                  <option value={2}>Tier 2 — Standard</option>
                  <option value={3}>Tier 3 — Moderate</option>
                  <option value={4}>Tier 4 — High</option>
                  <option value={5}>Tier 5 — Critical</option>
                </select>
              </div>
            </div>
          </div>
        </section>

        {/* Right: Simulated Results & Hiring Solver */}
        <section className="panel" style={{ opacity: loading ? 0.75 : 1 }}>
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Simulated Capacity &amp; Target-Utilization Hiring Plan</h2>
              <p className="panel-subtitle">
                Exact Senior &amp; Regular hiring gaps required to satisfy both Net Billable and Effective Cognitive Load targets
              </p>
            </div>
          </div>

          {result && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div className="two-col">
                <div className="kpi-card">
                  <div className="kpi-label">Senior Effective Load</div>
                  <div className="kpi-value" style={{ color: utilColor(result.simulated_senior_util.effective_cognitive) }}>
                    {fmtPct(result.simulated_senior_util.effective_cognitive)}
                  </div>
                  <div className="kpi-sub">
                    Baseline: {fmtPct(result.baseline_senior_util.effective_cognitive)} · Net: {fmtPct(result.simulated_senior_util.net_available)}
                  </div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-label">Regular Effective Load</div>
                  <div className="kpi-value" style={{ color: utilColor(result.simulated_regular_util.effective_cognitive) }}>
                    {fmtPct(result.simulated_regular_util.effective_cognitive)}
                  </div>
                  <div className="kpi-sub">
                    Baseline: {fmtPct(result.baseline_regular_util.effective_cognitive)} · Net: {fmtPct(result.simulated_regular_util.net_available)}
                  </div>
                </div>
              </div>

              <div className="two-col">
                <div className="kpi-card">
                  <div className="kpi-label">Recommended Senior Hires</div>
                  <div
                    className="kpi-value"
                    style={{ color: result.recommended_senior_hires > 0 ? 'var(--accent-red)' : 'var(--accent-green)' }}
                  >
                    {result.recommended_senior_hires >= 0 ? '+' : ''}
                    {fmtNum(result.recommended_senior_hires, 2)} FTE
                  </div>
                  <div className="kpi-sub">Optimal Senior Mix: {fmtPct(result.optimal_senior_share)}</div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-label">Recommended Regular Hires</div>
                  <div
                    className="kpi-value"
                    style={{ color: result.recommended_regular_hires > 0 ? 'var(--accent-amber)' : 'var(--accent-green)' }}
                  >
                    {result.recommended_regular_hires >= 0 ? '+' : ''}
                    {fmtNum(result.recommended_regular_hires, 2)} FTE
                  </div>
                  <div className="kpi-sub">
                    Margin: <strong className="mono">{fmtNum(result.simulated_margin_pct, 1)}%</strong> ·{' '}
                    <span className={riskBadgeClass(result.simulated_sla_risk)}>
                      SLA Risk {fmtPct(result.simulated_sla_risk)}
                    </span>
                  </div>
                </div>
              </div>

              {/* Onboarding Headroom Chart */}
              <div>
                <h3 style={{ fontSize: 13.5, marginBottom: 4 }}>
                  Onboarding Headroom (at {fmtCurrency(hypBudget, scenario.currency)}/mo per new customership)
                </h3>
                <p style={{ fontSize: 12, color: 'var(--ink-secondary)', margin: '0 0 8px' }}>
                  Maximum additional customerships absorbable before breaching {Math.round(maxEffUtil * 100)}% effective load
                </p>
                <div style={{ width: '100%', height: 195 }}>
                  <ResponsiveContainer>
                    <BarChart
                      data={result.headroom_by_tier.map((h) => ({
                        name: `Tier ${h.complexity_tier}`,
                        accounts: h.max_additional_accounts,
                        limiting: h.limiting_role,
                      }))}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#e4e8ee" />
                      <XAxis dataKey="name" tick={{ fontSize: 12 }} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11.5 }} />
                      <Tooltip />
                      <Bar dataKey="accounts" name="Max Additional Accounts" fill="#0F6E6E" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Headroom Breakdown Table */}
      {result && (
        <section className="panel">
          <div className="panel-header">
            <div>
              <h3 className="panel-title">Onboarding Capacity Table by Complexity Tier</h3>
              <p className="panel-subtitle">
                Incremental Senior (billable + mentoring) and Regular effective hours per new {fmtCurrency(hypBudget, scenario.currency)}/mo customership
              </p>
            </div>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Complexity Tier</th>
                  <th className="num">Senior Eff. Hours / Account</th>
                  <th className="num">Regular Eff. Hours / Account</th>
                  <th className="num">Max Additional Accounts</th>
                  <th>First Bottleneck Role</th>
                </tr>
              </thead>
              <tbody>
                {result.headroom_by_tier.map((h) => (
                  <tr key={h.complexity_tier}>
                    <td style={{ fontWeight: 600 }}>{h.label}</td>
                    <td className="num">{fmtNum(h.senior_hours_per_account, 1)}h</td>
                    <td className="num">{fmtNum(h.regular_hours_per_account, 1)}h</td>
                    <td className="num">
                      <span className={h.max_additional_accounts > 0 ? 'badge badge-green' : 'badge badge-red'}>
                        {h.max_additional_accounts} accounts
                      </span>
                    </td>
                    <td>
                      <span className={h.limiting_role === 'Senior' ? 'badge badge-teal' : 'badge badge-blue'}>
                        {h.limiting_role} Pool
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
};
