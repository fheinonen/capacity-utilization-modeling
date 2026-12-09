import type {
  AlgorithmPreset,
  BudgetType,
  ComparisonResponse,
  ContractType,
  Customership,
  MethodologyDoc,
  ModelParameters,
  RoleTier,
  RosterAssignmentResponse,
  RosterMember,
  ScenarioConfig,
  ScenarioSummary,
  TeamBalanceResponse,
  TeamConfig,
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
const TEAM_PALETTE = ['#1B4D7E', '#2F6690', '#A85C14', '#1E6F50', '#B4342D'];

function loadAll(): ScenarioConfig[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw !== null) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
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

function detectDelimiter(headerLine: string): string {
  const semi = (headerLine.match(/;/g) || []).length;
  const comma = (headerLine.match(/,/g) || []).length;
  return semi > comma ? ';' : ',';
}

function parseCsvLine(line: string, delim: string): string[] {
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
    } else if (ch === delim && !inQuotes) {
      cells.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur);
  return cells;
}

function parseNum(raw: string, fallback: number): number {
  let cleaned = (raw || '').trim().replace(/[%€$\s]/g, '');
  if (!cleaned) return fallback;
  if (cleaned.includes(',') && !cleaned.includes('.')) cleaned = cleaned.replace(',', '.');
  const v = Number(cleaned);
  if (!Number.isFinite(v)) return fallback;
  if ((raw || '').includes('%') && v > 1) return v / 100;
  return v;
}

const KNOWN_ROSTER_META_COLS = new Set([
  'id', 'name', 'person', 'employee', 'role', 'seniority', 'team', 'team_id', 'squad',
  'fte', 'max_concurrent_accounts', 'max_accounts', 'skill_weights', 'skills',
  'pto_pct_override', 'pto', 'active',
]);

function parseSkillScore(raw: string, fallback = 4): number {
  let v = parseNum(raw, fallback);
  if (v <= 0) return 0;
  if (v < 1) v *= 5;
  return Math.round(Math.max(1, Math.min(5, v)) * 10) / 10;
}

function parseSkillWeights(raw: string): Record<string, number> {
  const out: Record<string, number> = {};
  const sep = (raw || '').includes('|') ? '|' : ';';
  for (const part of (raw || '').split(sep)) {
    const item = part.trim();
    if (!item) continue;
    const [k, v] = item.split(':');
    const sc = v ? parseSkillScore(v, 4) : 4;
    if (sc > 0) out[k.trim()] = sc;
  }
  return out;
}

function resolveOrCreateTeam(scen: ScenarioConfig, rawTeam: string): string | null {
  const ref = (rawTeam || '').trim();
  if (!ref) return null;
  const low = ref.toLowerCase();
  const existing = scen.teams.find((t) => t.id.toLowerCase() === low || t.name.toLowerCase() === low);
  if (existing) return existing.id;
  const fresh: TeamConfig = {
    id: `team-${Math.random().toString(36).slice(2, 8)}`,
    name: ref,
    description: 'Imported from CSV',
    color: TEAM_PALETTE[scen.teams.length % TEAM_PALETTE.length],
    target_senior_ratio: 0.35,
    target_skill_weights: { AWS: 4, Azure: 4, 'Google Cloud': 3.5, Kubernetes: 4 },
  };
  scen.teams.push(fresh);
  return fresh.id;
}

