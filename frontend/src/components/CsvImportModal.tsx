import React, { useRef, useState } from 'react';
import { Briefcase, Download, Upload, Users, X } from 'lucide-react';
import { api } from '../api/client';
import type { ScenarioConfig } from '../types/models';

export type CsvImportTab = 'customerships' | 'people';

interface Props {
  open: boolean;
  initialTab: CsvImportTab;
  scenario: ScenarioConfig;
  onClose: () => void;
  onImported: (updated: ScenarioConfig, message: string) => void;
}

const SAMPLE_PEOPLE_CSV = [
  'name (required),role,team,fte,max_concurrent_accounts,AWS,Azure,Google Cloud,Kubernetes',
  'Mikko Korhonen,senior,AWS & Multi-Cloud Squad,1.0,3,5,3.5,3.5,4.5',
  'Laura Nieminen,regular,AWS & Multi-Cloud Squad,1.0,3,4.5,2.5,3,3.5',
  'Sami Virtanen,senior,Kubernetes & GCP Squad,1.0,3,4,3,5,5',
  'Veera Salonen,regular,Azure Cloud Squad,0.8,2,2.5,4.5,2,3.5',
  'Minimal Optional Example,,,,,4,,,3',
].join('\n');

const SAMPLE_CUSTOMERSHIPS_CSV = [
  'name (required),budget_type,monthly_budget,complexity_tier,preferred_team,required_skill_weights,mandatory_people,is_ongoing,start_month,end_month',
  'NordBank AWS Landing Zone,monetary,48000,5,AWS & Multi-Cloud Squad,AWS:5;Azure:2;Google Cloud:1;Kubernetes:4.5,Mikko Korhonen,true,1,6',
  'KoneFlow Azure AKS Platform,hours,260,4,Kubernetes & GCP Squad,AWS:2;Azure:4.5;Google Cloud:2;Kubernetes:5,Sami Virtanen,true,1,6',
  'NordicRetail Azure Modernization,monetary,31000,2,Azure Cloud Squad,AWS:1.5;Azure:4.5;Google Cloud:1.5;Kubernetes:3,Veera Salonen,false,2,6',
  'Minimal Optional Account,,25000,3,,,,,,',
].join('\n');

