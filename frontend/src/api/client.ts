import { localApi } from '../standalone/localApi';
import type {
  AlgorithmPreset,
  ComparisonResponse,
  MethodologyDoc,
  ModelParameters,
  RosterAssignmentResponse,
  ScenarioConfig,
  ScenarioSummary,
  TeamBalanceResponse,
  WhatIfRequest,
  WhatIfResponse,
} from '../types/models';

const API_BASE = import.meta.env.VITE_API_BASE ?? '';

export const IS_STANDALONE =
  import.meta.env.VITE_STANDALONE === 'true' ||
  (typeof window !== 'undefined' && window.location.protocol === 'file:');

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
    ...init,
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`API ${res.status}: ${text || res.statusText}`);
  }
  return res.json() as Promise<T>;
}

const remoteApi = {
  listScenarios: () => request<ScenarioSummary[]>('/api/scenarios'),
  getScenario: (id: string) => request<ScenarioConfig>(`/api/scenarios/${encodeURIComponent(id)}`),
  createScenario: (scenario: ScenarioConfig) =>
    request<ScenarioConfig>('/api/scenarios', {
      method: 'POST',
      body: JSON.stringify(scenario),
    }),
  updateScenario: (id: string, scenario: ScenarioConfig) =>
    request<ScenarioConfig>(`/api/scenarios/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(scenario),
    }),
  cloneScenario: (id: string, name?: string) =>
    request<ScenarioConfig>(
      `/api/scenarios/${encodeURIComponent(id)}/clone${name ? `?name=${encodeURIComponent(name)}` : ''}`,
      { method: 'POST' },
    ),
  deleteScenario: (id: string) =>
    request<{ status: string; id: string }>(`/api/scenarios/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  importScenarioJson: (scenario: ScenarioConfig) =>
    request<ScenarioConfig>('/api/scenarios/import/json', {
      method: 'POST',
      body: JSON.stringify(scenario),
    }),
  importRosterCsv: async (
    id: string,
    file: File,
    replace = false,
    syncPools = true,
  ): Promise<ScenarioConfig> => {
    const form = new FormData();
    form.append('file', file);
    const res = await fetch(
      `${API_BASE}/api/scenarios/${encodeURIComponent(id)}/import/roster-csv?replace=${replace}&sync_pools=${syncPools}`,
      { method: 'POST', body: form },
    );
    if (!res.ok) {
      throw new Error(`People CSV import failed (${res.status}): ${await res.text()}`);
    }
    return res.json() as Promise<ScenarioConfig>;
  },
  importCustomershipsCsv: async (id: string, file: File, replace = false): Promise<ScenarioConfig> => {
    const form = new FormData();
    form.append('file', file);
    const res = await fetch(
      `${API_BASE}/api/scenarios/${encodeURIComponent(id)}/import/csv?replace=${replace}`,
      { method: 'POST', body: form },
    );
    if (!res.ok) {
      throw new Error(`CSV import failed (${res.status}): ${await res.text()}`);
    }
    return res.json() as Promise<ScenarioConfig>;
  },
  exportCsvUrl: (id: string) => `${API_BASE}/api/scenarios/${encodeURIComponent(id)}/export/csv`,

  compareModels: (scenario: ScenarioConfig) =>
    request<ComparisonResponse>('/api/modeling/compare', {
      method: 'POST',
      body: JSON.stringify(scenario),
    }),
  runWhatIf: (payload: WhatIfRequest) =>
    request<WhatIfResponse>('/api/modeling/what-if', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  optimizeRoster: (scenario: ScenarioConfig, month: number) =>
    request<RosterAssignmentResponse>(`/api/modeling/roster-assign?month=${month}`, {
      method: 'POST',
      body: JSON.stringify(scenario),
    }),
  balanceTeams: (scenario: ScenarioConfig) =>
    request<TeamBalanceResponse>('/api/modeling/teams/balance', {
      method: 'POST',
      body: JSON.stringify(scenario),
    }),
  getMethodology: () => request<MethodologyDoc[]>('/api/modeling/methodology'),
  getPreset: (preset: AlgorithmPreset) =>
    request<ModelParameters>(`/api/modeling/presets/${encodeURIComponent(preset)}`),
  exportExcel: async (scenario: ScenarioConfig, month = 1): Promise<Blob> => {
    const res = await fetch(`${API_BASE}/api/modeling/export/xlsx?month=${month}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(scenario),
    });
    if (!res.ok) {
      throw new Error(`Excel export failed (${res.status}): ${await res.text()}`);
    }
    return res.blob();
  },
};

export const api = IS_STANDALONE ? localApi : remoteApi;
