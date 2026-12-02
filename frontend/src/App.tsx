import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  BarChart3,
  BookOpen,
  Briefcase,
  Copy,
  Download,
  Save,
  Sliders,
  Upload,
  Users,
} from 'lucide-react';
import { api } from './api/client';
import { ComparisonDashboard } from './components/ComparisonDashboard';
import { MethodologyDrawer } from './components/MethodologyDrawer';
import { PortfolioWorkforceEditor } from './components/PortfolioWorkforceEditor';
import { ResearchChartsView } from './components/ResearchChartsView';
import { TeamsRosterView } from './components/TeamsRosterView';
import { WhatIfSimulator } from './components/WhatIfSimulator';
import type {
  AlgorithmPreset,
  CalculationMode,
  ComparisonResponse,
  MethodologyDoc,
  ScenarioConfig,
  ScenarioSummary,
} from './types/models';

type TabKey = 'overview' | 'research' | 'portfolio' | 'teams' | 'whatif';

export function App() {
  const [summaries, setSummaries] = useState<ScenarioSummary[]>([]);
  const [scenario, setScenario] = useState<ScenarioConfig | null>(null);
  const [comparison, setComparison] = useState<ComparisonResponse | null>(null);
  const [methodology, setMethodology] = useState<MethodologyDoc[]>([]);
  const [activeTab, setActiveTab] = useState<TabKey>('overview');
  const [selectedModelId, setSelectedModelId] = useState<string>('deterministic');
  const [drawerOpen, setDrawerOpen] = useState(false);

  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [computing, setComputing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const csvInputRef = useRef<HTMLInputElement | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3200);
  };

  // Bootstrap scenarios & methodology
  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const [list, meth] = await Promise.all([api.listScenarios(), api.getMethodology()]);
        if (!mounted) return;
        setSummaries(list);
        setMethodology(meth);
        if (list.length > 0) {
          const full = await api.getScenario(list[0].id);
          if (mounted) setScenario(full);
        }
      } catch (err: any) {
        if (mounted) setError(err.message || 'Failed to connect to backend API');
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  // Re-run all 6 engines whenever scenario changes (debounced 180ms)
  useEffect(() => {
    if (!scenario) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      setComputing(true);
      setError(null);
      try {
        const res = await api.compareModels(scenario);
        if (!cancelled) setComparison(res);
      } catch (err: any) {
        if (!cancelled) setError(err.message || 'Modeling engine error');
      } finally {
        if (!cancelled) setComputing(false);
      }
    }, 180);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [scenario]);

  const handleSelectScenario = async (id: string) => {
    try {
      const full = await api.getScenario(id);
      setScenario(full);
      setDirty(false);
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleUpdateScenario = (next: ScenarioConfig) => {
    setScenario(next);
    setDirty(true);
  };

  const handleSave = async () => {
    if (!scenario) return;
    setSaving(true);
    try {
      const saved = await api.updateScenario(scenario.id, scenario);
      setScenario(saved);
      setDirty(false);
      const list = await api.listScenarios();
      setSummaries(list);
      showToast(`Saved scenario "${saved.name}"`);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleClone = async () => {
    if (!scenario) return;
    try {
      const cloned = await api.cloneScenario(scenario.id);
      const list = await api.listScenarios();
      setSummaries(list);
      setScenario(cloned);
      setDirty(false);
      showToast(`Cloned scenario as "${cloned.name}"`);
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleSelectPreset = async (preset: AlgorithmPreset) => {
    if (!scenario) return;
    try {
      const params = await api.getPreset(preset);
      handleUpdateScenario({ ...scenario, parameters: params });
      showToast(`Applied "${preset}" algorithmic preset`);
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleChangeMode = (mode: CalculationMode) => {
    if (!scenario) return;
    handleUpdateScenario({ ...scenario, calculation_mode: mode });
  };

  const handleExportJson = () => {
    if (!scenario) return;
    const blob = new Blob([JSON.stringify(scenario, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${scenario.id}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportCsv = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !scenario) return;
    try {
      const updated = await api.importCustomershipsCsv(scenario.id, file, false);
      setScenario(updated);
      setDirty(false);
      showToast(`Imported customerships from ${file.name}`);
    } catch (err: any) {
      setError(err.message);
    } finally {
      e.target.value = '';
    }
  };

  const handleApplyParetoStaffing = (seniorFte: number, regularFte: number) => {
    if (!scenario) return;
    handleUpdateScenario({
      ...scenario,
      workforce: {
        ...scenario.workforce,
        senior: { ...scenario.workforce.senior, fte_count: seniorFte },
        regular: { ...scenario.workforce.regular, fte_count: regularFte },
      },
    });
    showToast(`Applied Pareto staffing: ${seniorFte} Senior + ${regularFte} Regular FTE`);
  };

  return (
    <div className="app-shell">
      {/* Top Global Header Bar */}
      <header className="topbar">
        <div className="brand-group">
          <div className="brand-mark">
            <Activity size={19} />
          </div>
          <div>
            <h1 className="brand-title">Capacity &amp; Utilization Modeler</h1>
            <div className="brand-sub">
              6-Algorithm Research Engine · Teams, Weighted Skills &amp; Mandatory Roster MILP
            </div>
          </div>
        </div>

        <div className="topbar-controls">
          <select
            id="scenario-selector"
            className="scenario-select"
            value={scenario?.id ?? ''}
            onChange={(e) => handleSelectScenario(e.target.value)}
            aria-label="Select Scenario"
          >
            {summaries.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.horizon_months}m · {s.customership_count} accts)
              </option>
            ))}
          </select>

          <button
            id="btn-save-scenario"
            className={dirty ? 'btn btn-primary' : 'btn btn-dark'}
            onClick={handleSave}
            disabled={saving || !scenario}
          >
            <Save size={14} /> {saving ? 'Saving…' : dirty ? 'Save Changes' : 'Saved'}
          </button>

          <button id="btn-clone-scenario" className="btn btn-dark" onClick={handleClone} disabled={!scenario}>
            <Copy size={14} /> Clone
          </button>

          {scenario && (
            <a className="btn btn-dark" href={api.exportCsvUrl(scenario.id)} download>
              <Download size={14} /> CSV
            </a>
          )}

          <button className="btn btn-dark" onClick={handleExportJson} disabled={!scenario}>
            <Download size={14} /> JSON
          </button>

          <button className="btn btn-dark" onClick={() => csvInputRef.current?.click()} disabled={!scenario}>
            <Upload size={14} /> Import CSV
          </button>
          <input
            ref={csvInputRef}
            type="file"
            accept=".csv"
            style={{ display: 'none' }}
            onChange={handleImportCsv}
          />
        </div>
      </header>

      {/* Secondary Navigation & Calculation Mode Ribbon */}
      <div className="control-ribbon">
        <nav className="nav-tabs" aria-label="Workspace Views">
          <button
            id="tab-overview"
            className={`nav-tab ${activeTab === 'overview' ? 'active' : ''}`}
            onClick={() => setActiveTab('overview')}
          >
            <BarChart3 size={15} /> Overview &amp; 6-Model Matrix
          </button>
          <button
            id="tab-research"
            className={`nav-tab ${activeTab === 'research' ? 'active' : ''}`}
            onClick={() => setActiveTab('research')}
          >
            <Activity size={15} /> Queueing · MC · DRO · Pareto
          </button>
          <button
            id="tab-portfolio"
            className={`nav-tab ${activeTab === 'portfolio' ? 'active' : ''}`}
            onClick={() => setActiveTab('portfolio')}
          >
            <Briefcase size={15} /> Portfolio &amp; Workforce
          </button>
          <button
            id="tab-teams"
            className={`nav-tab ${activeTab === 'teams' ? 'active' : ''}`}
            onClick={() => setActiveTab('teams')}
          >
            <Users size={15} /> Teams &amp; Roster MILP
          </button>
          <button
            id="tab-whatif"
            className={`nav-tab ${activeTab === 'whatif' ? 'active' : ''}`}
            onClick={() => setActiveTab('whatif')}
          >
            <Sliders size={15} /> What-If &amp; Headroom
          </button>
        </nav>

        <div className="ribbon-right">
          {scenario && (
            <>
              <div className="segmented" title="Calculation workflow mode">
                {(
                  [
                    ['demand_driven', 'Demand Sizing'],
                    ['supply_constrained', 'Supply Cap'],
                    ['target_utilization', 'Target Util'],
                  ] as [CalculationMode, string][]
                ).map(([mode, label]) => (
                  <button
                    key={mode}
                    className={scenario.calculation_mode === mode ? 'active' : ''}
                    onClick={() => handleChangeMode(mode)}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <button
                id="btn-methodology-drawer"
                className="btn"
                onClick={() => setDrawerOpen(true)}
              >
                <BookOpen size={14} />
                Parameters ({scenario.parameters.preset})
              </button>
            </>
          )}
        </div>
      </div>

      {/* Main Content Workspace */}
      <main className="main-content">
        {error && <div className="banner-error">{error}</div>}

        {!scenario || !comparison ? (
          <div className="panel" style={{ textAlign: 'center', padding: 48, color: 'var(--ink-secondary)' }}>
            Loading algorithmic modeling engines…
          </div>
        ) : (
          <div style={{ opacity: computing ? 0.85 : 1, transition: 'opacity 0.15s ease', display: 'flex', flexDirection: 'column', gap: 20 }}>
            {activeTab === 'overview' && (
              <ComparisonDashboard
                comparison={comparison}
                selectedModelId={selectedModelId}
                onSelectModel={setSelectedModelId}
              />
            )}

            {activeTab === 'research' && (
              <ResearchChartsView
                comparison={comparison}
                onApplyParetoStaffing={handleApplyParetoStaffing}
              />
            )}

            {activeTab === 'portfolio' && (
              <PortfolioWorkforceEditor scenario={scenario} onChange={handleUpdateScenario} />
            )}

            {activeTab === 'teams' && (
              <TeamsRosterView
                scenario={scenario}
                onChange={handleUpdateScenario}
                onToast={showToast}
              />
            )}

            {activeTab === 'whatif' && <WhatIfSimulator scenario={scenario} />}
          </div>
        )}
      </main>

      {/* Progressive Disclosure Methodology & Parameter Tuning Drawer */}
      {scenario && (
        <MethodologyDrawer
          open={drawerOpen}
          onClose={() => setDrawerOpen(false)}
          parameters={scenario.parameters}
          methodology={methodology}
          onSelectPreset={handleSelectPreset}
          onChangeParameters={(params) => handleUpdateScenario({ ...scenario, parameters: params })}
        />
      )}

      {toast && <div className="banner-toast">{toast}</div>}
    </div>
  );
}

export default App;
