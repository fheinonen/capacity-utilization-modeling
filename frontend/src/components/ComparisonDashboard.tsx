import React, { useState } from 'react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertTriangle, CheckCircle2, FlaskConical, Info, TrendingUp } from 'lucide-react';
import type {
  CalculationMode,
  ComparisonResponse,
  ModelSummaryMetrics,
  UtilizationTriple,
} from '../types/models';
import {
  fmtCurrency,
  fmtNum,
  fmtPct,
  gapBadgeClass,
  heatmapClass,
  riskBadgeClass,
  utilColor,
} from './FormatUtils';

interface Props {
  comparison: ComparisonResponse;
  selectedModelId: string;
  onSelectModel: (id: string) => void;
  calculationMode: CalculationMode;
  onChangeMode: (mode: CalculationMode) => void;
  advancedMode: boolean;
  onEnableAdvanced: () => void;
}

const MODE_META: Record<CalculationMode, { label: string; tooltip: string; caption: string }> = {
  demand_driven: {
    label: 'Demand sizing',
    tooltip: 'Deliver 100% of customer demand; overflow above Max Cap Util is priced as hiring or contractor gap.',
    caption: '100% demand delivered. Overflow above Max Cap Util is priced as hiring or contractor capacity.',
  },
  supply_constrained: {
    label: 'Supply cap',
    tooltip: 'Hard-cap pools at Max Cap Util with zero overtime; MILP protects Fixed-Fee SLA hours first and defers excess T&M to Unserved Hours.',
    caption: 'Fixed current headcount capped at Max Cap Util. Fixed-Fee SLA hours are protected first; excess T&M becomes unserved.',
  },
  target_utilization: {
    label: 'Target util',
    tooltip: 'Deliver 100% of demand while capping internal pools at Target Util so burnout risk surfaces immediately as hiring need.',
    caption: '100% demand delivered with internal capacity capped at Target Util to surface sustainable hiring gaps.',
  },
};

const UtilBars: React.FC<{ triple: UtilizationTriple }> = ({ triple }) => {
  const rows = [
    { label: 'Gross billable', value: triple.gross_billable },
    { label: 'Net available', value: triple.net_available },
    { label: 'Effective load', value: triple.effective_cognitive },
  ];
  return (
    <div className="util-stack">
      {rows.map((r) => (
        <div key={r.label} className="util-row">
          <span style={{ color: 'var(--ink-secondary)' }}>{r.label}</span>
          <div className="util-track">
            <div
              className="util-fill"
              style={{
                width: `${Math.min(100, Math.max(0, r.value * 100))}%`,
                background: utilColor(r.value),
              }}
            />
          </div>
          <span className="tnum" style={{ textAlign: 'right', fontWeight: 600 }}>
            {fmtPct(r.value, 0)}
          </span>
        </div>
      ))}
    </div>
  );
};

