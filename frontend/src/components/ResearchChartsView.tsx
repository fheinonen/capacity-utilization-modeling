import React, { useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from 'recharts';
import { Check, Sparkles } from 'lucide-react';
import type { ComparisonResponse } from '../types/models';
import { fmtNum, fmtPct, riskBadgeClass } from './FormatUtils';
import { HelpTip } from './HelpTip';

interface Props {
  comparison: ComparisonResponse;
  onApplyParetoStaffing: (seniorFte: number, regularFte: number) => void;
}

export const ResearchChartsView: React.FC<Props> = ({ comparison, onApplyParetoStaffing }) => {
  const queueModel = comparison.models.find((m) => m.model_id === 'queueing');
  const mcModel = comparison.models.find((m) => m.model_id === 'monte_carlo');
  const droModel = comparison.models.find((m) => m.model_id === 'dro');
  const paretoModel = comparison.models.find((m) => m.model_id === 'pareto');

  const [mcSeriesKey, setMcSeriesKey] = useState<'senior_fte_histogram' | 'regular_fte_histogram' | 'senior_util_histogram' | 'regular_util_histogram'>('senior_fte_histogram');

  const frontierPoints: any[] = paretoModel?.diagnostics?.frontier_points ?? [];
  const defaultKnee = frontierPoints.find((p) => p.is_knee) ?? frontierPoints[0] ?? null;
  const [selectedParetoId, setSelectedParetoId] = useState<string | null>(null);
  const inspectedPareto =
    frontierPoints.find((p) => p.id === selectedParetoId) ?? defaultKnee;

  const congestionCurve: any[] = queueModel?.diagnostics?.congestion_curve ?? [];
  const seniorCeilPct = Math.round((queueModel?.diagnostics?.sustainable_senior_ceiling ?? 0.82) * 100);
  const currentSeniorPct = Math.min(96, Math.round((queueModel?.peak_senior_effective_util ?? 0.8) * 100));

  const mcHist: any[] = mcModel?.diagnostics?.[mcSeriesKey] ?? [];
  const sPct = mcModel?.diagnostics?.senior_fte_percentiles ?? {};
  const rPct = mcModel?.diagnostics?.regular_fte_percentiles ?? {};

  const droCurve: any[] = droModel?.diagnostics?.robustness_curve ?? [];
  const activeEps = droModel?.diagnostics?.wasserstein_radius ?? 0.12;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      {/* Row 1: Kingman Queueing Cliff + Monte Carlo Risk Histogram */}
      <div className="two-col">
        <section className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title with-help">
                <span>Kingman VUT / Erlang-C utilization cliff</span>
                <HelpTip
                  title="Why queues explode near 100% utilization"
                  summary="Just like a highway jamming near capacity, incident and PR wait times grow non-linearly as effective utilization approaches 100%."
                  bullets={[
                    { label: 'Green dashed line (ρ*)', text: 'Your sustainable utilization ceiling before wait times breach SLA thresholds.' },
                    { label: 'Red line (Peak)', text: 'Where your current Senior pool actually sits in the busiest month.' },
                    { label: 'Congestion rework', text: 'Extra hours lost to rushed handoffs and rework when queues back up.' },
                  ]}
                  tip="If the red line sits to the right of the green ceiling, add Senior headroom or reduce concurrent work-in-progress."
                />
              </h2>
              <p className="panel-subtitle">
                Non-linear lead-time multiplier W_q / τ as effective utilization approaches 100%
              </p>
            </div>
            <span className="badge badge-teal">
              Sustainable ρ* ceiling: {seniorCeilPct}% (Senior)
            </span>
          </div>
          <div style={{ width: '100%', height: 280 }}>
            <ResponsiveContainer>
              <AreaChart data={congestionCurve} margin={{ top: 10, right: 16, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e4e9f0" />
                <XAxis dataKey="utilization_pct" unit="%" tick={{ fontSize: 11.5, fill: '#516071' }} />
                <YAxis tick={{ fontSize: 11.5, fill: '#516071' }} unit="x" />
                <Tooltip formatter={(val: any) => `${Number(val).toFixed(2)}x`} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <ReferenceLine
                  x={seniorCeilPct}
                  stroke="#1E6F50"
                  strokeDasharray="4 4"
                  label={{ value: `ρ* ${seniorCeilPct}%`, fill: '#1E6F50', fontSize: 11, position: 'top' }}
                />
                <ReferenceLine
                  x={currentSeniorPct}
                  stroke="#B4342D"
                  strokeWidth={2}
                  label={{ value: `Peak ${currentSeniorPct}%`, fill: '#B4342D', fontSize: 11, position: 'insideTopRight' }}
                />
                <Area
                  type="monotone"
                  dataKey="senior_wait_multiplier"
                  name="Senior queue wait (Wq/τ)"
                  stroke="#1B4D7E"
                  fill="#1B4D7E"
                  fillOpacity={0.14}
                  strokeWidth={2.2}
                />
                <Area
                  type="monotone"
                  dataKey="regular_wait_multiplier"
                  name="Regular queue wait (Wq/τ)"
                  stroke="#5E85A8"
                  fill="#5E85A8"
                  fillOpacity={0.10}
                  strokeWidth={2}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
          <div className="kpi-sub" style={{ marginTop: 10 }}>
            <span>
              Effective c_s²: <strong className="tnum">{queueModel?.diagnostics?.effective_service_cv_squared}</strong>
            </span>
            <span>
              Congestion rework: <strong className="tnum">{queueModel?.diagnostics?.total_rework_senior_hours}h Senior, {queueModel?.diagnostics?.total_rework_regular_hours}h Regular</strong>
            </span>
          </div>
        </section>

        <section className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title with-help">
                <span>Correlated Monte Carlo risk distribution</span>
                <HelpTip
                  title="Why P90 staffing exceeds the average"
                  summary="Simulates thousands of possible months where multiple customers experience scope or incident spikes at the same time (correlation ρ)."
                  bullets={[
                    { label: 'P50 (Median)', text: 'Staffing enough for a typical month, leaving a 50% chance of overload.' },
                    { label: 'P90 / P95', text: 'Staffing enough to absorb demand spikes in 90% or 95% of months.' },
                    { label: 'CVaR95 deficit', text: 'Average hours short during the worst 5% tail months (e.g. major cloud outages or simultaneous releases).' },
                  ]}
                  tip="Use P80–P90 for staffing budgets; keep contractors on standby to cover CVaR95 tail events."
                />
              </h2>
              <p className="panel-subtitle">
                {mcModel?.diagnostics?.trials?.toLocaleString()} Cholesky-correlated trials (ρ = {mcModel?.diagnostics?.portfolio_correlation})
              </p>
            </div>
            <div className="segmented">
              <button
                className={mcSeriesKey === 'senior_fte_histogram' ? 'active' : ''}
                onClick={() => setMcSeriesKey('senior_fte_histogram')}
              >
                Senior FTE
              </button>
              <button
                className={mcSeriesKey === 'regular_fte_histogram' ? 'active' : ''}
                onClick={() => setMcSeriesKey('regular_fte_histogram')}
              >
                Regular FTE
              </button>
              <button
                className={mcSeriesKey === 'senior_util_histogram' ? 'active' : ''}
                onClick={() => setMcSeriesKey('senior_util_histogram')}
              >
                Senior %
              </button>
            </div>
          </div>
          <div style={{ width: '100%', height: 245 }}>
            <ResponsiveContainer>
              <BarChart data={mcHist} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e4e9f0" />
                <XAxis dataKey="midpoint" tick={{ fontSize: 11, fill: '#516071' }} />
                <YAxis tickFormatter={(v) => `${(v * 100).toFixed(0)}%`} tick={{ fontSize: 11, fill: '#516071' }} />
                <Tooltip formatter={(v: any) => `${(Number(v) * 100).toFixed(1)}% probability`} />
                <Bar
                  dataKey="probability"
                  name="Trial frequency"
                  fill={mcSeriesKey.startsWith('senior') ? '#1B4D7E' : '#5E85A8'}
                  radius={[3, 3, 0, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="kpi-sub" style={{ marginTop: 10 }}>
            <span className="badge badge-teal">
              Senior P50/P80/P90/P95: {sPct.p50} / {sPct.p80} / {sPct.p90} / {sPct.p95} FTE
            </span>
            <span className="badge badge-blue">
              Regular P50/P90/P95: {rPct.p50} / {rPct.p90} / {rPct.p95} FTE
            </span>
            <span className="badge badge-amber">
              CVaR95 deficit: {mcModel?.diagnostics?.cvar95_senior_deficit_hours}h S, {mcModel?.diagnostics?.cvar95_regular_deficit_hours}h R
            </span>
          </div>
        </section>
      </div>

      {/* Row 2: DRO Price of Robustness + Interactive Pareto Frontier */}
      <div className="two-col">
        <section className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title with-help">
                <span>Wasserstein DRO robustness curve</span>
                <HelpTip
                  title="Planning when demand assumptions may be wrong"
                  summary="Distributionally Robust Optimization (DRO) stress-tests what happens if real customer behavior is harsher than your historical estimates."
                  bullets={[
                    { label: 'Radius ε (horizontal axis)', text: 'How much estimation error you guard against (0 = trust estimates blindly; 0.12 = balanced; 0.25+ = heavy uncertainty).' },
                    { label: 'Robust FTE lines', text: 'Extra headcount needed as uncertainty rises.' },
                    { label: 'Red bars', text: 'Worst-case hours short if you keep current headcount fixed.' },
                  ]}
                  tip="Helpful when onboarding brand-new customers whose true complexity or incident rate isn’t yet proven."
                />
              </h2>
              <p className="panel-subtitle">
                Required FTE and worst-case shortfall hours as distributional ambiguity radius ε increases
              </p>
            </div>
            <span className="badge badge-blue">Active ε = {activeEps}</span>
          </div>
          <div style={{ width: '100%', height: 280 }}>
            <ResponsiveContainer>
              <ComposedChart data={droCurve} margin={{ top: 10, right: 16, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e4e9f0" />
                <XAxis dataKey="epsilon" tick={{ fontSize: 11.5, fill: '#516071' }} label={{ value: 'Wasserstein radius ε', position: 'insideBottom', offset: -2, fontSize: 11 }} />
                <YAxis yAxisId="left" tick={{ fontSize: 11.5, fill: '#516071' }} unit=" FTE" />
                <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 11.5, fill: '#516071' }} unit="h" />
                <Tooltip />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <ReferenceLine yAxisId="left" x={activeEps} stroke="#A85C14" strokeDasharray="4 4" />
                <Line yAxisId="left" type="monotone" dataKey="senior_required_fte" name="Robust Senior FTE" stroke="#1B4D7E" strokeWidth={2.4} dot={{ r: 3 }} />
                <Line yAxisId="left" type="monotone" dataKey="regular_required_fte" name="Robust Regular FTE" stroke="#5E85A8" strokeWidth={2.2} dot={{ r: 3 }} />
                <Bar yAxisId="right" dataKey="worst_case_shortfall_hours" name="Worst-case shortfall (h)" fill="#B4342D" fillOpacity={0.22} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title with-help">
                <span>Interactive multi-objective Pareto frontier</span>
                <HelpTip
                  title="Balancing profit margin vs. SLA risk"
                  summary="Every dot is an efficient staffing combination (Senior + Regular FTE) where you cannot improve margin without raising SLA risk, or vice versa."
                  bullets={[
                    { label: 'Amber dot (Knee point)', text: 'The sweet spot offering the best balance of healthy margin and low SLA risk.' },
                    { label: 'Left dots', text: 'Safer staffing with lower SLA risk, at slightly lower gross margin.' },
                    { label: 'Apply to workforce', text: 'Click any dot, then click Apply to workforce to test those exact FTE numbers across the whole app.' },
                  ]}
                />
              </h2>
              <p className="panel-subtitle">
                Select any non-dominated trade-off point (margin % vs. SLA risk %) to inspect and apply its staffing plan
              </p>
            </div>
            <span className="badge badge-teal">{frontierPoints.length} Pareto points</span>
          </div>
          <div style={{ width: '100%', height: 225 }}>
            <ResponsiveContainer>
              <ScatterChart margin={{ top: 10, right: 16, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e4e9f0" />
                <XAxis
                  type="number"
                  dataKey="sla_risk"
                  name="SLA risk"
                  tickFormatter={(v) => `${(v * 100).toFixed(0)}%`}
                  tick={{ fontSize: 11.5, fill: '#516071' }}
                />
                <YAxis type="number" dataKey="margin_pct" name="Margin %" unit="%" tick={{ fontSize: 11.5, fill: '#516071' }} />
                <ZAxis type="number" dataKey="senior_fte" range={[60, 170]} name="Senior FTE" />
                <Tooltip
                  cursor={{ strokeDasharray: '3 3' }}
                  formatter={(value: any, name: any) =>
                    name === 'SLA risk' ? fmtPct(Number(value)) : name === 'Margin %' ? `${Number(value).toFixed(1)}%` : `${value} FTE`
                  }
                />
                <Scatter
                  name="Pareto frontier"
                  data={frontierPoints}
                  onClick={(pt: any) => pt?.id && setSelectedParetoId(pt.id)}
                  style={{ cursor: 'pointer' }}
                >
                  {frontierPoints.map((pt) => {
                    const isSel = inspectedPareto?.id === pt.id;
                    const fill = pt.is_knee ? '#C97A2B' : isSel ? '#1B4D7E' : '#5E85A8';
                    return (
                      <Cell
                        key={pt.id}
                        fill={fill}
                        stroke={isSel ? '#121A24' : '#ffffff'}
                        strokeWidth={isSel ? 2.5 : 1}
                      />
                    );
                  })}
                </Scatter>
              </ScatterChart>
            </ResponsiveContainer>
          </div>

          {inspectedPareto && (
            <div
              className="sub-region"
              style={{
                marginTop: 12,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                flexWrap: 'wrap',
              }}
            >
              <div>
                <div style={{ fontSize: 13, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Sparkles size={13} color="var(--accent-amber)" />
                  {inspectedPareto.profile}
                </div>
                <div className="kpi-sub" style={{ marginTop: 4 }}>
                  <span>
                    Staffing <strong className="tnum">{inspectedPareto.senior_fte} Senior + {inspectedPareto.regular_fte} Regular FTE</strong>
                  </span>
                  <span>
                    Margin <strong className="tnum">{fmtNum(inspectedPareto.margin_pct, 1)}%</strong>
                  </span>
                  <span className={riskBadgeClass(inspectedPareto.sla_risk)}>
                    SLA risk {fmtPct(inspectedPareto.sla_risk)}
                  </span>
                  <span>
                    Senior eff <strong className="tnum">{fmtPct(inspectedPareto.senior_effective_util)}</strong>
                  </span>
                </div>
              </div>
              <button
                className="btn btn-primary btn-sm"
                onClick={() => onApplyParetoStaffing(inspectedPareto.senior_fte, inspectedPareto.regular_fte)}
              >
                <Check size={13} /> Apply to workforce
              </button>
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