function downloadCsvFile(filename: string, content: string) {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function escapeCsvCell(val: string | number | boolean | null | undefined): string {
  const s = val === null || val === undefined ? '' : String(val);
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export const CsvImportModal: React.FC<Props> = ({
  open,
  initialTab,
  scenario,
  onClose,
  onImported,
}) => {
  const [tab, setTab] = useState<CsvImportTab>(initialTab);
  const [replace, setReplace] = useState(true);
  const [syncPools, setSyncPools] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  React.useEffect(() => {
    if (open) {
      setTab(initialTab);
      setErr(null);
    }
  }, [open, initialTab]);

  if (!open) return null;

  const exportCurrentCsv = () => {
    const teamNameById = Object.fromEntries(scenario.teams.map((t) => [t.id, t.name]));
    const memberNameById = Object.fromEntries(scenario.roster.map((m) => [m.id, m.name]));

    if (tab === 'people') {
      const header = 'name,role,team,fte,max_concurrent_accounts,skill_weights,pto_pct_override,active';
      const rows = scenario.roster.map((m) =>
        [
          m.name,
          m.role,
          teamNameById[m.team_id || ''] ?? '',
          m.fte,
          m.max_concurrent_accounts,
          Object.entries(m.skill_weights)
            .map(([k, v]) => `${k}:${v}`)
            .join(';'),
          m.pto_pct_override ?? '',
          m.active,
        ]
          .map(escapeCsvCell)
          .join(','),
      );
      downloadCsvFile(`${scenario.id}_people.csv`, [header, ...rows].join('\n'));
    } else {
      const header =
        'name,budget_type,contract_type,monthly_budget,complexity_tier,preferred_team,required_skill_weights,mandatory_people,is_ongoing,start_month,end_month,priority,active';
      const rows = scenario.customerships.map((c) =>
        [
          c.name,
          c.budget_type,
          c.contract_type,
          c.monthly_budget,
          c.complexity_tier,
          teamNameById[c.preferred_team_id || ''] ?? '',
          Object.entries(c.required_skill_weights)
            .map(([k, v]) => `${k}:${v}`)
            .join(';'),
          c.mandatory_member_ids.map((id) => memberNameById[id] ?? id).join(';'),
          c.is_ongoing,
          c.start_month,
          c.end_month,
          c.priority,
          c.active,
        ]
          .map(escapeCsvCell)
          .join(','),
      );
      downloadCsvFile(`${scenario.id}_customerships.csv`, [header, ...rows].join('\n'));
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    setErr(null);
    try {
      if (tab === 'people') {
        const updated = await api.importRosterCsv(scenario.id, file, replace, syncPools);
        const sCount = updated.roster.filter((m) => m.active && m.role === 'senior').length;
        const rCount = updated.roster.filter((m) => m.active && m.role === 'regular').length;
        onImported(updated, `Imported people from ${file.name} (${sCount} Seniors, ${rCount} Regulars)`);
      } else {
        const updated = await api.importCustomershipsCsv(scenario.id, file, replace);
        onImported(updated, `Imported customerships from ${file.name} (${updated.customerships.length} total)`);
      }
      onClose();
    } catch (error: any) {
      setErr(error.message || 'CSV import failed');
    } finally {
      setBusy(false);
      e.target.value = '';
    }
  };

  return (
    <div
      className="drawer-backdrop"
      style={{ alignItems: 'center', justifyContent: 'center', padding: 12 }}
      onClick={onClose}
    >
      <div
        className="panel"
        style={{
          width: 'min(560px, 100%)',
          maxHeight: 'calc(100dvh - 24px)',
          overflowY: 'auto',
          WebkitOverflowScrolling: 'touch',
          margin: 'auto',
          padding: 18,
          boxShadow: 'var(--shadow-drawer)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="panel-header" style={{ marginBottom: 14 }}>
          <div>
            <h2 className="panel-title">Import People &amp; Customerships (CSV)</h2>
            <p className="panel-subtitle">
              Supports comma (<code>,</code>) or European semicolon (<code>;</code>) CSVs exported from Excel
            </p>
          </div>
          <button className="btn btn-sm" onClick={onClose} aria-label="Close">
            <X size={15} />
          </button>
        </div>

        {/* Entity Switcher */}
        <div className="segmented" style={{ width: '100%', marginBottom: 14 }}>
          <button
            type="button"
            style={{ flex: 1, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}
            className={tab === 'people' ? 'active' : ''}
            onClick={() => { setTab('people'); setErr(null); }}
          >
            <Users size={14} /> People (Roster)
          </button>
          <button
            type="button"
            style={{ flex: 1, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}
            className={tab === 'customerships' ? 'active' : ''}
            onClick={() => { setTab('customerships'); setErr(null); }}
          >
            <Briefcase size={14} /> Customerships (Accounts)
          </button>
        </div>

        {err && <div className="banner-error" style={{ marginBottom: 12 }}>{err}</div>}

        {/* Import Options */}
        <div
          style={{
            background: 'var(--bg-canvas)',
            border: '1px solid var(--border-subtle)',
            borderRadius: 8,
            padding: 12,
            marginBottom: 14,
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', fontSize: 12.5 }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
              <input type="radio" checked={replace} onChange={() => setReplace(true)} />
              <strong>Replace</strong> existing {tab === 'people' ? 'people' : 'customerships'}
            </label>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
              <input type="radio" checked={!replace} onChange={() => setReplace(false)} />
              <strong>Append</strong> to existing list
            </label>
          </div>

          {tab === 'people' && (
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 12.5, cursor: 'pointer' }}>
              <input type="checkbox" checked={syncPools} onChange={(e) => setSyncPools(e.target.checked)} />
              Sync Senior &amp; Regular FTE supply pools to match imported people
            </label>
          )}
        </div>

        {/* Column Guide */}
        <div style={{ fontSize: 12, color: 'var(--ink-secondary)', marginBottom: 14, lineHeight: 1.6 }}>
          <div style={{ marginBottom: 6 }}>
            <span className="badge badge-teal" style={{ marginRight: 6 }}>Only name is mandatory</span>
            All other columns are optional and can be left blank or omitted.
          </div>
          {tab === 'people' ? (
            <>
              <strong>Columns:</strong>{' '}
              <code className="mono">name*</code>, <code className="mono">role</code> (default <code>regular</code>),{' '}
              <code className="mono">team</code>, <code className="mono">fte</code> (default <code>1.0</code>),{' '}
              <code className="mono">max_concurrent_accounts</code> (default <code>3</code>)
              <br />
              • <strong>Skills (1–5)</strong>: add columns like <code>AWS, Azure, Google Cloud, Kubernetes</code> (leave blank if N/A) or use <code>skill_weights</code> (e.g. <code>AWS:5;Kubernetes:4</code>)
            </>
          ) : (
            <>
              <strong>Columns:</strong>{' '}
              <code className="mono">name*</code>, <code className="mono">monthly_budget</code> (default <code>20000</code>),{' '}
              <code className="mono">complexity_tier</code> (<code>1–5</code>, default <code>3</code>),{' '}
              <code className="mono">budget_type</code> (<code>monetary</code>/<code>hours</code>),{' '}
              <code className="mono">preferred_team</code>, <code className="mono">required_skill_weights</code>,{' '}
              <code className="mono">mandatory_people</code>
              <br />
              • Blank skills default to <code>AWS, Azure, Google Cloud, Kubernetes</code> (<code>3/5</code>). Import People first to match <code>mandatory_people</code> by name.
            </>
          )}
        </div>

        {/* Action Buttons */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() =>
                downloadCsvFile(
                  tab === 'people' ? 'template_people.csv' : 'template_customerships.csv',
                  tab === 'people' ? SAMPLE_PEOPLE_CSV : SAMPLE_CUSTOMERSHIPS_CSV,
                )
              }
            >
              <Download size={13} /> Sample Template
            </button>
            <button type="button" className="btn btn-sm" onClick={exportCurrentCsv}>
              <Download size={13} /> Export Current CSV
            </button>
          </div>

          <button
            type="button"
            className="btn btn-primary"
            disabled={busy}
            onClick={() => fileRef.current?.click()}
          >
            <Upload size={14} /> {busy ? 'Importing…' : `Choose ${tab === 'people' ? 'People' : 'Customerships'} CSV`}
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".csv,text/csv"
            style={{ display: 'none' }}
            onChange={handleFileChange}
          />
        </div>
      </div>
    </div>
  );
};
