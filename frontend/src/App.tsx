import { useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
  BookOpen,
  Briefcase,
  Copy,
  FilePlus2,
  FileSpreadsheet,
  FlaskConical,
  Save,
  Sliders,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import { api } from './api/client';
import { ComparisonDashboard } from './components/ComparisonDashboard';
import { CsvImportModal, type CsvImportTab } from './components/CsvImportModal';
import { HelpTip } from './components/HelpTip';
import { MethodologyDrawer } from './components/MethodologyDrawer';
import { PortfolioWorkforceEditor } from './components/PortfolioWorkforceEditor';
import { ResearchChartsView } from './components/ResearchChartsView';
import { TeamsRosterView } from './components/TeamsRosterView';
import { WhatIfSimulator } from './components/WhatIfSimulator';
import {
  DEFAULT_SCENARIO_DEFAULTS,
  type AlgorithmPreset,
  type CalculationMode,
  type ComparisonResponse,
  type MethodologyDoc,
  type ScenarioConfig,
  type ScenarioSummary,
} from './types/models';

type TabKey = 'overview' | 'portfolio' | 'teams' | 'research' | 'whatif';

function buildEmptyScenario(existingNames: string[], currency = 'EUR'): ScenarioConfig {
  let idx = 1;
  let name = 'New Capacity Plan';
  const taken = new Set(existingNames.map((n) => n.toLowerCase()));
  while (taken.has(name.toLowerCase())) {
    idx += 1;
    name = `New Capacity Plan ${idx}`;
  }
  return {
    id: `scen-${Math.random().toString(36).slice(2, 10)}`,
    name,
    description: 'Blank capacity & utilization workspace',
    currency,
    horizon_months: 6,
    calculation_mode: 'demand_driven',
    workforce: {
      senior: {
        fte_count: 4,
        monthly_fte_overrides: {},
        nominal_hours_per_month: 160,
        pto_holiday_pct: 0.12,
        internal_admin_pct: 0.1,
        target_utilization: 0.78,
        max_utilization: 0.92,
        bill_rate: 155,
        cost_rate: 88,
      },
      regular: {
        fte_count: 8,
        monthly_fte_overrides: {},
        nominal_hours_per_month: 160,
        pto_holiday_pct: 0.12,
        internal_admin_pct: 0.07,
        target_utilization: 0.82,
        max_utilization: 0.95,
        bill_rate: 110,
        cost_rate: 58,
      },
    },
    defaults: { ...DEFAULT_SCENARIO_DEFAULTS },
    teams: [],
    customerships: [],
    roster: [],
    parameters: {
      preset: 'balanced',
      base_senior_share_tier1: 0.12,
      max_senior_share_tier5: 0.66,
      senior_complexity_exponent: 1.35,
      regular_complexity_drag: 0.28,
      mentoring_overhead_factor: 0.22,
      context_switch_penalty: 0.075,
      arrival_cv_squared: 0.85,
      base_service_cv_squared: 0.5,
      sla_wait_threshold_ratio: 0.35,
      rework_amplification: 0.14,
      mc_trials: 2000,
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
    },
  };
}

export function App() {
  const [summaries, setSummaries] = useState<ScenarioSummary[]>([]);
  const [scenario, setScenario] = useState<ScenarioConfig | null>(null);
  const [comparison, setComparison] = useState<ComparisonResponse | null>(null);
  const [methodology, setMethodology] = useState<MethodologyDoc[]>([]);
  const [activeTab, setActiveTab] = useState<TabKey>('overview');
  const [selectedModelId, setSelectedModelId] = useState<string>('deterministic');
  const [advancedMode, setAdvancedMode] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importInitialTab, setImportInitialTab] = useState<CsvImportTab>('people');

  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [exportingXlsx, setExportingXlsx] = useState(false);
  const [computing, setComputing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const openImportModal = (tab: CsvImportTab) => {
    setImportInitialTab(tab);
    setImportModalOpen(true);
  };

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3200);
  };

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const [list, meth] = await Promise.all([api.listScenarios(), api.getMethodology()]);
        if (!mounted) return;
        setMethodology(meth);
        if (list.length > 0) {
          setSummaries(list);
          const full = await api.getScenario(list[0].id);
          if (mounted) setScenario(full);
        } else {
          const created = await api.createScenario(buildEmptyScenario([]));
          const refreshed = await api.listScenarios();
          if (mounted) {
            setSummaries(refreshed);
            setScenario(created);
          }
        }
      } catch (err: any) {
        if (mounted) setError(err.message || 'Failed to connect to backend API');
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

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

  // If user turns off Advanced Mode while on an advanced tab, return cleanly to Capacity Plan
  const toggleAdvancedMode = (nextVal: boolean) => {
    setAdvancedMode(nextVal);
    if (!nextVal && (activeTab === 'research' || activeTab === 'whatif')) {
      setActiveTab('overview');
    }
    if (!nextVal) {
      setSelectedModelId('deterministic');
    }
  };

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
      showToast(`Saved changes to "${saved.name}"`);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleNewEmpty = async () => {
    try {
      const draft = buildEmptyScenario(
        summaries.map((s) => s.name),
        scenario?.currency ?? 'EUR',
      );
      const created = await api.createScenario(draft);
      const list = await api.listScenarios();
      setSummaries(list);
      setScenario(created);
      setDirty(false);
      setActiveTab('portfolio');
      showToast(`Created blank plan "${created.name}". Add customers or import CSV.`);
    } catch (err: any) {
      setError(err.message);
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
      showToast(`Duplicated as "${cloned.name}"`);
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleDeleteScenario = async () => {
    if (!scenario) return;
    const ok = window.confirm(`Delete scenario "${scenario.name}"? This cannot be undone.`);
    if (!ok) return;
    const deletedName = scenario.name;
    try {
      await api.deleteScenario(scenario.id);
      let list = await api.listScenarios();
      if (list.length > 0) {
        const next = await api.getScenario(list[0].id);
        setSummaries(list);
        setScenario(next);
        setDirty(false);
      } else {
        // Never resurrect seed data when the user deletes the last scenario — open a fresh blank workspace
        const created = await api.createScenario(buildEmptyScenario([], scenario.currency));
        list = await api.listScenarios();
        setSummaries(list);
        setScenario(created);
        setDirty(false);
        setActiveTab('portfolio');
      }
      showToast(`Deleted "${deletedName}"`);
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleExportExcel = async () => {
    if (!scenario) return;
    setExportingXlsx(true);
    try {
      const blob = await api.exportExcel(scenario, Math.min(3, scenario.horizon_months));
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `capacity_plan_${scenario.id}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('Exported 5-sheet Excel workbook (.xlsx)');
    } catch (err: any) {
      setError(err.message || 'Excel export failed');
    } finally {
      setExportingXlsx(false);
    }
  };

  const handleSelectPreset = async (preset: AlgorithmPreset) => {
    if (!scenario) return;
    try {
      const params = await api.getPreset(preset);
      handleUpdateScenario({ ...scenario, parameters: params });
      showToast(`Applied "${preset}" preset`);
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleChangeMode = (mode: CalculationMode) => {
    if (!scenario) return;
    handleUpdateScenario({ ...scenario, calculation_mode: mode });
  };

  const handleCsvImported = async (updated: ScenarioConfig, message: string) => {
    setScenario(updated);
    setDirty(false);
    try {
      const list = await api.listScenarios();
      setSummaries(list);
    } catch {
      // non-fatal summary refresh
    }
    showToast(message);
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
    showToast(`Applied staffing: ${seniorFte} Senior + ${regularFte} Regular FTE`);
  };

  return (
    <div className="app-shell">
      {/* Clean Top Header */}
      <header className="topbar">
        <div className="brand-group">
          <div className="brand-mark" aria-hidden="true">
            <Activity size={16} />
          </div>
          <div>
            <h1 className="brand-title">Cloud Capacity Modeler</h1>
            <div className="brand-sub">Workforce utilization, team balance, and commercial margin</div>
          </div>
        </div>

        <div className="topbar-controls">
          <select
            id="scenario-selector"
            className="scenario-select"
            value={scenario?.id ?? ''}
            onChange={(e) => handleSelectScenario(e.target.value)}
            aria-label="Select scenario"
          >
            {summaries.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.horizon_months} mo, {s.customership_count} customers)
              </option>
            ))}
          </select>

          <button
            id="btn-new-empty"
            className="btn"
            onClick={handleNewEmpty}
            title="Start a blank scenario with zero sample customers or people"
          >
            <FilePlus2 size={14} /> New blank
          </button>

          <button id="btn-clone-scenario" className="btn" onClick={handleClone} disabled={!scenario} title="Duplicate current scenario">
            <Copy size={14} /> Duplicate
          </button>

          <button
            id="btn-delete-scenario"
            className="btn btn-danger"
            onClick={handleDeleteScenario}
            disabled={!scenario}
            title="Delete current scenario"
          >
            <Trash2 size={14} /> Delete
          </button>

          <span className="topbar-divider" aria-hidden="true" />

          <button
            id="btn-import-csv"
            className="btn"
            onClick={() => openImportModal(activeTab === 'teams' ? 'people' : 'customerships')}
            disabled={!scenario}
            title="Import people or customers from CSV"
          >
            <Upload size={14} /> Import CSV
          </button>

          <button
            id="btn-save-scenario"
            className={dirty ? 'btn btn-primary' : 'btn'}
            onClick={handleSave}
            disabled={saving || !scenario}
          >
            <Save size={14} /> {saving ? 'Saving…' : dirty ? 'Save changes' : 'Saved'}
          </button>

          <button
            id="btn-export-excel"
            className="btn btn-primary"
            onClick={handleExportExcel}
            disabled={exportingXlsx || !scenario}
            title="Download 5-sheet Excel workbook with live formulas"
          >
            <FileSpreadsheet size={14} /> {exportingXlsx ? 'Exporting…' : 'Export Excel'}
          </button>
        </div>
      </header>

      {/* Architectural Underline Navigation */}
      <div className="control-ribbon">
        <nav className="nav-tabs" aria-label="Workspace views">
          <button
            id="tab-overview"
            className={`nav-tab ${activeTab === 'overview' ? 'active' : ''}`}
            onClick={() => setActiveTab('overview')}
          >
            <BarChart3 size={15} /> Capacity plan
          </button>
          <button
            id="tab-portfolio"
            className={`nav-tab ${activeTab === 'portfolio' ? 'active' : ''}`}
            onClick={() => setActiveTab('portfolio')}
          >
            <Briefcase size={15} /> Customers &amp; supply
          </button>
          <button
            id="tab-teams"
            className={`nav-tab ${activeTab === 'teams' ? 'active' : ''}`}
            onClick={() => setActiveTab('teams')}
          >
            <Users size={15} /> Teams &amp; people
          </button>

          {advancedMode && (
            <>
              <button
                id="tab-research"
                className={`nav-tab ${activeTab === 'research' ? 'active' : ''}`}
                onClick={() => setActiveTab('research')}
              >
                <Activity size={15} /> Risk &amp; frontier
              </button>
              <button
                id="tab-whatif"
                className={`nav-tab ${activeTab === 'whatif' ? 'active' : ''}`}
                onClick={() => setActiveTab('whatif')}
              >
                <Sliders size={15} /> What-if sizing
              </button>
            </>
          )}
        </nav>

        <div className="ribbon-right">
          <button
            id="btn-toggle-advanced"
            className={`btn btn-sm ${advancedMode ? 'btn-primary' : ''}`}
            onClick={() => toggleAdvancedMode(!advancedMode)}
            title="Toggle full 6-model comparison, queueing and Monte Carlo charts, and what-if simulator"
          >
            <FlaskConical size={13} />
            {advancedMode ? 'All 6 models: on' : 'All 6 models'}
          </button>

          {advancedMode && scenario && (
            <button
              id="btn-methodology-drawer"
              className="btn btn-sm"
              onClick={() => setDrawerOpen(true)}
            >
              <BookOpen size={13} />
              Model parameters ({scenario.parameters.preset})
            </button>
          )}

          <HelpTip
            title="Manager quick-start guide"
            summary="Use the tabs from left to right to plan delivery capacity, balance squads, and stress-test hiring decisions."
            bullets={[
              { label: 'Capacity plan', text: 'Your executive dashboard showing Senior/Regular load, hiring gaps, margin, and SLA risk.' },
              { label: 'Customers & supply', text: 'Edit Senior/Regular pools, rate cards, Hybrid Fixed-Fee + T&M contracts, complexity, and responsible teams.' },
              { label: 'Teams & people', text: 'Manage squads, named engineers, skill ratings, auto-optimized monthly assignments, and team rebalancing.' },
              { label: 'All 6 models toggle', text: 'Unlocks the full 6-engine matrix, Risk & frontier charts, What-if sizing simulator, and Model parameters drawer.' },
            ]}
            tip="Use Duplicate before experimenting so you can compare scenarios side by side, or Export Excel for a 5-sheet live-formula workbook."
          />
        </div>
      </div>

      {/* Main Content Workspace */}
      <main className="main-content">
        {error && <div className="banner-error">{error}</div>}

        {!scenario || !comparison ? (
          <div className="panel" style={{ textAlign: 'center', padding: 48, color: 'var(--ink-secondary)' }}>
            Loading capacity plan…
          </div>
        ) : (
          <div style={{ opacity: computing ? 0.85 : 1, transition: 'opacity 0.15s ease', display: 'flex', flexDirection: 'column', gap: 20 }}>
            {activeTab === 'overview' && (
              <ComparisonDashboard
                comparison={comparison}
                selectedModelId={selectedModelId}
                onSelectModel={setSelectedModelId}
                calculationMode={scenario.calculation_mode}
                onChangeMode={handleChangeMode}
                advancedMode={advancedMode}
                onEnableAdvanced={() => toggleAdvancedMode(true)}
              />
            )}

            {activeTab === 'portfolio' && (
              <PortfolioWorkforceEditor
                scenario={scenario}
                onChange={handleUpdateScenario}
                onOpenImport={() => openImportModal('customerships')}
              />
            )}

            {activeTab === 'teams' && (
              <TeamsRosterView
                scenario={scenario}
                onChange={handleUpdateScenario}
                onToast={showToast}
                onOpenImport={() => openImportModal('people')}
              />
            )}

            {activeTab === 'research' && advancedMode && (
              <ResearchChartsView
                comparison={comparison}
                onApplyParetoStaffing={handleApplyParetoStaffing}
              />
            )}

            {activeTab === 'whatif' && advancedMode && <WhatIfSimulator scenario={scenario} />}
          </div>
        )}
      </main>

      {scenario && (
        <>
          <MethodologyDrawer
            open={drawerOpen}
            onClose={() => setDrawerOpen(false)}
            parameters={scenario.parameters}
            methodology={methodology}
            onSelectPreset={handleSelectPreset}
            onChangeParameters={(params) => handleUpdateScenario({ ...scenario, parameters: params })}
          />
          <CsvImportModal
            open={importModalOpen}
            initialTab={importInitialTab}
            scenario={scenario}
            onClose={() => setImportModalOpen(false)}
            onImported={handleCsvImported}
          />
        </>
      )}

      {toast && <div className="banner-toast">{toast}</div>}
    </div>
  );
}

export default App;
