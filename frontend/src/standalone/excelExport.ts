import * as XLSX from 'xlsx';
import type { ScenarioConfig } from '../types/models';
import { computeSeniorShare, runAllModelsLocal, solveRosterLocal } from './engine';

function formulaCell(formula: string, numFmt?: string): XLSX.CellObject {
  const cell: XLSX.CellObject = { t: 'n', f: formula };
  if (numFmt) cell.z = numFmt;
  return cell;
}

function numCell(value: number, numFmt?: string): XLSX.CellObject {
  const cell: XLSX.CellObject = { t: 'n', v: value };
  if (numFmt) cell.z = numFmt;
  return cell;
}

function currencyFmt(currency: string): string {
  const map: Record<string, string> = { EUR: '€#,##0', USD: '$#,##0', GBP: '£#,##0' };
  return map[currency.toUpperCase()] ?? `"${currency} "#,##0`;
}

function setColWidths(ws: XLSX.WorkSheet, widths: number[]) {
  ws['!cols'] = widths.map((wch) => ({ wch }));
}

/** Build a 5-sheet Excel (.xlsx) workbook with live Excel formulas directly in the browser. */
export function buildExcelWorkbookLocal(scenario: ScenarioConfig, rosterMonth = 1): Blob {
  const comp = runAllModelsLocal(scenario);
  const det = comp.models[0];
  const roster = solveRosterLocal(scenario, Math.min(rosterMonth, scenario.horizon_months));
  const curFmt = currencyFmt(scenario.currency);
  const PCT = '0.0%';
  const DEC1 = '0.0';
  const DEC2 = '0.00';

  const wb = XLSX.utils.book_new();

  // ------------------------------------------------------------------
  // 1. Executive Summary
  // ------------------------------------------------------------------
  const ws1Rows: any[][] = [
    [`Workforce Capacity & Utilization Plan — ${scenario.name}`],
    [`Horizon: ${scenario.horizon_months} months | Currency: ${scenario.currency} | Mode: ${scenario.calculation_mode}`],
    [],
    ['Workforce Supply & Rate Card'],
    ['Role Pool', 'Supply FTE', 'Nominal h/mo', 'PTO %', 'Admin %', 'Net Avail Ratio', 'Avail h/mo', 'Target Util', 'Max Cap Util', `Bill Rate (${scenario.currency}/h)`, `Cost Rate (${scenario.currency}/h)`],
    [
      'Senior Pool',
      numCell(scenario.workforce.senior.fte_count, DEC1),
      numCell(scenario.workforce.senior.nominal_hours_per_month, DEC1),
      numCell(scenario.workforce.senior.pto_holiday_pct, PCT),
      numCell(scenario.workforce.senior.internal_admin_pct, PCT),
      formulaCell('1-D6-E6', PCT),
      formulaCell('B6*C6*F6', DEC1),
      numCell(scenario.workforce.senior.target_utilization, PCT),
      numCell(scenario.workforce.senior.max_utilization, PCT),
      numCell(scenario.workforce.senior.bill_rate, curFmt),
      numCell(scenario.workforce.senior.cost_rate, curFmt),
    ],
    [
      'Regular Pool',
      numCell(scenario.workforce.regular.fte_count, DEC1),
      numCell(scenario.workforce.regular.nominal_hours_per_month, DEC1),
      numCell(scenario.workforce.regular.pto_holiday_pct, PCT),
      numCell(scenario.workforce.regular.internal_admin_pct, PCT),
      formulaCell('1-D7-E7', PCT),
      formulaCell('B7*C7*F7', DEC1),
      numCell(scenario.workforce.regular.target_utilization, PCT),
      numCell(scenario.workforce.regular.max_utilization, PCT),
      numCell(scenario.workforce.regular.bill_rate, curFmt),
      numCell(scenario.workforce.regular.cost_rate, curFmt),
    ],
    [],
    ['Algorithmic Model Comparison (Across Horizon)'],
    ['Model', 'Peak Senior FTE', 'Senior Gap', 'Peak Regular FTE', 'Regular Gap', 'Senior Net Util', 'Senior Eff Load', 'Regular Net Util', 'Regular Eff Load', 'Senior Share', 'Total Revenue', 'Total Margin', 'Margin %', 'SLA Risk'],
  ];

  comp.models.forEach((m, idx) => {
    const r = 11 + idx;
    ws1Rows.push([
      m.model_name,
      numCell(m.peak_senior_required_fte, DEC2),
      formulaCell(`B${r}-$B$6`, DEC2),
      numCell(m.peak_regular_required_fte, DEC2),
      formulaCell(`D${r}-$B$7`, DEC2),
      numCell(m.senior_util.net_available, PCT),
      numCell(m.senior_util.effective_cognitive, PCT),
      numCell(m.regular_util.net_available, PCT),
      numCell(m.regular_util.effective_cognitive, PCT),
      numCell(m.recommended_senior_share, PCT),
      numCell(m.total_revenue, curFmt),
      numCell(m.total_margin, curFmt),
      formulaCell(`IF(K${r}>0,L${r}/K${r},0)`, PCT),
      numCell(m.sla_breach_risk, PCT),
    ]);
  });

  ws1Rows.push([]);
  ws1Rows.push(['Key Analytical Takeaways']);
  comp.executive_insights.forEach((ins) => ws1Rows.push([`• ${ins}`]));

  const ws1 = XLSX.utils.aoa_to_sheet(ws1Rows);
  setColWidths(ws1, [38, 15, 13, 15, 13, 15, 15, 15, 15, 13, 16, 16, 12, 12]);
  XLSX.utils.book_append_sheet(wb, ws1, 'Executive Summary');

  // ------------------------------------------------------------------
  // 2. Accounts & Demand
  // ------------------------------------------------------------------
  const teamMap = Object.fromEntries(scenario.teams.map((t) => [t.id, t.name]));
  const memberMap = Object.fromEntries(scenario.roster.map((m) => [m.id, m.name]));
  const allocMap = Object.fromEntries(det.customership_allocations.map((a) => [a.customership_id, a]));

  const ws2Rows: any[][] = [
    ['Cloud Customership Portfolio — Budgets, Rates, Complexity & Capacity Split'],
    [],
    [
      'Customership',
      'Responsible Team(s)',
      'Budget Type',
      'Contract',
      'Monthly Budget',
      `Senior Rate (${scenario.currency}/h)`,
      `Regular Rate (${scenario.currency}/h)`,
      'Tier (1-5)',
      'Senior Share',
      'Avg Billable h/mo',
      'Senior h/mo',
      'Regular h/mo',
      'Mentoring h/mo',
      'Fixed-Fee Rev',
      'T&M Rev',
      'Monthly Revenue',
      'Monthly Cost',
      'Margin %',
      'Mandatory People',
      'Required Skill Weights',
    ],
  ];

  const activeCusts = scenario.customerships.filter((c) => c.active);
  const startR = 4;
  activeCusts.forEach((c, idx) => {
    const r = startR + idx;
    const a = allocMap[c.id];
    const share = a ? a.senior_share : computeSeniorShare(c, scenario.parameters);
    const sRate = c.senior_bill_rate ?? scenario.workforce.senior.bill_rate;
    const rRate = c.regular_bill_rate ?? scenario.workforce.regular.bill_rate;
    const mand = c.mandatory_member_ids.map((id) => memberMap[id] ?? id).join(', ') || 'Flexible';
    const skills = Object.entries(c.required_skill_weights).map(([k, v]) => `${k} (${v}/5)`).join(', ');
    const respIds = c.responsible_team_ids?.length
      ? c.responsible_team_ids
      : c.preferred_team_id
        ? [c.preferred_team_id]
        : [];
    const respNames = respIds.map((tid) => teamMap[tid]).filter(Boolean);
    ws2Rows.push([
      c.name,
      respNames.length ? respNames.join(', ') : 'Any team',
      c.budget_type,
      c.contract_type,
      numCell(c.monthly_budget, c.budget_type === 'monetary' ? curFmt : DEC1),
      numCell(sRate, curFmt),
      numCell(rRate, curFmt),
      c.complexity_tier,
      numCell(share, PCT),
      numCell(a ? a.avg_monthly_billable_hours : 0, DEC1),
      formulaCell(`J${r}*I${r}`, DEC1),
      formulaCell(`J${r}-K${r}`, DEC1),
      numCell(a ? a.mentoring_hours : 0, DEC1),
      numCell(a ? a.fixed_fee_revenue ?? 0 : 0, curFmt),
      numCell(a ? a.tm_revenue ?? 0 : 0, curFmt),
      formulaCell(`N${r}+O${r}`, curFmt),
      numCell(a ? a.monthly_cost : 0, curFmt),
      formulaCell(`IF(P${r}>0,(P${r}-Q${r})/P${r},0)`, PCT),
      mand,
      skills,
    ]);
  });

  const endR = startR + Math.max(0, activeCusts.length - 1);
  const totR = endR + 1;
  ws2Rows.push([
    'Portfolio Total',
    '', '', '', '', '', '', '', '',
    formulaCell(`SUM(J${startR}:J${endR})`, DEC1),
    formulaCell(`SUM(K${startR}:K${endR})`, DEC1),
    formulaCell(`SUM(L${startR}:L${endR})`, DEC1),
    formulaCell(`SUM(M${startR}:M${endR})`, DEC1),
    formulaCell(`SUM(N${startR}:N${endR})`, curFmt),
    formulaCell(`SUM(O${startR}:O${endR})`, curFmt),
    formulaCell(`SUM(P${startR}:P${endR})`, curFmt),
    formulaCell(`SUM(Q${startR}:Q${endR})`, curFmt),
    formulaCell(`IF(P${totR}>0,(P${totR}-Q${totR})/P${totR},0)`, PCT),
    '', '',
  ]);

  const ws2 = XLSX.utils.aoa_to_sheet(ws2Rows);
  setColWidths(ws2, [30, 24, 12, 11, 15, 14, 14, 10, 12, 15, 13, 13, 14, 15, 15, 16, 15, 11, 24, 34]);
  XLSX.utils.book_append_sheet(wb, ws2, 'Accounts & Demand');

  // ------------------------------------------------------------------
  // 3. Monthly Capacity Plan
  // ------------------------------------------------------------------
  const ws3Rows: any[][] = [
    ['Monthly Senior & Regular Capacity Trajectory'],
    [],
    ['Month', 'Active Accounts', 'Senior Billable (h)', 'Senior Mentoring (h)', 'Senior Context (h)', 'Senior Avail (h)', 'Senior Net Util', 'Senior Eff Load', 'Senior Req FTE', 'Senior Supply FTE', 'Senior Gap FTE', 'Regular Billable (h)', 'Regular Overhead (h)', 'Regular Avail (h)', 'Regular Net Util', 'Regular Eff Load', 'Regular Req FTE', 'Regular Supply FTE', 'Regular Gap FTE', 'Revenue', 'Cost', 'Gross Margin', 'Margin %'],
  ];

  const mStart = 4;
  det.monthly_series.forEach((p, idx) => {
    const r = mStart + idx;
    ws3Rows.push([
      p.label,
      p.active_customerships,
      numCell(p.senior_demand_hours, DEC1),
      numCell(p.senior_mentoring_hours, DEC1),
      numCell(p.senior_context_hours, DEC1),
      numCell(p.senior_available_hours, DEC1),
      formulaCell(`IF(F${r}>0,C${r}/F${r},0)`, PCT),
      formulaCell(`IF(F${r}>0,(C${r}+D${r}+E${r})/F${r},0)`, PCT),
      numCell(p.senior_required_fte, DEC2),
      numCell(p.senior_supply_fte, DEC2),
      formulaCell(`I${r}-J${r}`, DEC2),
      numCell(p.regular_demand_hours, DEC1),
      numCell(p.regular_context_hours, DEC1),
      numCell(p.regular_available_hours, DEC1),
      formulaCell(`IF(N${r}>0,L${r}/N${r},0)`, PCT),
      formulaCell(`IF(N${r}>0,(L${r}+M${r})/N${r},0)`, PCT),
      numCell(p.regular_required_fte, DEC2),
      numCell(p.regular_supply_fte, DEC2),
      formulaCell(`Q${r}-R${r}`, DEC2),
      numCell(p.revenue, curFmt),
      numCell(p.cost, curFmt),
      formulaCell(`T${r}-U${r}`, curFmt),
      formulaCell(`IF(T${r}>0,V${r}/T${r},0)`, PCT),
    ]);
  });

  const mEnd = mStart + Math.max(0, det.monthly_series.length - 1);
  const mTot = mEnd + 1;
  ws3Rows.push([
    'Horizon Total', '',
    formulaCell(`SUM(C${mStart}:C${mEnd})`, DEC1),
    formulaCell(`SUM(D${mStart}:D${mEnd})`, DEC1),
    formulaCell(`SUM(E${mStart}:E${mEnd})`, DEC1),
    formulaCell(`SUM(F${mStart}:F${mEnd})`, DEC1),
    '', '', '', '', '',
    formulaCell(`SUM(L${mStart}:L${mEnd})`, DEC1),
    formulaCell(`SUM(M${mStart}:M${mEnd})`, DEC1),
    formulaCell(`SUM(N${mStart}:N${mEnd})`, DEC1),
    '', '', '', '', '',
    formulaCell(`SUM(T${mStart}:T${mEnd})`, curFmt),
    formulaCell(`SUM(U${mStart}:U${mEnd})`, curFmt),
    formulaCell(`SUM(V${mStart}:V${mEnd})`, curFmt),
    formulaCell(`IF(T${mTot}>0,V${mTot}/T${mTot},0)`, PCT),
  ]);

  const ws3 = XLSX.utils.aoa_to_sheet(ws3Rows);
  setColWidths(ws3, [14, 14, 15, 16, 15, 14, 14, 14, 13, 14, 13, 15, 15, 14, 14, 14, 13, 14, 13, 14, 14, 14, 11]);
  XLSX.utils.book_append_sheet(wb, ws3, 'Monthly Capacity Plan');

  // ------------------------------------------------------------------
  // 4. Teams & Skill Balance
  // ------------------------------------------------------------------
  const ws4Rows: any[][] = [
    ['Cloud Delivery Squads — Seniority Balance & Weighted Skill Coverage'],
    [],
    ['Team / Squad', 'Senior FTE', 'Regular FTE', 'Total FTE', 'Actual Senior %', 'Target Senior %', 'Seniority Score', 'Skill Balance Score', 'Overall Balance', 'Team Eff Util', 'Weighted Skill Profile', 'Skill Gaps', 'Members'],
  ];
  roster.team_summaries.forEach((ts, idx) => {
    const r = 4 + idx;
    const prof = Object.entries(ts.weighted_skill_profile).map(([k, v]) => `${k}: ${Math.round(v * 100)}%`).join(', ');
    const gaps = Object.entries(ts.skill_gaps).filter(([, v]) => v > 0.02).map(([k, v]) => `${k}: -${Math.round(v * 100)}%`).join(', ') || 'None';
    ws4Rows.push([
      ts.name,
      numCell(ts.senior_fte, DEC1),
      numCell(ts.regular_fte, DEC1),
      formulaCell(`B${r}+C${r}`, DEC1),
      formulaCell(`IF(D${r}>0,B${r}/D${r},0)`, PCT),
      numCell(ts.target_senior_ratio, PCT),
      numCell(ts.seniority_balance_score, DEC1),
      numCell(ts.skill_balance_score, DEC1),
      numCell(ts.overall_balance_score, DEC1),
      numCell(ts.utilization.effective_cognitive, PCT),
      prof,
      gaps,
      ts.member_names.join(', '),
    ]);
  });

  const ws4 = XLSX.utils.aoa_to_sheet(ws4Rows);
  setColWidths(ws4, [28, 11, 11, 11, 14, 14, 14, 16, 14, 13, 38, 22, 36]);
  XLSX.utils.book_append_sheet(wb, ws4, 'Teams & Skill Balance');

  // ------------------------------------------------------------------
  // 5. Roster & Assignments
  // ------------------------------------------------------------------
  const ws5Rows: any[][] = [
    [`Optimal Named-Roster Assignments (Month M${roster.month})`],
    [`Mandatory Staff Met: ${roster.mandatory_constraints_met}/${roster.mandatory_constraints_total} | Weighted Skill Coverage: ${(roster.avg_skill_coverage * 100).toFixed(1)}%`],
    [],
    ['Person', 'Role', 'Team', 'FTE', 'Available (h)', 'Billable (h)', 'Mentoring (h)', 'Context-Switch (h)', 'Net Util', 'Eff Load', 'Accounts', 'Weighted Cloud Skills', 'Assigned Customerships'],
  ];

  roster.members.forEach((emp, idx) => {
    const r = 5 + idx;
    const skills = Object.entries(emp.skill_weights).map(([k, v]) => `${k} (${v}/5)`).join(', ');
    const asgns = emp.assignments.map((a) => `${a.is_mandatory ? '[PIN] ' : ''}${a.customership_name} (${a.hours}h)`).join(', ') || 'Unassigned';
    ws5Rows.push([
      emp.name,
      emp.role === 'senior' ? 'Senior' : 'Regular',
      emp.team_name,
      numCell(emp.fte, DEC1),
      numCell(emp.available_hours, DEC1),
      numCell(emp.billable_hours, DEC1),
      numCell(emp.mentoring_hours, DEC1),
      numCell(emp.context_switch_hours, DEC1),
      formulaCell(`IF(E${r}>0,F${r}/E${r},0)`, PCT),
      formulaCell(`IF(E${r}>0,(F${r}+G${r}+H${r})/E${r},0)`, PCT),
      `${emp.assigned_accounts}/${emp.max_concurrent_accounts}`,
      skills,
      asgns,
    ]);
  });

  const ws5 = XLSX.utils.aoa_to_sheet(ws5Rows);
  setColWidths(ws5, [22, 10, 26, 8, 13, 12, 13, 16, 11, 11, 10, 36, 42]);
  XLSX.utils.book_append_sheet(wb, ws5, 'Roster & Assignments');

  const buf = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  return new Blob([buf], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}
