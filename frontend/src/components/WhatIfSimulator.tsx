import React, { useEffect, useState } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { RotateCcw, Sliders } from 'lucide-react';
import { api } from '../api/client';
import type { ScenarioConfig, WhatIfResponse } from '../types/models';
import { fmtCurrency, fmtNum, fmtPct, riskBadgeClass, utilColor } from './FormatUtils';
import { HelpTip } from './HelpTip';
import { NumericInput } from './NumericInput';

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
              <h2 className="panel-title with-help">
                <Sliders size={16} color="var(--accent-primary)" />
                <span>What-if and inverse target-utilization controls</span>
                <HelpTip
                  title="Sandbox what-if simulator"
                  summary="Test hiring, attrition, growth, or incoming deals safely; nothing here overwrites your saved scenario."
                  bullets={[
                    { label: 'FTE deltas', text: 'Simulate adding or losing Senior/Regular engineers immediately.' },
                    { label: 'Target net vs. max effective', text: 'Sets the utilization guardrail used to back-calculate exact hiring needs.' },
                    { label: 'Hypothetical accounts', text: 'Add prospective sales pipeline deals to see whether you must hire before signing.' },
                  ]}
                />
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
                <span>Senior FTE delta (current: {scenario.workforce.senior.fte_count})</span>
                <strong className="tnum">{seniorDelta >= 0 ? `+${seniorDelta}` : seniorDelta} FTE</strong>
              </div>
              <input type="range" min="-4" max="10" step="0.5" value={seniorDelta} onChange={(e) => setSeniorDelta(Number(e.target.value))} />
            </div>

            <div className="slider-field">
              <div className="slider-label">
                <span>Regular FTE delta (current: {scenario.workforce.regular.fte_count})</span>
                <strong className="tnum">{regularDelta >= 0 ? `+${regularDelta}` : regularDelta} FTE</strong>
              </div>
              <input type="range" min="-6" max="16" step="0.5" value={regularDelta} onChange={(e) => setRegularDelta(Number(e.target.value))} />
            </div>

            <div className="slider-field">
              <div className="slider-label">
                <span>Target net billable utilization</span>
                <strong className="tnum">{Math.round(targetNetUtil * 100)}%</strong>
              </div>
              <input type="range" min="0.60" max="0.92" step="0.01" value={targetNetUtil} onChange={(e) => setTargetNetUtil(Number(e.target.value))} />
            </div>

            <div className="slider-field">
              <div className="slider-label">
                <span>Max effective cognitive load ceiling</span>
                <strong className="tnum">{Math.round(maxEffUtil * 100)}%</strong>
              </div>
              <input type="range" min="0.72" max="1.00" step="0.01" value={maxEffUtil} onChange={(e) => setMaxEffUtil(Number(e.target.value))} />
            </div>

            <div className="slider-field">
              <div className="slider-label">
                <span>Portfolio budget scale</span>
                <strong className="tnum">{budgetScalePct >= 0 ? `+${budgetScalePct}%` : `${budgetScalePct}%`}</strong>
              </div>
              <input type="range" min="-30" max="60" step="5" value={budgetScalePct} onChange={(e) => setBudgetScalePct(Number(e.target.value))} />
            </div>

            <div className="slider-field">
              <div className="slider-label">
                <span>Portfolio complexity drift</span>
                <strong className="tnum">{complexityShift >= 0 ? `+${complexityShift.toFixed(1)}` : complexityShift.toFixed(1)} tiers</strong>
              </div>
              <input type="range" min="-1.5" max="1.5" step="0.1" value={complexityShift} onChange={(e) => setComplexityShift(Number(e.target.value))} />
            </div>

            <div className="whatif-hyp-grid">
              <div>
                <label className="field-label">Hypothetical accounts</label>
                <NumericInput
                  min={0}
                  max={12}
                  integer
                  value={hypCount}
                  onChange={setHypCount}
                />
              </div>
              <div>
                <label className="field-label">Monthly budget ({scenario.currency})</label>
                <NumericInput
                  min={1000}
                  value={hypBudget}
                  onChange={setHypBudget}
                />
              </div>
              <div>
                <label className="field-label">Account complexity</label>
                <select className="select" value={hypTier} onChange={(e) => setHypTier(Number(e.target.value))}>
                  <option value={1}>Tier 1 (Low)</option>
                  <option value={2}>Tier 2 (Standard)</option>
                  <option value={3}>Tier 3 (Moderate)</option>
                  <option value={4}>Tier 4 (High)</option>
                  <option value={5}>Tier 5 (Critical)</option>
                </select>
              </div>
            </div>
          </div>
        </section>

        {/* Right: Simulated Results & Hiring Solver */}
        <section className="panel" style={{ opacity: loading ? 0.75 : 1 }}>
          <div className="panel-header">
            <div>
              <h2 className="panel-title with-help">
                <span>Simulated capacity and hiring plan</span>
                <HelpTip
                  title="Reading the inverse hiring solver"
                  summary="Works backward from your Target Net Util and Max Effective Load sliders to tell you the exact Senior and Regular hires required."
                  bullets={[
                    { label: 'Positive hires (+FTE)', text: 'Additional headcount needed on top of your simulated FTE deltas.' },
                    { label: 'Negative hires (-FTE)', text: 'Spare capacity available for growth.' },
                    { label: 'Optimal Senior mix', text: 'Ideal share of Senior hours for this simulated portfolio complexity.' },
                  ]}
                />
              </h2>
              <p className="panel-subtitle">
                Exact Senior and Regular hiring gaps required to meet both net billable and effective cognitive load targets
              </p>
            </div>
          </div>

          {result && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div className="two-col">
                <div className="kpi-card">
                  <div className="kpi-label">Senior effective load</div>
                  <div className="kpi-value" style={{ color: utilColor(result.simulated_senior_util.effective_cognitive) }}>
                    {fmtPct(result.simulated_senior_util.effective_cognitive)}
                  </div>
                  <div className="kpi-sub">
                    <span>Baseline {fmtPct(result.baseline_senior_util.effective_cognitive)}</span>
                    <span>Net {fmtPct(result.simulated_senior_util.net_available)}</span>
                  </div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-label">Regular effective load</div>
                  <div className="kpi-value" style={{ color: utilColor(result.simulated_regular_util.effective_cognitive) }}>
                    {fmtPct(result.simulated_regular_util.effective_cognitive)}
                  </div>
                  <div className="kpi-sub">
                    <span>Baseline {fmtPct(result.baseline_regular_util.effective_cognitive)}</span>
                    <span>Net {fmtPct(result.simulated_regular_util.net_available)}</span>
                  </div>
                </div>
              </div>

              <div className="two-col">
                <div className="kpi-card">
                  <div className="kpi-label">Recommended Senior hires</div>
                  <div
                    className="kpi-value"
                    style={{ color: result.recommended_senior_hires > 0 ? 'var(--accent-red)' : 'var(--accent-green)' }}
                  >
                    {result.recommended_senior_hires >= 0 ? '+' : ''}
                    {fmtNum(result.recommended_senior_hires, 2)} FTE
                  </div>
                  <div className="kpi-sub">Optimal Senior mix: {fmtPct(result.optimal_senior_share)}</div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-label">Recommended Regular hires</div>
                  <div
                    className="kpi-value"
                    style={{ color: result.recommended_regular_hires > 0 ? 'var(--accent-amber)' : 'var(--accent-green)' }}
                  >
                    {result.recommended_regular_hires >= 0 ? '+' : ''}
                    {fmtNum(result.recommended_regular_hires, 2)} FTE
                  </div>
                  <div className="kpi-sub">
                    <span>
                      Margin <strong className="tnum">{fmtNum(result.simulated_margin_pct, 1)}%</strong>
                    </span>
                    <span className={riskBadgeClass(result.simulated_sla_risk)}>
                      SLA risk {fmtPct(result.simulated_sla_risk)}
                    </span>
                  </div>
                </div>
              </div>

              {/* Onboarding Headroom Chart */}
              <div className="sub-region">
                <h3 className="with-help" style={{ fontSize: 14, marginBottom: 4 }}>
                  <span>Onboarding headroom (at {fmtCurrency(hypBudget, scenario.currency)}/mo per new customer)</span>
                  <HelpTip
                    title="Sales onboarding headroom"
                    summary="Answers sales’ most common question: how many new customers of a given complexity can we sign right now before hitting our load ceiling?"
                    bullets={[
                      { label: 'Tier 1 vs. Tier 5', text: 'High-complexity deals consume far more Senior billable and mentoring hours, so headroom drops steeply at Tier 4–5.' },
                      { label: 'First bottleneck role', text: 'The table below shows whether Seniors or Regulars run out first at each complexity tier.' },
                    ]}
                  />
                </h3>
                <p style={{ fontSize: 12.5, color: 'var(--ink-secondary)', margin: '0 0 10px' }}>
                  Maximum additional customers absorbable before breaching {Math.round(maxEffUtil * 100)}% effective load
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
                      <CartesianGrid strokeDasharray="3 3" stroke="#e4e9f0" />
                      <XAxis dataKey="name" tick={{ fontSize: 12, fill: '#516071' }} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11.5, fill: '#516071' }} />
                      <Tooltip />
                      <Bar dataKey="accounts" name="Max additional accounts" fill="#1B4D7E" radius={[3, 3, 0, 0]} />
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
              <h3 className="panel-title">Onboarding capacity by complexity tier</h3>
              <p className="panel-subtitle">
                Incremental Senior (billable and mentoring) and Regular effective hours per new {fmtCurrency(hypBudget, scenario.currency)}/mo customer
              </p>
            </div>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Complexity tier</th>
                  <th className="num">Senior eff. hours / account</th>
                  <th className="num">Regular eff. hours / account</th>
                  <th className="num">Max additional accounts</th>
                  <th>First bottleneck role</th>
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
                        {h.limiting_role} pool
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
