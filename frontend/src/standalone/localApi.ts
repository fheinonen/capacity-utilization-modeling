import type {
  AlgorithmPreset,
  BudgetType,
  ComparisonResponse,
  ContractType,
  Customership,
  MethodologyDoc,
  ModelParameters,
  RosterAssignmentResponse,
  ScenarioConfig,
  ScenarioSummary,
  TeamBalanceResponse,
  WhatIfRequest,
  WhatIfResponse,
} from '../types/models';
import {
  balanceTeamsLocal,
  runAllModelsLocal,
  runWhatIfLocal,
  solveRosterLocal,
} from './engine';
import { buildExcelWorkbookLocal } from './excelExport';
import { getMethodologyDocs, getSeedScenarios, presetParameters } from './seedData';

const STORAGE_KEY = 'cloud_capacity_modeler_scenarios_v1';

function loadAll(): ScenarioConfig[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {
    // ignore storage errors on restricted file:// environments
  }
  const seeds = getSeedScenarios();
  saveAll(seeds);
  return seeds;
}

function saveAll(scenarios: ScenarioConfig[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(scenarios));
  } catch {
    // ignore quota/file:// storage restrictions gracefully
  }
}

function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      cells.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur);
  return cells;
}

function parseSkillWeights(raw: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const part of (raw || '').split(';')) {
    const item = part.trim();
    if (!item) continue;
    const [k, v] = item.split(':');
    const val = v ? parseFloat(v) : 1;
    out[k.trim()] = Number.isFinite(val) ? Math.max(0.1, Math.min(1, val)) : 1;
  }
  return out;
}

export const localApi = {
  listScenarios: async (): Promise<ScenarioSummary[]> =>
    loadAll().map((s) => ({
      id: s.id,
      name: s.name,
      description: s.description,
      currency: s.currency,
      horizon_months: s.horizon_months,
      customership_count: s.customerships.length,
      senior_fte: s.workforce.senior.fte_count,
      regular_fte: s.workforce.regular.fte_count,
      updated_at: s.updated_at,
    })),

  getScenario: async (id: string): Promise<ScenarioConfig> => {
    const found = loadAll().find((s) => s.id === id);
    if (!found) throw new Error(`Scenario '${id}' not found`);
    return structuredClone(found);
  },

  createScenario: async (scenario: ScenarioConfig): Promise<ScenarioConfig> => {
    const list = loadAll();
    const now = new Date().toISOString();
    const next: ScenarioConfig = {
      ...structuredClone(scenario),
      id: list.some((s) => s.id === scenario.id) ? `scen-${Math.random().toString(36).slice(2, 9)}` : scenario.id,
      created_at: now,
      updated_at: now,
    };
    saveAll([next, ...list]);
    return next;
  },

  updateScenario: async (id: string, scenario: ScenarioConfig): Promise<ScenarioConfig> => {
    const list = loadAll();
    const now = new Date().toISOString();
    const updated: ScenarioConfig = { ...structuredClone(scenario), id, updated_at: now };
    const idx = list.findIndex((s) => s.id === id);
    if (idx >= 0) list[idx] = updated;
    else list.unshift(updated);
    saveAll(list);
    return updated;
  },

  cloneScenario: async (id: string, name?: string): Promise<ScenarioConfig> => {
    const list = loadAll();
    const src = list.find((s) => s.id === id);
    if (!src) throw new Error(`Scenario '${id}' not found`);
    const now = new Date().toISOString();
    const cloned: ScenarioConfig = {
      ...structuredClone(src),
      id: `scen-${Math.random().toString(36).slice(2, 9)}`,
      name: name || `${src.name} (Copy)`,
      created_at: now,
      updated_at: now,
    };
    saveAll([cloned, ...list]);
    return cloned;
  },

  deleteScenario: async (id: string): Promise<{ status: string; id: string }> => {
    saveAll(loadAll().filter((s) => s.id !== id));
    return { status: 'deleted', id };
  },

  importScenarioJson: async (scenario: ScenarioConfig): Promise<ScenarioConfig> =>
    localApi.createScenario(scenario),

  importCustomershipsCsv: async (id: string, file: File, replace = false): Promise<ScenarioConfig> => {
    const scen = await localApi.getScenario(id);
    const text = await file.text();
    const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length < 2) throw new Error('CSV must include header row and at least one customership');
    const headers = parseCsvLine(lines[0]).map((h) => h.trim());
    const imported: Customership[] = [];

    for (let i = 1; i < lines.length; i++) {
      const vals = parseCsvLine(lines[i]);
      const row: Record<string, string> = {};
      headers.forEach((h, idx) => (row[h] = (vals[idx] ?? '').trim()));
      if (!row.name) continue;
      const tier = Math.max(1, Math.min(5, Math.round(Number(row.complexity_tier) || 3)));
      const sw = parseSkillWeights(row.required_skill_weights || '');
      const mand = (row.mandatory_member_ids || '').split(';').map((s) => s.trim()).filter(Boolean);
      imported.push({
        id: row.id || `cust-${Math.random().toString(36).slice(2, 8)}`,
        name: row.name,
        segment: row.segment || 'Cloud Platform',
        budget_type: (row.budget_type === 'hours' ? 'hours' : 'monetary') as BudgetType,
        contract_type: (['retainer', 'fixed_fee', 'tm_cap'].includes(row.contract_type) ? row.contract_type : 'retainer') as ContractType,
        monthly_budget: Math.max(1, Number(row.monthly_budget) || 20000),
        complexity_tier: tier,
        complexity_factors: {
          technical_difficulty: Number(row.technical_difficulty) || tier,
          scope_uncertainty: Number(row.scope_uncertainty) || tier,
          stakeholder_overhead: Number(row.stakeholder_overhead) || tier,
          sla_criticality: Number(row.sla_criticality) || tier,
        },
        is_ongoing: row.is_ongoing !== 'false',
        start_month: Number(row.start_month) || 1,
        end_month: Number(row.end_month) || scen.horizon_months,
        ramp_months: Number(row.ramp_months) || 0,
        priority: Number(row.priority) || 2.0,
        preferred_team_id: row.preferred_team_id || null,
        required_skills: Object.keys(sw),
        required_skill_weights: sw,
        mandatory_member_ids: mand,
        active: row.active !== 'false',
      });
    }
    scen.customerships = replace ? imported : [...scen.customerships, ...imported];
    return localApi.updateScenario(id, scen);
  },

  exportCsvUrl: () => '#',

  compareModels: async (scenario: ScenarioConfig): Promise<ComparisonResponse> =>
    runAllModelsLocal(scenario),

  runWhatIf: async (payload: WhatIfRequest): Promise<WhatIfResponse> =>
    runWhatIfLocal(payload),

  optimizeRoster: async (scenario: ScenarioConfig, month: number): Promise<RosterAssignmentResponse> =>
    solveRosterLocal(scenario, month),

  balanceTeams: async (scenario: ScenarioConfig): Promise<TeamBalanceResponse> =>
    balanceTeamsLocal(scenario),

  getMethodology: async (): Promise<MethodologyDoc[]> => getMethodologyDocs(),

  getPreset: async (preset: AlgorithmPreset): Promise<ModelParameters> => presetParameters(preset),

  exportExcel: async (scenario: ScenarioConfig, month = 1): Promise<Blob> =>
    buildExcelWorkbookLocal(scenario, month),
};