export const ComparisonDashboard: React.FC<Props> = ({
  comparison,
  selectedModelId,
  onSelectModel,
  calculationMode,
  onChangeMode,
  advancedMode,
  onEnableAdvanced,
}) => {
  const [chartRole, setChartRole] = useState<'senior' | 'regular'>('senior');

  const activeModel: ModelSummaryMetrics =
    comparison.models.find((m) => m.model_id === selectedModelId) ?? comparison.models[0];

  const detModel = comparison.models.find((m) => m.model_id === 'deterministic') ?? activeModel;
  const milpModel = comparison.models.find((m) => m.model_id === 'milp') ?? activeModel;
  const mcModel = comparison.models.find((m) => m.model_id === 'monte_carlo') ?? activeModel;
  const droModel = comparison.models.find((m) => m.model_id === 'dro') ?? activeModel;

  const chartData = activeModel.monthly_series.map((p) => ({
    label: p.label,
    seniorBillable: p.senior_demand_hours,
    seniorOverhead: Number((p.senior_mentoring_hours + p.senior_context_hours).toFixed(1)),
    seniorAvailable: p.senior_available_hours,
    regularBillable: p.regular_demand_hours,
    regularOverhead: p.regular_context_hours,
    regularAvailable: p.regular_available_hours,
  }));

  return (
    <>
      {/* Hero: Unified Architectural Capacity Ledger Band */}
      <section className="ledger-band" aria-label="Capacity balance summary">
        <div className="ledger-cell">
          <div className="ledger-label">Senior effective load</div>
          <div className="ledger-figure" style={{ color: utilColor(activeModel.senior_util.effective_cognitive) }}>
            {fmtPct(activeModel.senior_util.effective_cognitive)}
          </div>
          <UtilBars triple={activeModel.senior_util} />
        </div>

        <div className="ledger-cell">
          <div className="ledger-label">Regular effective load</div>
          <div className="ledger-figure" style={{ color: utilColor(activeModel.regular_util.effective_cognitive) }}>
            {fmtPct(activeModel.regular_util.effective_cognitive)}
          </div>
          <UtilBars triple={activeModel.regular_util} />
        </div>

        <div className="ledger-cell">
          <div className="ledger-label">Peak required headcount</div>
          <div className="ledger-figure">
            {fmtNum(activeModel.peak_senior_required_fte, 1)} S{' '}
            <span style={{ color: 'var(--ink-muted)', fontWeight: 400 }}>/</span>{' '}
            {fmtNum(activeModel.peak_regular_required_fte, 1)} R
          </div>
          <div className="ledger-meta">
            <span className={gapBadgeClass(activeModel.senior_fte_gap)}>
              Senior {activeModel.senior_fte_gap >= 0 ? '+' : ''}
              {fmtNum(activeModel.senior_fte_gap, 1)} FTE
            </span>
            <span className={gapBadgeClass(activeModel.regular_fte_gap)}>
              Regular {activeModel.regular_fte_gap >= 0 ? '+' : ''}
              {fmtNum(activeModel.regular_fte_gap, 1)} FTE
            </span>
          </div>
          <div style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>
            Senior mix: <strong className="tnum">{fmtPct(activeModel.recommended_senior_share)}</strong>
          </div>
        </div>

        <div className="ledger-cell">
          <div className="ledger-label">Horizon gross margin</div>
          <div className="ledger-figure">{fmtNum(activeModel.margin_pct, 1)}%</div>
          <div className="ledger-meta">
            <span className="tnum" style={{ fontWeight: 600, color: 'var(--ink-primary)' }}>
              {fmtCurrency(activeModel.total_margin, comparison.currency)}
            </span>
            <span>on {fmtCurrency(activeModel.total_revenue, comparison.currency)}</span>
          </div>
          {(activeModel.total_fixed_fee_revenue ?? 0) > 0 && (
            <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
              Fixed {fmtCurrency(activeModel.total_fixed_fee_revenue ?? 0, comparison.currency)}, T&amp;M{' '}
              {fmtCurrency(activeModel.total_tm_revenue ?? 0, comparison.currency)}
            </div>
          )}
          <div className="ledger-meta">
            <span className={riskBadgeClass(activeModel.sla_breach_risk)}>
              {activeModel.sla_breach_risk >= 0.25 ? <AlertTriangle size={12} /> : <CheckCircle2 size={12} />}
              SLA risk {fmtPct(activeModel.sla_breach_risk)}
            </span>
            {activeModel.unserved_hours > 0 && (
              <span className="badge badge-red">Unserved {fmtNum(activeModel.unserved_hours, 0)}h</span>
            )}
          </div>
        </div>
      </section>

      {/* Simple Mode: Staffing Range + Chart + Monthly Summary */}
      {!advancedMode && (
        <>
          <section className="panel">
            <div className="panel-header" style={{ marginBottom: 14 }}>
              <div>
                <h2 className="panel-title">Staffing range across models</h2>
                <p className="panel-subtitle">
                  Compare the baseline cognitive plan, the margin-optimized mix, and risk-buffered staffing. Select any plan to update the charts below.
                </p>
              </div>
              <button className="btn btn-sm" onClick={onEnableAdvanced}>
                <FlaskConical size={13} /> Compare all 6 models
              </button>
            </div>
            <div className="three-col">
              {[
                {
                  title: 'Baseline plan',
                  sub: 'Complexity, mentoring, and context switching',
                  model: detModel,
                },
                {
                  title: 'Optimized mix (MILP)',
                  sub: 'Highest margin within seniority bounds',
                  model: milpModel,
                },
                {
                  title: 'Risk-buffered (P90 and DRO)',
                  sub: `P90 needs ${fmtNum(mcModel.peak_senior_required_fte, 1)} S; DRO needs ${fmtNum(droModel.peak_senior_required_fte, 1)} S`,
                  model: mcModel,
                },
              ].map((item) => {
                const isSel = activeModel.model_id === item.model.model_id;
                return (
                  <button
                    key={item.title}
                    type="button"
                    onClick={() => onSelectModel(item.model.model_id)}
                    style={{
                      textAlign: 'left',
                      cursor: 'pointer',
                      padding: '13px 15px',
                      borderRadius: 'var(--radius-control)',
                      border: isSel ? '1.5px solid var(--accent-primary)' : '1px solid var(--border-subtle)',
                      background: isSel ? 'var(--accent-primary-soft)' : 'var(--bg-canvas)',
                      fontFamily: 'var(--font-sans)',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
                      <strong style={{ fontSize: 13.5, color: 'var(--ink-primary)' }}>{item.title}</strong>
                      <span className="tnum" style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--accent-primary)' }}>
                        {fmtNum(item.model.margin_pct, 1)}% margin
                      </span>
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--ink-muted)', marginTop: 3 }}>{item.sub}</div>
                    <div style={{ marginTop: 10, display: 'flex', gap: 14, fontSize: 13, color: 'var(--ink-secondary)' }}>
                      <span>
                        Senior <strong className="tnum" style={{ color: 'var(--ink-primary)' }}>{fmtNum(item.model.peak_senior_required_fte, 1)} FTE</strong>
                      </span>
                      <span>
                        Regular <strong className="tnum" style={{ color: 'var(--ink-primary)' }}>{fmtNum(item.model.peak_regular_required_fte, 1)} FTE</strong>
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          <div className="two-col">
            <section className="panel">
              <div className="panel-header">
                <div>
                  <h3 className="panel-title">
                    Monthly {chartRole === 'senior' ? 'Senior' : 'Regular'} hours vs. supply
                  </h3>
                  <p className="panel-subtitle">Billable demand plus mentoring and switching overhead against available capacity</p>
                </div>
                <div className="segmented">
                  <button className={chartRole === 'senior' ? 'active' : ''} onClick={() => setChartRole('senior')}>
                    Senior
                  </button>
                  <button className={chartRole === 'regular' ? 'active' : ''} onClick={() => setChartRole('regular')}>
                    Regular
                  </button>
                </div>
              </div>
              <div style={{ width: '100%', height: 260 }}>
                <ResponsiveContainer>
                  <ComposedChart data={chartData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e4e9f0" />
                    <XAxis dataKey="label" tick={{ fontSize: 12, fill: '#516071' }} />
                    <YAxis tick={{ fontSize: 11.5, fill: '#516071' }} unit="h" />
                    <Tooltip />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    {chartRole === 'senior' ? (
                      <>
                        <Bar dataKey="seniorBillable" stackId="a" name="Senior billable (h)" fill="#1B4D7E" />
                        <Bar dataKey="seniorOverhead" stackId="a" name="Mentoring & switching (h)" fill="#C97A2B" radius={[3, 3, 0, 0]} />
                        <Line type="monotone" dataKey="seniorAvailable" name="Available supply (h)" stroke="#121A24" strokeWidth={2.2} dot={{ r: 3 }} />
                      </>
                    ) : (
                      <>
                        <Bar dataKey="regularBillable" stackId="b" name="Regular billable (h)" fill="#2F6690" />
                        <Bar dataKey="regularOverhead" stackId="b" name="Complexity & switching (h)" fill="#94AFC7" radius={[3, 3, 0, 0]} />
                        <Line type="monotone" dataKey="regularAvailable" name="Available supply (h)" stroke="#121A24" strokeWidth={2.2} dot={{ r: 3 }} />
                      </>
                    )}
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </section>

            <section className="panel">
              <div className="panel-header">
                <div>
                  <h3 className="panel-title">Monthly utilization summary</h3>
                  <p className="panel-subtitle">Effective cognitive load (including mentoring and switching) and required headcount</p>
                </div>
              </div>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Month</th>
                      <th style={{ textAlign: 'center' }}>Senior Eff</th>
                      <th style={{ textAlign: 'center' }}>Regular Eff</th>
                      <th className="num">Req S / R FTE</th>
                      <th className="num">Margin %</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeModel.monthly_series.map((p) => (
                      <tr key={p.month}>
                        <td style={{ fontWeight: 600 }}>{p.label}</td>
                        <td style={{ textAlign: 'center' }}>
                          <span className={heatmapClass(p.senior_util.effective_cognitive)}>
                            {fmtPct(p.senior_util.effective_cognitive, 0)}
                          </span>
                        </td>
                        <td style={{ textAlign: 'center' }}>
                          <span className={heatmapClass(p.regular_util.effective_cognitive)}>
                            {fmtPct(p.regular_util.effective_cognitive, 0)}
                          </span>
                        </td>
                        <td className="num">
                          {fmtNum(p.senior_required_fte, 1)} / {fmtNum(p.regular_required_fte, 1)}
                        </td>
                        <td className="num">{fmtNum(p.margin_pct, 1)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        </>
      )}

      {/* 3. ADVANCED MODE: Full Insights + 6-Model Matrix + Solver Mode + Dual Charts + Full Heatmap */}
      {advancedMode && (
        <>
          <section className="panel">
            <div className="panel-header" style={{ marginBottom: 10 }}>
              <div>
                <h2 className="panel-title" style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                  <TrendingUp size={16} color="var(--accent-primary)" />
                  Cross-model analytical synthesis
                </h2>
                <p className="panel-subtitle">
                  Key divergences across Deterministic, HiGHS MILP, Kingman Queueing, Monte Carlo, Wasserstein DRO, and Pareto engines
                </p>
              </div>
            </div>
            <div className="insights-list">
              {comparison.executive_insights.map((text, idx) => (
                <div key={idx} className="insight-item">
                  {text}
                </div>
              ))}
            </div>
          </section>

          <section className="panel">
            <div className="panel-header">
              <div>
                <h2 className="panel-title">Six-algorithm comparison matrix</h2>
                <p className="panel-subtitle">
                  Select any model row to inspect its capacity ledger, monthly timelines, and utilization heatmap
                </p>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', maxWidth: '100%' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', maxWidth: '100%' }}>
                  <span style={{ fontSize: 12, color: 'var(--ink-secondary)', fontWeight: 500 }}>
                    Solver mode (Det / MILP):
                  </span>
                  <div className="segmented" role="group" aria-label="Calculation mode">
                    {(Object.keys(MODE_META) as CalculationMode[]).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        className={calculationMode === mode ? 'active' : ''}
                        title={MODE_META[mode].tooltip}
                        onClick={() => onChangeMode(mode)}
                      >
                        {MODE_META[mode].label}
                      </button>
                    ))}
                  </div>
                </div>
                <span className="badge badge-teal">
                  <Info size={12} /> Inspecting: {activeModel.model_name}
                </span>
              </div>
            </div>
            <div
              style={{
                marginBottom: 14,
                padding: '6px 0 6px 12px',
                borderLeft: '2px solid var(--accent-primary)',
                fontSize: 12.5,
                color: 'var(--ink-secondary)',
                maxWidth: '72ch',
              }}
            >
              <strong style={{ color: 'var(--ink-primary)' }}>{MODE_META[calculationMode].label}:</strong>{' '}
              {MODE_META[calculationMode].caption}
            </div>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Algorithmic model</th>
                    <th className="num">Peak Senior FTE</th>
                    <th className="num">Senior gap</th>
                    <th className="num">Peak Regular FTE</th>
                    <th className="num">Regular gap</th>
                    <th className="num">Senior net / eff</th>
                    <th className="num">Regular net / eff</th>
                    <th className="num">Senior share</th>
                    <th className="num">Margin %</th>
                    <th className="num">SLA risk</th>
                  </tr>
                </thead>
                <tbody>
                  {comparison.models.map((m) => {
                    const isSelected = m.model_id === activeModel.model_id;
                    return (
                      <tr
                        key={m.model_id}
                        className={isSelected ? 'selected-row' : ''}
                        style={{ cursor: 'pointer' }}
                        onClick={() => onSelectModel(m.model_id)}
                      >
                        <td>
                          <div style={{ fontWeight: 600, color: 'var(--ink-primary)' }}>{m.model_name}</div>
                          <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>{m.tagline}</div>
                        </td>
                        <td className="num">{fmtNum(m.peak_senior_required_fte, 2)}</td>
                        <td className="num">
                          <span className={gapBadgeClass(m.senior_fte_gap)}>
                            {m.senior_fte_gap >= 0 ? '+' : ''}
                            {fmtNum(m.senior_fte_gap, 2)}
                          </span>
                        </td>
                        <td className="num">{fmtNum(m.peak_regular_required_fte, 2)}</td>
                        <td className="num">
                          <span className={gapBadgeClass(m.regular_fte_gap)}>
                            {m.regular_fte_gap >= 0 ? '+' : ''}
                            {fmtNum(m.regular_fte_gap, 2)}
                          </span>
                        </td>
                        <td className="num">
                          {fmtPct(m.senior_util.net_available, 0)} /{' '}
                          <strong style={{ color: utilColor(m.senior_util.effective_cognitive) }}>
                            {fmtPct(m.senior_util.effective_cognitive, 0)}
                          </strong>
                        </td>
                        <td className="num">
                          {fmtPct(m.regular_util.net_available, 0)} /{' '}
                          <strong style={{ color: utilColor(m.regular_util.effective_cognitive) }}>
                            {fmtPct(m.regular_util.effective_cognitive, 0)}
                          </strong>
                        </td>
                        <td className="num">{fmtPct(m.recommended_senior_share, 1)}</td>
                        <td className="num">{fmtNum(m.margin_pct, 1)}%</td>
                        <td className="num">
                          <span className={riskBadgeClass(m.sla_breach_risk)}>
                            {fmtPct(m.sla_breach_risk, 1)}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          <div className="two-col">
            <section className="panel">
              <div className="panel-header">
                <div>
                  <h3 className="panel-title">Senior capacity vs. billable and cognitive overhead</h3>
                  <p className="panel-subtitle">Stacked monthly Senior hours vs. available supply</p>
                </div>
              </div>
              <div style={{ width: '100%', height: 260 }}>
                <ResponsiveContainer>
                  <ComposedChart data={chartData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e4e9f0" />
                    <XAxis dataKey="label" tick={{ fontSize: 12, fill: '#516071' }} />
                    <YAxis tick={{ fontSize: 11.5, fill: '#516071' }} unit="h" />
                    <Tooltip />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <Bar dataKey="seniorBillable" stackId="a" name="Senior billable (h)" fill="#1B4D7E" />
                    <Bar dataKey="seniorOverhead" stackId="a" name="Mentoring + context + buffer (h)" fill="#C97A2B" radius={[3, 3, 0, 0]} />
                    <Line type="monotone" dataKey="seniorAvailable" name="Available supply (h)" stroke="#121A24" strokeWidth={2.2} dot={{ r: 3 }} />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </section>

            <section className="panel">
              <div className="panel-header">
                <div>
                  <h3 className="panel-title">Regular capacity vs. demand and friction</h3>
                  <p className="panel-subtitle">Stacked monthly Regular hours vs. available supply</p>
                </div>
              </div>
              <div style={{ width: '100%', height: 260 }}>
                <ResponsiveContainer>
                  <ComposedChart data={chartData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e4e9f0" />
                    <XAxis dataKey="label" tick={{ fontSize: 12, fill: '#516071' }} />
                    <YAxis tick={{ fontSize: 11.5, fill: '#516071' }} unit="h" />
                    <Tooltip />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <Bar dataKey="regularBillable" stackId="b" name="Regular billable (h)" fill="#2F6690" />
                    <Bar dataKey="regularOverhead" stackId="b" name="Complexity + context + buffer (h)" fill="#89A8C6" radius={[3, 3, 0, 0]} />
                    <Line type="monotone" dataKey="regularAvailable" name="Available supply (h)" stroke="#121A24" strokeWidth={2.2} dot={{ r: 3 }} />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </section>
          </div>

          <section className="panel">
            <div className="panel-header">
              <div>
                <h3 className="panel-title">Monthly three-tier utilization heatmap ({activeModel.model_name})</h3>
                <p className="panel-subtitle">Gross billable, net available, and effective cognitive load month by month</p>
              </div>
            </div>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Metric</th>
                    {activeModel.monthly_series.map((p) => (
                      <th key={p.month} style={{ textAlign: 'center' }}>
                        {p.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td style={{ fontWeight: 500 }}>Senior gross billable</td>
                    {activeModel.monthly_series.map((p) => (
                      <td key={p.month} style={{ textAlign: 'center' }}>
                        <span className={heatmapClass(p.senior_util.gross_billable)}>
                          {fmtPct(p.senior_util.gross_billable, 0)}
                        </span>
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td style={{ fontWeight: 500 }}>Senior net available</td>
                    {activeModel.monthly_series.map((p) => (
                      <td key={p.month} style={{ textAlign: 'center' }}>
                        <span className={heatmapClass(p.senior_util.net_available)}>
                          {fmtPct(p.senior_util.net_available, 0)}
                        </span>
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td style={{ fontWeight: 500 }}>Senior effective cognitive load</td>
                    {activeModel.monthly_series.map((p) => (
                      <td key={p.month} style={{ textAlign: 'center' }}>
                        <span className={heatmapClass(p.senior_util.effective_cognitive)}>
                          {fmtPct(p.senior_util.effective_cognitive, 0)}
                        </span>
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td style={{ fontWeight: 500 }}>Regular net available</td>
                    {activeModel.monthly_series.map((p) => (
                      <td key={p.month} style={{ textAlign: 'center' }}>
                        <span className={heatmapClass(p.regular_util.net_available)}>
                          {fmtPct(p.regular_util.net_available, 0)}
                        </span>
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td style={{ fontWeight: 500 }}>Regular effective cognitive load</td>
                    {activeModel.monthly_series.map((p) => (
                      <td key={p.month} style={{ textAlign: 'center' }}>
                        <span className={heatmapClass(p.regular_util.effective_cognitive)}>
                          {fmtPct(p.regular_util.effective_cognitive, 0)}
                        </span>
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td style={{ fontWeight: 500 }}>Required Senior / Regular FTE</td>
                    {activeModel.monthly_series.map((p) => (
                      <td key={p.month} className="tnum" style={{ textAlign: 'center', fontSize: 12.5 }}>
                        {fmtNum(p.senior_required_fte, 1)} / {fmtNum(p.regular_required_fte, 1)}
                      </td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {/* 4. Per-Customer Commercials, Custom Rates & Fixed-Fee vs T&M Economics */}
      {activeModel.customership_allocations.length > 0 && (
        <section className="panel">
          <div className="panel-header">
            <div>
              <h3 className="panel-title">Customer pricing and commercial breakdown (avg / month)</h3>
              <p className="panel-subtitle">
                Per-customer Senior and Regular rate card, fixed-fee Run vs. T&amp;M Continuous Dev revenue, hours, and gross margin
              </p>
            </div>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Customer</th>
                  <th>Contract</th>
                  <th className="num">Rates (S / R)</th>
                  <th className="num">Fixed-fee rev</th>
                  <th className="num">T&amp;M rev</th>
                  <th className="num">Hours (S / R)</th>
                  <th className="num">Cost</th>
                  <th className="num">Margin %</th>
                </tr>
              </thead>
              <tbody>
                {activeModel.customership_allocations.map((a) => {
                  const cBadge =
                    a.contract_type === 'hybrid'
                      ? 'badge badge-teal'
                      : a.contract_type === 'fixed_fee'
                        ? 'badge badge-amber'
                        : 'badge badge-neutral';
                  const cLabel =
                    a.contract_type === 'hybrid'
                      ? 'Hybrid'
                      : a.contract_type === 'fixed_fee'
                        ? 'Fixed Fee'
                        : a.contract_type === 'tm_cap'
                          ? 'T&M Cap'
                          : 'Retainer';
                  return (
                    <tr key={a.customership_id}>
                      <td style={{ fontWeight: 600 }}>{a.name}</td>
                      <td>
                        <span className={cBadge}>{cLabel}</span>
                      </td>
                      <td className="num">
                        {a.senior_bill_rate_effective
                          ? `${fmtNum(a.senior_bill_rate_effective, 0)} / ${fmtNum(a.regular_bill_rate_effective ?? 0, 0)}`
                          : '—'}
                      </td>
                      <td className="num">
                        {(a.fixed_fee_revenue ?? 0) > 0
                          ? fmtCurrency(a.fixed_fee_revenue ?? 0, comparison.currency)
                          : '—'}
                      </td>
                      <td className="num">
                        {(a.tm_revenue ?? 0) > 0
                          ? fmtCurrency(a.tm_revenue ?? 0, comparison.currency)
                          : '—'}
                      </td>
                      <td className="num">
                        {fmtNum(a.senior_hours, 0)}h / {fmtNum(a.regular_hours, 0)}h
                      </td>
                      <td className="num">{fmtCurrency(a.monthly_cost, comparison.currency)}</td>
                      <td
                        className="num"
                        style={{
                          fontWeight: 600,
                          color:
                            a.margin_pct < 25
                              ? 'var(--accent-red)'
                              : a.margin_pct < 38
                                ? 'var(--accent-amber)'
                                : 'var(--accent-green)',
                        }}
                      >
                        {fmtNum(a.margin_pct, 1)}%
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
};
