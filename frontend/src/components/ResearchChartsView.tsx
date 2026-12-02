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
              <h2 className="panel-title">Kingman VUT / Erlang-C Utilization Cliff</h2>
              <p className="panel-subtitle">
                Non-linear lead-time multiplier W_q / τ as effective utilization approaches 100%
              </p>
            </div>
            <span className="badge badge-teal">
              Sustainable ρ* Ceiling: {seniorCeilPct}% (Senior)
            </span>
          </div>
          <div style={{ width: '100%', height: 280 }}>
            <ResponsiveContainer>
              <AreaChart data={congestionCurve} margin={{ top: 10, right: 16, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e4e8ee" />
                <XAxis dataKey="utilization_pct" unit="%" tick={{ fontSize: 11.5 }} />
                <YAxis tick={{ fontSize: 11.5 }} unit="x" />
                <Tooltip formatter={(val: any) => `${Number(val).toFixed(2)}x`} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <ReferenceLine
                  x={seniorCeilPct}
                  stroke="#278759"
                  strokeDasharray="4 4"
                  label={{ value: `ρ* ${seniorCeilPct}%`, fill: '#278759', fontSize: 11, position: 'top' }}
                />
                <ReferenceLine
                  x={currentSeniorPct}
                  stroke="#C43E37"
                  strokeWidth={2}
                  label={{ value: `Peak ${currentSeniorPct}%`, fill: '#C43E37', fontSize: 11, position: 'insideTopRight' }}
                />
                <Area
                  type="monotone"
                  dataKey="senior_wait_multiplier"
                  name="Senior Queue Wait (Wq/τ)"
                  stroke="#0F6E6E"
                  fill="#0F6E6E"
                  fillOpacity={0.14}
                  strokeWidth={2.2}
                />
                <Area
                  type="monotone"
                  dataKey="regular_wait_multiplier"
                  name="Regular Queue Wait (Wq/τ)"
                  stroke="#2E5A88"
                  fill="#2E5A88"
                  fillOpacity={0.10}
                  strokeWidth={2}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
          <div className="kpi-sub" style={{ marginTop: 10 }}>
            <span>
              Effective c_s²: <strong className="mono">{queueModel?.diagnostics?.effective_service_cv_squared}</strong>
            </span>
            <span>
              Congestion Rework: <strong className="mono">{queueModel?.diagnostics?.total_rework_senior_hours}h Senior / {queueModel?.diagnostics?.total_rework_regular_hours}h Regular</strong>
            </span>
          </div>
        </section>

        <section className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Correlated Monte Carlo Risk Distribution</h2>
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
                <CartesianGrid strokeDasharray="3 3" stroke="#e4e8ee" />
                <XAxis dataKey="midpoint" tick={{ fontSize: 11 }} />
                <YAxis tickFormatter={(v) => `${(v * 100).toFixed(0)}%`} tick={{ fontSize: 11 }} />
                <Tooltip formatter={(v: any) => `${(Number(v) * 100).toFixed(1)}% probability`} />
                <Bar
                  dataKey="probability"
                  name="Trial Frequency"
                  fill={mcSeriesKey.startsWith('senior') ? '#0F6E6E' : '#2E5A88'}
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
              CVaR95 Deficit: {mcModel?.diagnostics?.cvar95_senior_deficit_hours}h S / {mcModel?.diagnostics?.cvar95_regular_deficit_hours}h R
            </span>
          </div>
        </section>
      </div>

      {/* Row 2: DRO Price of Robustness + Interactive Pareto Frontier */}
      <div className="two-col">
        <section className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Wasserstein DRO — Price of Robustness</h2>
              <p className="panel-subtitle">
                Required FTE &amp; worst-case shortfall hours as distributional ambiguity radius ε increases
              </p>
            </div>
            <span className="badge badge-blue">Active ε = {activeEps}</span>
          </div>
          <div style={{ width: '100%', height: 280 }}>
            <ResponsiveContainer>
              <ComposedChart data={droCurve} margin={{ top: 10, right: 16, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e4e8ee" />
                <XAxis dataKey="epsilon" tick={{ fontSize: 11.5 }} label={{ value: 'Wasserstein Radius ε', position: 'insideBottom', offset: -2, fontSize: 11 }} />
                <YAxis yAxisId="left" tick={{ fontSize: 11.5 }} unit=" FTE" />
                <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 11.5 }} unit="h" />
                <Tooltip />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <ReferenceLine yAxisId="left" x={activeEps} stroke="#C27215" strokeDasharray="4 4" />
                <Line yAxisId="left" type="monotone" dataKey="senior_required_fte" name="Robust Senior FTE" stroke="#0F6E6E" strokeWidth={2.4} dot={{ r: 3 }} />
                <Line yAxisId="left" type="monotone" dataKey="regular_required_fte" name="Robust Regular FTE" stroke="#2E5A88" strokeWidth={2.2} dot={{ r: 3 }} />
                <Bar yAxisId="right" dataKey="worst_case_shortfall_hours" name="Worst-Case Shortfall (h)" fill="#C43E37" fillOpacity={0.22} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Interactive Multi-Objective Pareto Frontier</h2>
              <p className="panel-subtitle">
                Click any non-dominated trade-off point (Margin % vs. SLA Risk %) to inspect &amp; apply its staffing plan
              </p>
            </div>
            <span className="badge badge-teal">{frontierPoints.length} Pareto Points</span>
          </div>
          <div style={{ width: '100%', height: 225 }}>
            <ResponsiveContainer>
              <ScatterChart margin={{ top: 10, right: 16, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e4e8ee" />
                <XAxis
                  type="number"
                  dataKey="sla_risk"
                  name="SLA Risk"
                  tickFormatter={(v) => `${(v * 100).toFixed(0)}%`}
                  tick={{ fontSize: 11.5 }}
                />
                <YAxis type="number" dataKey="margin_pct" name="Margin %" unit="%" tick={{ fontSize: 11.5 }} />
                <ZAxis type="number" dataKey="senior_fte" range={[60, 170]} name="Senior FTE" />
                <Tooltip
                  cursor={{ strokeDasharray: '3 3' }}
                  formatter={(value: any, name: any) =>
                    name === 'SLA Risk' ? fmtPct(Number(value)) : name === 'Margin %' ? `${Number(value).toFixed(1)}%` : `${value} FTE`
                  }
                />
                <Scatter
                  name="Pareto Frontier"
                  data={frontierPoints}
                  onClick={(pt: any) => pt?.id && setSelectedParetoId(pt.id)}
                  style={{ cursor: 'pointer' }}
                >
                  {frontierPoints.map((pt) => {
                    const isSel = inspectedPareto?.id === pt.id;
                    const fill = pt.is_knee ? '#C27215' : isSel ? '#0F6E6E' : '#2E5A88';
                    return (
                      <Cell
                        key={pt.id}
                        fill={fill}
                        stroke={isSel ? '#14191F' : '#ffffff'}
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
              style={{
                marginTop: 10,
                padding: '10px 12px',
                borderRadius: 8,
                background: 'var(--bg-canvas)',
                border: '1px solid var(--border-subtle)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                flexWrap: 'wrap',
              }}
            >
              <div>
                <div style={{ fontSize: 12.5, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Sparkles size={13} color="var(--accent-amber)" />
                  {inspectedPareto.profile}
                </div>
                <div style={{ fontSize: 12, color: 'var(--ink-secondary)', marginTop: 2 }}>
                  Staffing: <strong className="mono">{inspectedPareto.senior_fte} Senior + {inspectedPareto.regular_fte} Regular FTE</strong>{' '}
                  · Margin <strong className="mono">{fmtNum(inspectedPareto.margin_pct, 1)}%</strong>{' '}
                  · SLA Risk <span className={riskBadgeClass(inspectedPareto.sla_risk)}>{fmtPct(inspectedPareto.sla_risk)}</span>{' '}
                  · Senior Eff <strong className="mono">{fmtPct(inspectedPareto.senior_effective_util)}</strong>
                </div>
              </div>
              <button
                className="btn btn-primary btn-sm"
                onClick={() => onApplyParetoStaffing(inspectedPareto.senior_fte, inspectedPareto.regular_fte)}
              >
                <Check size={13} /> Apply to Workforce
              </button>
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