function resolveMandatoryMembers(scen: ScenarioConfig, raw: string): string[] {
  const sep = (raw || '').includes('|') ? '|' : ';';
  const out: string[] = [];
  for (const token of (raw || '').split(sep)) {
    const t = token.trim();
    if (!t) continue;
    const low = t.toLowerCase();
    const match = scen.roster.find((m) => m.id.toLowerCase() === low || m.name.toLowerCase() === low);
    out.push(match ? match.id : t);
  }
  return Array.from(new Set(out));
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

  importRosterCsv: async (
    id: string,
    file: File,
    replace = false,
    syncPools = true,
  ): Promise<ScenarioConfig> => {
    const scen = await localApi.getScenario(id);
    const text = await file.text();
    const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length < 2) throw new Error('CSV must include a header row and at least one person');
    const delim = detectDelimiter(lines[0]);
    const cleanHeader = (h: string) => h.trim().toLowerCase().split('(')[0].replace(/\*+$/, '').trim();
    const rawHeaders = parseCsvLine(lines[0], delim).map((h) => h.trim());
    const headers = rawHeaders.map(cleanHeader);
    const imported: RosterMember[] = [];

    for (let i = 1; i < lines.length; i++) {
      const vals = parseCsvLine(lines[i], delim);
      const row: Record<string, string> = {};
      headers.forEach((h, idx) => (row[h] = (vals[idx] ?? '').trim()));
      const name = row.name || row.person || row.employee || '';
      if (!name) continue;
      const roleRaw = (row.role || row.seniority || 'regular').toLowerCase();
      const role: RoleTier = /^(sen|sr|lead|prin)/.test(roleRaw) ? 'senior' : 'regular';
      const teamId = resolveOrCreateTeam(scen, row.team || row.team_id || row.squad || '');
      const defs = scen.defaults ?? {
        default_max_concurrent_accounts: 3,
        default_member_fte: 1.0,
        default_contract_type: 'retainer' as ContractType,
        default_monthly_budget: 25000,
        default_complexity_tier: 3,
        default_skill_level: 3.0,
      };
      let fte = parseNum(row.fte || '', defs.default_member_fte);
      if (fte > 1) fte /= 100;
      fte = Math.max(0.2, Math.min(1, Math.round(fte * 100) / 100));
      const maxAccts = Math.max(
        0,
        Math.min(99, Math.round(parseNum(row.max_concurrent_accounts || row.max_accounts || '', defs.default_max_concurrent_accounts))),
      );
      const sw = parseSkillWeights(row.skill_weights || row.skills || '');
      // Wide Skill Matrix columns (any extra numeric 1-5 column becomes a skill!)
      rawHeaders.forEach((origKey, idx) => {
        if (!origKey || KNOWN_ROSTER_META_COLS.has(cleanHeader(origKey))) return;
        const vStr = (vals[idx] ?? '').trim();
        if (!vStr) return;
        const num = parseNum(vStr, -1);
        if (num > 0) sw[origKey] = parseSkillScore(vStr, 4);
      });
      const ptoRaw = row.pto_pct_override || row.pto || '';
      const ptoVal = ptoRaw ? Math.max(0, Math.min(0.5, parseNum(ptoRaw, 0.12))) : null;

      imported.push({
        id: row.id || `emp-${Math.random().toString(36).slice(2, 8)}`,
        name,
        role,
        team_id: teamId,
        fte,
        skills: Object.keys(sw),
        skill_weights: sw,
        max_concurrent_accounts: maxAccts,
        pto_pct_override: ptoVal,
        active: !['false', '0', 'no'].includes((row.active || 'true').toLowerCase()),
      });
    }
    if (!imported.length) throw new Error("No valid people rows found in CSV (requires a 'name' column)");
    scen.roster = replace ? imported : [...scen.roster, ...imported];
    if (syncPools) {
      const activeR = scen.roster.filter((m) => m.active);
      const sFte = activeR.filter((m) => m.role === 'senior').reduce((a, m) => a + m.fte, 0);
      const rFte = activeR.filter((m) => m.role === 'regular').reduce((a, m) => a + m.fte, 0);
      if (sFte > 0) scen.workforce.senior.fte_count = Math.round(sFte * 100) / 100;
      if (rFte > 0) scen.workforce.regular.fte_count = Math.round(rFte * 100) / 100;
    }
    return localApi.updateScenario(id, scen);
  },

  importCustomershipsCsv: async (id: string, file: File, replace = false): Promise<ScenarioConfig> => {
    const scen = await localApi.getScenario(id);
    const defs = scen.defaults ?? {
      default_max_concurrent_accounts: 3,
      default_member_fte: 1.0,
      default_contract_type: 'retainer' as ContractType,
      default_monthly_budget: 25000,
      default_complexity_tier: 3,
      default_skill_level: 3.0,
    };
    const text = await file.text();
    const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length < 2) throw new Error('CSV must include header row and at least one customership');
    const delim = detectDelimiter(lines[0]);
    const headers = parseCsvLine(lines[0], delim).map((h) =>
      h.trim().toLowerCase().split('(')[0].replace(/\*+$/, '').trim(),
    );
    const imported: Customership[] = [];

    for (let i = 1; i < lines.length; i++) {
      const vals = parseCsvLine(lines[i], delim);
      const row: Record<string, string> = {};
      headers.forEach((h, idx) => (row[h] = (vals[idx] ?? '').trim()));
      const name = row.name || row.customership || row.customer || row.account || '';
      if (!name) continue;
      const tier = Math.max(1, Math.min(5, Math.round(parseNum(row.complexity_tier || row.complexity || '', defs.default_complexity_tier))));
      const parsedSw = parseSkillWeights(row.required_skill_weights || row.skills || '');
      const dSk = defs.default_skill_level;
      const sw = Object.keys(parsedSw).length
        ? parsedSw
        : { AWS: dSk, Azure: dSk, 'Google Cloud': dSk, Kubernetes: dSk };
      const rawTeams =
        row.responsible_team_ids ||
        row.responsible_teams ||
        row.teams ||
        row.preferred_team_id ||
        row.preferred_team ||
        row.team ||
        '';
      const respTeamIds: string[] = [];
      for (const tok of rawTeams.split(/[;|]/)) {
        const tid = resolveOrCreateTeam(scen, tok);
        if (tid && !respTeamIds.includes(tid)) respTeamIds.push(tid);
      }
      const teamId = respTeamIds[0] ?? null;
      const mand = resolveMandatoryMembers(scen, row.mandatory_member_ids || row.mandatory_people || row.mandatory || '');
      const bTypeRaw = (row.budget_type || 'monetary').toLowerCase();
      const cTypeRaw = (row.contract_type || '').toLowerCase().replace(/[-\s]+/g, '_');
      const optPos = (...keys: string[]): number | null => {
        for (const k of keys) {
          const s = (row[k] || '').trim();
          if (s) {
            const v = parseNum(s, -1);
            if (v > 0) return v;
          }
        }
        return null;
      };
      const ffRev = optPos('fixed_fee_revenue', 'fixed_fee', 'fixed_revenue');
      const ffHours = optPos('fixed_fee_hours', 'fixed_hours', 'run_hours');
      const tmBud = optPos('tm_budget', 't_m_budget', 'variable_budget');
      const tmBTypeRaw = (row.tm_budget_type || bTypeRaw || 'monetary').toLowerCase();
      const sRateOv = optPos('senior_bill_rate', 'senior_rate');
      const rRateOv = optPos('regular_bill_rate', 'regular_rate');

      const contractType: ContractType = (['retainer', 'fixed_fee', 'tm_cap', 'hybrid'].includes(cTypeRaw)
        ? cTypeRaw
        : ffRev != null && tmBud != null
          ? 'hybrid'
          : ffRev != null
            ? 'fixed_fee'
            : defs.default_contract_type) as ContractType;

      const fallbackBudget = ffRev || tmBud ? (ffRev ?? 0) + (tmBud ?? 0) : defs.default_monthly_budget;

      imported.push({
        id: row.id || `cust-${Math.random().toString(36).slice(2, 8)}`,
        name,
        segment: row.segment || 'Cloud Platform',
        budget_type: (bTypeRaw.startsWith('h') ? 'hours' : 'monetary') as BudgetType,
        contract_type: contractType,
        monthly_budget: Math.max(1, parseNum(row.monthly_budget || row.budget || '', fallbackBudget)),
        fixed_fee_revenue: ffRev,
        fixed_fee_hours: ffHours,
        tm_budget: tmBud,
        tm_budget_type: (tmBTypeRaw.startsWith('h') ? 'hours' : 'monetary') as BudgetType,
        senior_bill_rate: sRateOv,
        regular_bill_rate: rRateOv,
        complexity_tier: tier,
        complexity_factors: {
          technical_difficulty: Math.max(1, Math.min(5, parseNum(row.technical_difficulty || '', tier))),
          scope_uncertainty: Math.max(1, Math.min(5, parseNum(row.scope_uncertainty || '', tier))),
          stakeholder_overhead: Math.max(1, Math.min(5, parseNum(row.stakeholder_overhead || '', tier))),
          sla_criticality: Math.max(1, Math.min(5, parseNum(row.sla_criticality || '', tier))),
        },
        is_ongoing: !['false', '0', 'no'].includes((row.is_ongoing || 'true').toLowerCase()),
        start_month: Math.max(1, Math.round(parseNum(row.start_month || '1', 1))),
        end_month: Math.max(1, Math.round(parseNum(row.end_month || String(scen.horizon_months), scen.horizon_months))),
        ramp_months: Math.max(0, Math.min(6, Math.round(parseNum(row.ramp_months || '0', 0)))),
        priority: Math.max(0.1, Math.min(5, parseNum(row.priority || '2.5', 2.5))),
        preferred_team_id: teamId,
        responsible_team_ids: respTeamIds,
        required_skills: Object.keys(sw),
        required_skill_weights: sw,
        mandatory_member_ids: mand,
        active: !['false', '0', 'no'].includes((row.active || 'true').toLowerCase()),
      });
    }
    if (!imported.length) throw new Error("No valid customership rows found in CSV (requires a 'name' column)");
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
