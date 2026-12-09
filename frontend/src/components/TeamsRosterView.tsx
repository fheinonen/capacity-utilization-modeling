import React, { useEffect, useState } from 'react';
import { Check, Lock, Plus, Scale, Trash2, Upload, Users } from 'lucide-react';
import { api } from '../api/client';
import {
  DEFAULT_SCENARIO_DEFAULTS,
  type RoleTier,
  type RosterAssignmentResponse,
  type RosterMember,
  type ScenarioConfig,
  type TeamBalanceResponse,
  type TeamConfig,
} from '../types/models';
import { fmtNum, fmtPct, utilColor } from './FormatUtils';
import { HelpTip } from './HelpTip';
import { NumericInput } from './NumericInput';

interface Props {
  scenario: ScenarioConfig;
  onChange: (next: ScenarioConfig) => void;
  onToast: (msg: string) => void;
  onOpenImport?: () => void;
}

const TEAM_COLORS = ['#1B4D7E', '#2F6690', '#A85C14', '#1E6F50', '#B4342D'];

export const TeamsRosterView: React.FC<Props> = ({ scenario, onChange, onToast, onOpenImport }) => {
  const [month, setMonth] = useState(Math.min(3, scenario.horizon_months));
  const [rosterResult, setRosterResult] = useState<RosterAssignmentResponse | null>(null);
  const [balancePreview, setBalancePreview] = useState<TeamBalanceResponse | null>(null);
  const [loadingRoster, setLoadingRoster] = useState(false);
  const [loadingBalance, setLoadingBalance] = useState(false);
  const [editingMemberId, setEditingMemberId] = useState<string | null>(null);
  const [newSkillName, setNewSkillName] = useState('');
  const [newSkillScore, setNewSkillScore] = useState(4);

  const defs = { ...DEFAULT_SCENARIO_DEFAULTS, ...(scenario.defaults ?? {}) };

  const runRosterOptimizer = async () => {
    setLoadingRoster(true);
    try {
      const res = await api.optimizeRoster(scenario, month);
      setRosterResult(res);
    } catch (err: any) {
      onToast(`Roster optimizer error: ${err.message}`);
    } finally {
      setLoadingRoster(false);
    }
  };

  useEffect(() => {
    runRosterOptimizer();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scenario.id, scenario.teams, scenario.roster, scenario.customerships, month]);

  const runTeamBalancer = async () => {
    setLoadingBalance(true);
    try {
      const res = await api.balanceTeams(scenario);
      setBalancePreview(res);
    } catch (err: any) {
      onToast(`Team balancer error: ${err.message}`);
    } finally {
      setLoadingBalance(false);
    }
  };

  const applyTeamBalance = () => {
    if (!balancePreview) return;
    const updatedRoster = scenario.roster.map((m) => ({
      ...m,
      team_id: balancePreview.proposed_member_teams[m.id] ?? m.team_id,
    }));
    onChange({ ...scenario, roster: updatedRoster });
    setBalancePreview(null);
    onToast(`Applied MILP balanced teams (avg score ${balancePreview.after_avg_balance_score}/100)`);
  };

  const addTeam = () => {
    const idx = scenario.teams.length;
    const team: TeamConfig = {
      id: `team-${Math.random().toString(36).slice(2, 8)}`,
      name: `Cloud Squad ${idx + 1}`,
      description: 'Multi-cloud AWS, Azure, Google Cloud, and Kubernetes delivery squad',
      color: TEAM_COLORS[idx % TEAM_COLORS.length],
      target_senior_ratio: 0.35,
      target_skill_weights: { AWS: 4, Azure: 4, 'Google Cloud': 3.5, Kubernetes: 4.5 },
    };
    onChange({ ...scenario, teams: [...scenario.teams, team] });
  };

  const updateTeam = (id: string, patch: Partial<TeamConfig>) => {
    onChange({
      ...scenario,
      teams: scenario.teams.map((t) => (t.id === id ? { ...t, ...patch } : t)),
    });
  };

  const removeTeam = (id: string) => {
    onChange({
      ...scenario,
      teams: scenario.teams.filter((t) => t.id !== id),
      roster: scenario.roster.map((m) => (m.team_id === id ? { ...m, team_id: null } : m)),
      customerships: scenario.customerships.map((c) => {
        const cur = c.responsible_team_ids?.length
          ? c.responsible_team_ids
          : c.preferred_team_id
            ? [c.preferred_team_id]
            : [];
        const next = cur.filter((tid) => tid !== id);
        return {
          ...c,
          responsible_team_ids: next,
          preferred_team_id: next[0] ?? null,
        };
      }),
    });
  };

  const addMember = () => {
    const dSk = defs.default_skill_level;
    const fresh: RosterMember = {
      id: `emp-${Math.random().toString(36).slice(2, 8)}`,
      name: `Cloud Engineer ${scenario.roster.length + 1}`,
      role: 'regular',
      team_id: scenario.teams[0]?.id ?? null,
      fte: defs.default_member_fte,
      skills: ['AWS', 'Azure', 'Google Cloud', 'Kubernetes'],
      skill_weights: { AWS: dSk, Azure: dSk, 'Google Cloud': dSk, Kubernetes: dSk },
      max_concurrent_accounts: defs.default_max_concurrent_accounts,
      active: true,
    };
    onChange({ ...scenario, roster: [...scenario.roster, fresh] });
    setEditingMemberId(fresh.id);
  };

  const updateMember = (id: string, patch: Partial<RosterMember>) => {
    onChange({
      ...scenario,
      roster: scenario.roster.map((m) => (m.id === id ? { ...m, ...patch } : m)),
    });
  };

  const removeMember = (id: string) => {
    onChange({
      ...scenario,
      roster: scenario.roster.filter((m) => m.id !== id),
      customerships: scenario.customerships.map((c) => ({
        ...c,
        mandatory_member_ids: c.mandatory_member_ids.filter((mid) => mid !== id),
      })),
    });
  };

  const teamSummaries = rosterResult?.team_summaries ?? [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      {/* Section 1: Teams & Weighted Skill Balance */}
      <section className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title with-help">
              <Users size={17} color="var(--accent-primary)" />
              <span>Delivery teams and weighted skill balance</span>
              <HelpTip
                title="Team balance score and MILP rebalancer"
                summary="Scores each squad from 0 to 100 based on how closely its members match your target seniority mix and required cloud competencies."
                bullets={[
                  { label: 'Target SR %', text: 'Your desired Senior share inside that squad (e.g. 35%).' },
                  { label: 'Amber skill bars', text: 'Highlight competency gaps (>15% below target) where the squad may struggle or need cross-team help.' },
                  { label: 'Auto-balance teams (MILP)', text: 'Previews a mathematically balanced squad shuffle while keeping mandatory customer-pinned people with their responsible teams. Nothing changes until you click Apply rebalance.' },
                ]}
              />
            </h2>
            <p className="panel-subtitle">
              Track each squad&apos;s Senior/Regular ratio, weighted competency profile, skill gaps, and run the HiGHS MILP rebalancer
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="btn" onClick={addTeam}>
              <Plus size={14} /> Add team
            </button>
            <button className="btn btn-primary" onClick={runTeamBalancer} disabled={loadingBalance}>
              <Scale size={14} /> {loadingBalance ? 'Balancing…' : 'Auto-balance teams (MILP)'}
            </button>
          </div>
        </div>

        {balancePreview && (
          <div
            style={{
              marginBottom: 16,
              padding: '12px 14px',
              borderRadius: 'var(--radius-control)',
              background: 'var(--accent-primary-soft)',
              borderLeft: '3px solid var(--accent-primary)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              flexWrap: 'wrap',
            }}
          >
            <div>
              <div style={{ fontWeight: 600, fontSize: 13.5, color: 'var(--accent-primary)' }}>
                MILP balanced team proposal ready ({balancePreview.solver_status})
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--ink-primary)', marginTop: 2 }}>
                Avg team balance score improves from <strong className="tnum">{balancePreview.before_avg_balance_score}</strong> to{' '}
                <strong className="tnum" style={{ color: 'var(--accent-green)' }}>
                  {balancePreview.after_avg_balance_score} / 100
                </strong>{' '}
                (optimizing weighted skill coverage, target Senior ratio, and mandatory customer affinity)
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="btn btn-sm" onClick={() => setBalancePreview(null)}>
                Dismiss
              </button>
              <button className="btn btn-primary btn-sm" onClick={applyTeamBalance}>
                <Check size={13} /> Apply rebalance
              </button>
            </div>
          </div>
        )}

        <div className="three-col">
          {scenario.teams.map((team) => {
            const summary = teamSummaries.find((s) => s.team_id === team.id);
            const score = summary?.overall_balance_score ?? 0;
            const scoreBadge =
              score >= 82 ? 'badge badge-green' : score >= 65 ? 'badge badge-amber' : 'badge badge-red';
            return (
              <div
                key={team.id}
                style={{
                  border: '1px solid var(--border-subtle)',
                  borderTop: `2px solid ${team.color}`,
                  borderRadius: 'var(--radius-sheet)',
                  padding: 14,
                  background: 'var(--bg-surface)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flex: '1 1 150px', minWidth: 0 }}>
                    <span
                      style={{
                        width: 9,
                        height: 9,
                        borderRadius: 99,
                        background: team.color,
                        flexShrink: 0,
                      }}
                    />
                    <input
                      className="input"
                      style={{ fontWeight: 600, height: 28, minWidth: 0 }}
                      value={team.name}
                      onChange={(e) => updateTeam(team.id, { name: e.target.value })}
                    />
                  </div>
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                    <span className={scoreBadge}>Balance {fmtNum(score, 0)}/100</span>
                    <button
                      className="btn btn-danger btn-sm"
                      style={{ padding: '3px 6px' }}
                      onClick={() => removeTeam(team.id)}
                      title="Delete team"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap', fontSize: 12, color: 'var(--ink-secondary)' }}>
                  <span>
                    Staff:{' '}
                    <strong className="tnum">
                      {summary?.senior_fte ?? 0} S / {summary?.regular_fte ?? 0} R
                    </strong>{' '}
                    ({fmtPct(summary?.actual_senior_ratio ?? 0, 0)} Senior)
                  </span>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    Target SR:
                    <NumericInput
                      min={5}
                      max={90}
                      integer
                      style={{ width: 58, height: 26, padding: '0 4px' }}
                      value={Math.round(team.target_senior_ratio * 100)}
                      onChange={(val) => updateTeam(team.id, { target_senior_ratio: val / 100 })}
                    />
                    %
                  </label>
                </div>

                {summary && (
                  <>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', fontSize: 11.5 }}>
                      <span className="badge badge-neutral">
                        Seniority {fmtNum(summary.seniority_balance_score, 0)}
                      </span>
                      <span className="badge badge-neutral">
                        Skills {fmtNum(summary.skill_balance_score, 0)}
                      </span>
                      <span className="badge badge-teal">
                        Eff load {fmtPct(summary.utilization.effective_cognitive, 0)}
                      </span>
                    </div>

                    {/* Weighted Skill Coverage Bars */}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                      {Object.entries(summary.weighted_skill_profile).map(([sk, val]) => {
                        const gap = summary.skill_gaps[sk] ?? 0;
                        return (
                          <div key={sk} className="util-row" style={{ gridTemplateColumns: '86px 1fr 44px' }}>
                            <span style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>{sk}</span>
                            <div className="util-track">
                              <div
                                className="util-fill"
                                style={{
                                  width: `${Math.min(100, val * 100)}%`,
                                  background: gap > 0.15 ? 'var(--accent-amber)' : team.color,
                                }}
                              />
                            </div>
                            <span className="tnum" style={{ textAlign: 'right', fontSize: 11.5 }}>
                              {(val * 100).toFixed(0)}%
                            </span>
                          </div>
                        );
                      })}
                    </div>

                    <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                      Members ({summary.member_names.length}): {summary.member_names.join(', ') || 'None'}
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Section 2: Roster-to-Customership Monthly Assignment */}
      <section className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title with-help">
              <span>Monthly account assignments (auto-optimized)</span>
              <HelpTip
                title="How the monthly assignment solver works"
                summary="Automatically allocates Senior and Regular hours from your named roster to every active customer for the selected month."
                bullets={[
                  { label: 'Mandatory pins (lock icon)', text: 'Always honored first as hard constraints.' },
                  { label: 'Responsible teams', text: 'Prefers engineers belonging to any of the customer’s responsible teams; borrowing outside counts as a cross-team assignment.' },
                  { label: 'Skill match & Max accounts', text: 'Matches 1–5 skill ratings against customer skill weights while respecting each engineer’s max concurrent accounts cap.' },
                  { label: 'Unassigned shortfall', text: 'Hours no eligible engineer could absorb within Max Cap Util. A direct signal to hire or relax account caps.' },
                ]}
              />
            </h2>
            <p className="panel-subtitle">
              Assigns Senior and Regular hours honoring mandatory people pins, cloud skill weights, and squad affinity
            </p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
              Month:
              <select
                className="select"
                style={{ width: 84 }}
                value={month}
                onChange={(e) => setMonth(Number(e.target.value))}
              >
                {Array.from({ length: scenario.horizon_months }, (_, i) => i + 1).map((m) => (
                  <option key={m} value={m}>
                    M{m}
                  </option>
                ))}
              </select>
            </label>
            <span className="badge badge-teal">
              {loadingRoster ? 'Optimizing…' : `Auto-solved (${rosterResult?.solver_status ?? 'ready'})`}
            </span>
          </div>
        </div>

        {rosterResult && (
          <>
            <div className="kpi-grid" style={{ marginBottom: 18 }}>
              <div className="kpi-card">
                <div className="kpi-label">Mandatory staff constraints</div>
                <div className="kpi-value" style={{ color: rosterResult.mandatory_constraints_met === rosterResult.mandatory_constraints_total ? 'var(--accent-green)' : 'var(--accent-red)' }}>
                  {rosterResult.mandatory_constraints_met} / {rosterResult.mandatory_constraints_total}
                </div>
                <div className="kpi-sub">Selected customer-specific people pinned</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">Weighted skill coverage</div>
                <div className="kpi-value" style={{ color: 'var(--accent-primary)' }}>
                  {fmtPct(rosterResult.avg_skill_coverage)}
                </div>
                <div className="kpi-sub">Hour-weighted proficiency across active accounts</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">Context-switch overhead</div>
                <div className="kpi-value">{fmtNum(rosterResult.total_context_switch_hours, 1)}h</div>
                <div className="kpi-sub">Cross-team assignments: {rosterResult.cross_team_assignments}</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">Unassigned shortfall</div>
                <div className="kpi-value" style={{ color: rosterResult.unassigned_hours > 0 ? 'var(--accent-red)' : 'var(--accent-green)' }}>
                  {fmtNum(rosterResult.unassigned_hours, 1)}h
                </div>
                <div className="kpi-sub">Solver: {rosterResult.solver_status}</div>
              </div>
            </div>

            {/* Customership Coverage Table with Mandatory Chips */}
            <h3 style={{ fontSize: 14, marginBottom: 8 }}>Customer staffing coverage (Month M{rosterResult.month})</h3>
            <div className="table-wrap" style={{ marginBottom: 20 }}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Customer</th>
                    <th>Responsible teams</th>
                    <th className="num">Senior (asgn / req)</th>
                    <th className="num">Regular (asgn / req)</th>
                    <th className="num">Skill match</th>
                    <th>Assigned named people</th>
                  </tr>
                </thead>
                <tbody>
                  {rosterResult.customership_coverage.map((cov) => {
                    const respIds = cov.responsible_team_ids?.length
                      ? cov.responsible_team_ids
                      : cov.preferred_team_id
                        ? [cov.preferred_team_id]
                        : [];
                    const respList = respIds
                      .map((tid) => scenario.teams.find((t) => t.id === tid))
                      .filter((t): t is NonNullable<typeof t> => Boolean(t));
                    return (
                      <tr key={cov.customership_id}>
                        <td style={{ fontWeight: 600 }}>{cov.name}</td>
                        <td>
                          {respList.length > 0 ? (
                            <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                              {respList.map((t) => (
                                <span key={t.id} className="badge badge-neutral">
                                  <span
                                    style={{
                                      width: 7,
                                      height: 7,
                                      borderRadius: 99,
                                      background: t.color,
                                      flexShrink: 0,
                                    }}
                                  />
                                  {t.name}
                                </span>
                              ))}
                            </div>
                          ) : (
                            <span className="badge badge-neutral">{cov.preferred_team_name || 'Any team'}</span>
                          )}
                        </td>
                      <td className="num">
                        {fmtNum(cov.senior_assigned, 0)}h / {fmtNum(cov.senior_required, 0)}h
                      </td>
                      <td className="num">
                        {fmtNum(cov.regular_assigned, 0)}h / {fmtNum(cov.regular_required, 0)}h
                      </td>
                      <td className="num">
                        <span className={cov.weighted_skill_coverage >= 0.78 ? 'badge badge-green' : 'badge badge-amber'}>
                          {fmtPct(cov.weighted_skill_coverage, 0)}
                        </span>
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                          {cov.assigned_staff.map((st) => (
                            <span
                              key={`${cov.customership_id}-${st.member_id}`}
                              className={st.is_mandatory ? 'mandatory-chip' : 'skill-chip'}
                              title={`Team: ${st.team_name}, skill affinity: ${(st.skill_affinity * 100).toFixed(0)}%`}
                            >
                              {st.is_mandatory && <Lock size={10} />}
                              {st.name.split(' ')[0]} ({st.role === 'senior' ? 'S' : 'R'}: {st.hours}h)
                            </span>
                          ))}
                        </div>
                      </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}

        {/* Section 3: Editable Roster & Person Skill Weighting */}
        <div className="panel-header sub-region" style={{ marginTop: 8 }}>
          <div>
            <h3 className="panel-title with-help">
              <span>Named team roster and skill weighting</span>
              <HelpTip
                title="Managing your named roster"
                summary="Lists individual engineers used for monthly customer staffing and team balancing."
                bullets={[
                  { label: 'FTE (0.2–1.0)', text: 'Working-time share (e.g. 0.8 for a 4-day week). Nominal hours and PTO/admin deductions come from the person’s role pool.' },
                  { label: 'Max accounts', text: 'Caps concurrent customer assignments to protect focus and limit context switching.' },
                  { label: 'Weighted skills (1–5)', text: 'Click Edit weights to rate cloud skills (1 = basic, 5 = expert) or add custom skills.' },
                ]}
                tip="If you add or remove people here, use Sync FTE from roster on the Customers & supply tab to keep the 6 aggregate models in sync."
              />
            </h3>
            <p className="panel-subtitle">
              Edit each person&apos;s team, role, FTE, max concurrent accounts, and 1–5 skill ratings
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5, color: 'var(--ink-secondary)' }}>
              <span>Default max accounts:</span>
              <NumericInput
                min={0}
                max={99}
                integer
                style={{ width: 52, height: 28, padding: '0 6px' }}
                value={defs.default_max_concurrent_accounts}
                onChange={(val) =>
                  onChange({
                    ...scenario,
                    defaults: { ...defs, default_max_concurrent_accounts: val },
                  })
                }
              />
              {scenario.roster.length > 0 && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    onChange({
                      ...scenario,
                      roster: scenario.roster.map((m) => ({
                        ...m,
                        max_concurrent_accounts: defs.default_max_concurrent_accounts,
                      })),
                    });
                    onToast(`Set max accounts = ${defs.default_max_concurrent_accounts} for all ${scenario.roster.length} people`);
                  }}
                >
                  Apply to all
                </button>
              )}
            </div>
            {onOpenImport && (
              <button className="btn btn-sm" onClick={onOpenImport}>
                <Upload size={13} /> Import people CSV
              </button>
            )}
            <button className="btn btn-sm btn-primary" onClick={addMember}>
              <Plus size={13} /> Add person
            </button>
          </div>
        </div>

        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Person</th>
                <th>Role</th>
                <th>Team</th>
                <th className="num">FTE</th>
                <th className="num">Max accounts</th>
                <th>Weighted skills (1–5)</th>
                <th className="num">Net / eff load</th>
                <th>Assigned accounts (M{month})</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {scenario.roster.length === 0 && (
                <tr>
                  <td colSpan={9} style={{ textAlign: 'center', padding: '24px 16px', color: 'var(--ink-muted)' }}>
                    No people in this scenario yet. Select <strong>Add person</strong> or <strong>Import people CSV</strong> above to get started.
                  </td>
                </tr>
              )}
              {scenario.roster.map((emp) => {
                const load = rosterResult?.members.find((m) => m.member_id === emp.id);
                const isEditing = editingMemberId === emp.id;
                return (
                  <React.Fragment key={emp.id}>
                    <tr>
                      <td style={{ minWidth: 150 }}>
                        <input
                          className="input"
                          value={emp.name}
                          onChange={(e) => updateMember(emp.id, { name: e.target.value })}
                        />
                      </td>
                      <td>
                        <select
                          className="select"
                          style={{ width: 92 }}
                          value={emp.role}
                          onChange={(e) => updateMember(emp.id, { role: e.target.value as RoleTier })}
                        >
                          <option value="senior">Senior</option>
                          <option value="regular">Regular</option>
                        </select>
                      </td>
                      <td style={{ minWidth: 145 }}>
                        <select
                          className="select"
                          value={emp.team_id ?? ''}
                          onChange={(e) => updateMember(emp.id, { team_id: e.target.value || null })}
                        >
                          <option value="">Unassigned</option>
                          {scenario.teams.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.name}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td style={{ width: 66 }}>
                        <NumericInput
                          min={0.2}
                          max={1.0}
                          value={emp.fte}
                          onChange={(val) => updateMember(emp.id, { fte: val })}
                        />
                      </td>
                      <td style={{ width: 68 }}>
                        <NumericInput
                          min={0}
                          max={99}
                          integer
                          value={emp.max_concurrent_accounts}
                          onChange={(val) => updateMember(emp.id, { max_concurrent_accounts: val })}
                        />
                      </td>
                      <td style={{ minWidth: 210 }}>
                        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center' }}>
                          {Object.entries(emp.skill_weights).map(([sk, w]) => (
                            <span key={sk} className="skill-chip">
                              {sk} <strong className="tnum">{w}/5</strong>
                            </span>
                          ))}
                          <button
                            className="btn btn-sm"
                            style={{ padding: '2px 7px', fontSize: 11.5 }}
                            onClick={() => setEditingMemberId(isEditing ? null : emp.id)}
                          >
                            {isEditing ? 'Done' : 'Edit weights'}
                          </button>
                        </div>
                      </td>
                      <td className="num">
                        {load ? (
                          <span>
                            {fmtPct(load.utilization.net_available, 0)} /{' '}
                            <strong style={{ color: utilColor(load.utilization.effective_cognitive) }}>
                              {fmtPct(load.utilization.effective_cognitive, 0)}
                            </strong>
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td style={{ minWidth: 165 }}>
                        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                          {load?.assignments.map((a) => (
                            <span
                              key={a.customership_id}
                              className={a.is_mandatory ? 'mandatory-chip' : 'badge badge-neutral'}
                            >
                              {a.is_mandatory && <Lock size={10} />}
                              {a.customership_name.split(' ')[0]} ({a.hours}h)
                            </span>
                          ))}
                        </div>
                      </td>
                      <td>
                        <button
                          className="btn btn-danger btn-sm"
                          style={{ padding: '4px 6px' }}
                          onClick={() => removeMember(emp.id)}
                        >
                          <Trash2 size={12} />
                        </button>
                      </td>
                    </tr>

                    {isEditing && (
                      <tr>
                        <td colSpan={9} style={{ background: 'var(--bg-canvas)', padding: '12px 16px' }}>
                          <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'flex-end' }}>
                            {Object.entries(emp.skill_weights).map(([sk, w]) => (
                              <div key={sk} style={{ minWidth: 170 }}>
                                <div className="slider-label">
                                  <span>{sk}</span>
                                  <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                                    <strong className="tnum">{w}/5</strong>
                                    <button
                                      className="btn btn-sm"
                                      style={{ padding: '0 5px', fontSize: 11 }}
                                      onClick={() => {
                                        const nw = { ...emp.skill_weights };
                                        delete nw[sk];
                                        updateMember(emp.id, { skill_weights: nw, skills: Object.keys(nw) });
                                      }}
                                    >
                                      ×
                                    </button>
                                  </span>
                                </div>
                                <input
                                  type="range"
                                  min="1"
                                  max="5"
                                  step="0.5"
                                  style={{ width: '100%', accentColor: 'var(--accent-primary)' }}
                                  value={w}
                                  onChange={(e) => {
                                    const nw = { ...emp.skill_weights, [sk]: Number(e.target.value) };
                                    updateMember(emp.id, { skill_weights: nw, skills: Object.keys(nw) });
                                  }}
                                />
                              </div>
                            ))}
                            <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                              <input
                                className="input"
                                style={{ width: 140 }}
                                placeholder="Add skill..."
                                value={newSkillName}
                                onChange={(e) => setNewSkillName(e.target.value)}
                              />
                              <NumericInput
                                min={1}
                                max={5}
                                style={{ width: 68 }}
                                value={newSkillScore}
                                onChange={setNewSkillScore}
                              />
                              <button
                                className="btn btn-primary btn-sm"
                                onClick={() => {
                                  const k = newSkillName.trim();
                                  if (!k) return;
                                  const nw = { ...emp.skill_weights, [k]: newSkillScore };
                                  updateMember(emp.id, { skill_weights: nw, skills: Object.keys(nw) });
                                  setNewSkillName('');
                                }}
                              >
                                Add skill
                              </button>
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
