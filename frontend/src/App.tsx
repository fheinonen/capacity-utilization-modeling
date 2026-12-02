import { useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
  BookOpen,
  Briefcase,
  Copy,
  FileSpreadsheet,
  FlaskConical,
  Save,
  Sliders,
  Upload,
  Users,
} from 'lucide-react';
import { api } from './api/client';
import { ComparisonDashboard } from './components/ComparisonDashboard';
import { CsvImportModal, type CsvImportTab } from './components/CsvImportModal';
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

type TabKey = 'overview' | 'portfolio' | 'teams' | 'research' | 'whatif';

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
      showToast(`Saved "${saved.name}"`);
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
      showToast(`Cloned as "${cloned.name}"`);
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
          <div className="brand-mark">
            <Activity size={19} />
          </div>
          <div>
            <h1 className="brand-title">Cloud Capacity Modeler</h1>
            <div className="brand-sub">Senior &amp; Regular Utilization, Balanced Squads &amp; Excel Export</div>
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
            id="btn-export-excel"
            className="btn btn-primary"
            onClick={handleExportExcel}
            disabled={exportingXlsx || !scenario}
            title="Download live 5-sheet Excel workbook (.xlsx) with formulas"
          >
            <FileSpreadsheet size={14} /> {exportingXlsx ? 'Exporting…' : 'Export Excel'}
          </button>

          <button
            id="btn-save-scenario"
            className={dirty ? 'btn btn-primary' : 'btn btn-dark'}
            onClick={handleSave}
            disabled={saving || !scenario}
          >
            <Save size={14} /> {saving ? 'Saving…' : dirty ? 'Save' : 'Saved'}
          </button>

          <button id="btn-clone-scenario" className="btn btn-dark" onClick={handleClone} disabled={!scenario} title="Clone scenario">
            <Copy size={14} /> Clone
          </button>

          <button
            id="btn-import-csv"
            className="btn btn-dark"
            onClick={() => openImportModal(activeTab === 'teams' ? 'people' : 'customerships')}
            disabled={!scenario}
            title="Import People or Customerships from CSV"
          >
            <Upload size={14} /> Import CSV
          </button>
        </div>
      </header>

      {/* Streamlined Navigation Ribbon */}
      <div className="control-ribbon">
        <nav className="nav-tabs" aria-label="Workspace Views">
          <button
            id="tab-overview"
            className={`nav-tab ${activeTab === 'overview' ? 'active' : ''}`}
            onClick={() => setActiveTab('overview')}
          >
            <BarChart3 size={15} /> Capacity Plan
          </button>
          <button
            id="tab-portfolio"
            className={`nav-tab ${activeTab === 'portfolio' ? 'active' : ''}`}
            onClick={() => setActiveTab('portfolio')}
          >
            <Briefcase size={15} /> Accounts &amp; Supply
          </button>
          <button
            id="tab-teams"
            className={`nav-tab ${activeTab === 'teams' ? 'active' : ''}`}
            onClick={() => setActiveTab('teams')}
          >
            <Users size={15} /> Teams &amp; Roster
          </button>

          {advancedMode && (
            <>
              <button
                id="tab-research"
                className={`nav-tab ${activeTab === 'research' ? 'active' : ''}`}
                onClick={() => setActiveTab('research')}
              >
                <Activity size={15} /> Research Charts
              </button>
              <button
                id="tab-whatif"
                className={`nav-tab ${activeTab === 'whatif' ? 'active' : ''}`}
                onClick={() => setActiveTab('whatif')}
              >
                <Sliders size={15} /> What-If &amp; Headroom
              </button>
            </>
          )}
        </nav>

        <div className="ribbon-right">
          <button
            id="btn-toggle-advanced"
            className={`btn btn-sm ${advancedMode ? 'btn-primary' : ''}`}
            onClick={() => toggleAdvancedMode(!advancedMode)}
            title="Show/hide all 6 research models, queueing/MC/DRO/Pareto charts, and What-If simulator"
          >
            <FlaskConical size={13} />
            {advancedMode ? 'Advanced OR: On' : 'Advanced OR'}
          </button>

          {advancedMode && scenario && (
            <button
              id="btn-methodology-drawer"
              className="btn btn-sm"
              onClick={() => setDrawerOpen(true)}
            >
              <BookOpen size={13} />
              Parameters ({scenario.parameters.preset})
            </button>
          )}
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
