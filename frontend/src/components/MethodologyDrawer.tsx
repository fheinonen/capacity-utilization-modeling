import React from 'react';
import { BookOpen, X } from 'lucide-react';
import type { AlgorithmPreset, MethodologyDoc, ModelParameters } from '../types/models';

interface Props {
  open: boolean;
  onClose: () => void;
  parameters: ModelParameters;
  methodology: MethodologyDoc[];
  onSelectPreset: (preset: AlgorithmPreset) => void;
  onChangeParameters: (next: ModelParameters) => void;
}

export const MethodologyDrawer: React.FC<Props> = ({
  open,
  onClose,
  parameters,
  methodology,
  onSelectPreset,
  onChangeParameters,
}) => {
  if (!open) return null;

  const updateParam = <K extends keyof ModelParameters>(key: K, value: ModelParameters[K]) => {
    onChangeParameters({
      ...parameters,
      preset: 'custom',
      [key]: value,
    });
  };

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <aside className="drawer-panel" onClick={(e) => e.stopPropagation()}>
        <div className="drawer-header">
          <div>
            <h2 style={{ fontSize: 16, display: 'flex', alignItems: 'center', gap: 8 }}>
              <BookOpen size={17} color="var(--accent-teal)" />
              Model Parameters &amp; Research Methodology
            </h2>
            <p style={{ fontSize: 12, color: 'var(--ink-secondary)', margin: '2px 0 0' }}>
              Tune mathematical parameters directly or apply research-calibrated presets
            </p>
          </div>
          <button className="btn btn-sm" onClick={onClose}>
            <X size={15} />
          </button>
        </div>

        <div className="drawer-body">
          {/* Preset Picker */}
          <div>
            <span className="field-label">Research Calibration Preset</span>
            <div className="segmented" style={{ width: '100%' }}>
              {(['conservative', 'balanced', 'aggressive'] as AlgorithmPreset[]).map((p) => (
                <button
                  key={p}
                  style={{ flex: 1, textTransform: 'capitalize' }}
                  className={parameters.preset === p ? 'active' : ''}
                  onClick={() => onSelectPreset(p)}
                >
                  {p}
                </button>
              ))}
            </div>
          </div>

          {/* Tunable Mathematical Parameters */}
          <div
            style={{
              background: 'var(--bg-canvas)',
              border: '1px solid var(--border-subtle)',
              borderRadius: 10,
              padding: 14,
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
            }}
          >
            <h3 style={{ fontSize: 13.5 }}>Live Algorithmic Parameters</h3>

            <div className="slider-field">
              <div className="slider-label">
                <span>Brooks&apos; Law Mentoring Factor (Senior h / Regular h)</span>
                <strong className="mono">{(parameters.mentoring_overhead_factor * 100).toFixed(0)}%</strong>
              </div>
              <input
                type="range"
                min="0.05"
                max="0.50"
                step="0.01"
                value={parameters.mentoring_overhead_factor}
                onChange={(e) => updateParam('mentoring_overhead_factor', Number(e.target.value))}
              />
            </div>

            <div className="slider-field">
              <div className="slider-label">
                <span>Weinberg Context-Switch Penalty (per extra account)</span>
                <strong className="mono">{(parameters.context_switch_penalty * 100).toFixed(1)}%</strong>
              </div>
              <input
                type="range"
                min="0.01"
                max="0.18"
                step="0.005"
                value={parameters.context_switch_penalty}
                onChange={(e) => updateParam('context_switch_penalty', Number(e.target.value))}
              />
            </div>

            <div className="slider-field">
              <div className="slider-label">
                <span>Tier 5 Max Senior Share</span>
                <strong className="mono">{Math.round(parameters.max_senior_share_tier5 * 100)}%</strong>
              </div>
              <input
                type="range"
                min="0.40"
                max="0.90"
                step="0.02"
                value={parameters.max_senior_share_tier5}
                onChange={(e) => updateParam('max_senior_share_tier5', Number(e.target.value))}
              />
            </div>

            <div className="slider-field">
              <div className="slider-label">
                <span>Kingman Arrival Variability (c_a²)</span>
                <strong className="mono">{parameters.arrival_cv_squared.toFixed(2)}</strong>
              </div>
              <input
                type="range"
                min="0.25"
                max="2.00"
                step="0.05"
                value={parameters.arrival_cv_squared}
                onChange={(e) => updateParam('arrival_cv_squared', Number(e.target.value))}
              />
            </div>

            <div className="slider-field">
              <div className="slider-label">
                <span>Monte Carlo Portfolio Correlation (ρ)</span>
                <strong className="mono">{parameters.mc_portfolio_correlation.toFixed(2)}</strong>
              </div>
              <input
                type="range"
                min="0.00"
                max="0.80"
                step="0.05"
                value={parameters.mc_portfolio_correlation}
                onChange={(e) => updateParam('mc_portfolio_correlation', Number(e.target.value))}
              />
            </div>

            <div className="slider-field">
              <div className="slider-label">
                <span>Chance-Constraint Confidence Level (1 − α)</span>
                <strong className="mono">P{Math.round(parameters.chance_constraint_confidence * 100)}</strong>
              </div>
              <input
                type="range"
                min="0.75"
                max="0.98"
                step="0.01"
                value={parameters.chance_constraint_confidence}
                onChange={(e) => updateParam('chance_constraint_confidence', Number(e.target.value))}
              />
            </div>

            <div className="slider-field">
              <div className="slider-label">
                <span>DRO Wasserstein Ambiguity Radius (ε)</span>
                <strong className="mono">{parameters.dro_wasserstein_radius.toFixed(2)}</strong>
              </div>
              <input
                type="range"
                min="0.00"
                max="0.35"
                step="0.01"
                value={parameters.dro_wasserstein_radius}
                onChange={(e) => updateParam('dro_wasserstein_radius', Number(e.target.value))}
              />
            </div>

            <div className="slider-field">
              <div className="slider-label">
                <span>MILP Senior Flexibility Band (±%)</span>
                <strong className="mono">±{Math.round(parameters.senior_flex_band * 100)}%</strong>
              </div>
              <input
                type="range"
                min="0.02"
                max="0.30"
                step="0.01"
                value={parameters.senior_flex_band}
                onChange={(e) => updateParam('senior_flex_band', Number(e.target.value))}
              />
            </div>
          </div>

          {/* Academic Equations & Citations */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <h3 style={{ fontSize: 13.5 }}>Equations &amp; Academic Foundations</h3>
            {methodology.map((doc) => (
              <div
                key={doc.model_id}
                style={{
                  border: '1px solid var(--border-subtle)',
                  borderRadius: 8,
                  padding: 12,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <strong style={{ fontSize: 13 }}>{doc.name}</strong>
                  <span className="badge badge-neutral">{doc.category}</span>
                </div>
                <p style={{ fontSize: 12, color: 'var(--ink-secondary)', margin: 0 }}>{doc.summary}</p>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  {doc.equations.map((eq, i) => (
                    <div key={i} className="formula-box">
                      {eq}
                    </div>
                  ))}
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                  {doc.citations.map((cit, i) => (
                    <div key={i}>• {cit}</div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      </aside>
    </div>
  );
};
