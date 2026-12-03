import type {
  ComparisonResponse,
  Customership,
  CustomershipAllocation,
  CustomershipCoverage,
  HeadroomByTier,
  ModelParameters,
  ModelSummaryMetrics,
  MonthlyCapacityPoint,
  RolePoolConfig,
  RosterAssignmentResponse,
  RosterMember,
  RosterPersonLoad,
  ScenarioConfig,
  TeamBalanceResponse,
  TeamSummaryMetrics,
  UtilizationTriple,
  WhatIfRequest,
  WhatIfResponse,
} from '../types/models';

const MONTH_LABELS = ['M1', 'M2', 'M3', 'M4', 'M5', 'M6', 'M7', 'M8', 'M9', 'M10', 'M11', 'M12'];

const round = (v: number, dp = 2) => {
  const f = 10 ** dp;
  return Math.round(v * f) / f;
};

const normFactor = (val: number) => Math.max(0, Math.min(1, (val - 1) / 4));

const netAvailRatio = (pool: RolePoolConfig) =>
  Math.max(0.3, 1 - pool.pto_holiday_pct - pool.internal_admin_pct);

const fteForMonth = (pool: RolePoolConfig, m: number) =>
  pool.monthly_fte_overrides?.[m] ?? pool.fte_count;

const nominalHours = (pool: RolePoolConfig, m: number) =>
  fteForMonth(pool, m) * pool.nominal_hours_per_month;

const availableHours = (pool: RolePoolConfig, m: number) =>
  nominalHours(pool, m) * netAvailRatio(pool);

const compositeComplexity = (c: Customership) => {
  const f = c.complexity_factors;
  return (
    0.35 * f.technical_difficulty +
    0.25 * f.scope_uncertainty +
    0.2 * f.stakeholder_overhead +
    0.2 * f.sla_criticality
  );
};

const activityWeight = (c: Customership, month: number) => {
  if (!c.active) return 0;
  if (!c.is_ongoing && (month < c.start_month || month > c.end_month)) return 0;
  if (c.ramp_months > 0 && !c.is_ongoing) {
    const elapsed = month - c.start_month;
    if (elapsed < c.ramp_months) return (elapsed + 1) / (c.ramp_months + 1);
  }
  return 1;
};

export function computeSeniorShare(c: Customership, params: ModelParameters): number {
  const f = c.complexity_factors;
  const d = normFactor(f.technical_difficulty);
  const s = normFactor(f.sla_criticality);
  const u = normFactor(f.scope_uncertainty);
  const driver = 0.65 * d + 0.2 * s + 0.15 * u;
  const raw =
    params.base_senior_share_tier1 +
    (params.max_senior_share_tier5 - params.base_senior_share_tier1) *
      driver ** params.senior_complexity_exponent;
  const lo = c.min_senior_share_override ?? 0.05;
  const hi = c.max_senior_share_override ?? 0.95;
  return Math.max(lo, Math.min(hi, raw));
}

function seniorShareBounds(c: Customership, params: ModelParameters): [number, number] {
  const target = computeSeniorShare(c, params);
  const lo = c.min_senior_share_override ?? Math.max(0.05, target - params.senior_flex_band);
  const hi = c.max_senior_share_override ?? Math.min(0.95, target + params.senior_flex_band);
  return [lo, Math.max(lo, hi)];
}

function effectiveBillRates(c: Customership, scen: ScenarioConfig): [number, number] {
  return [
    c.senior_bill_rate ?? scen.workforce.senior.bill_rate,
    c.regular_bill_rate ?? scen.workforce.regular.bill_rate,
  ];
}

interface AccountStream {
  totalHours: number;
  seniorHours: number;
  regularHours: number;
  fixedFeeHours: number;
  tmHours: number;
  fixedFeeRevenue: number;
  tmRevenue: number;
  totalRevenue: number;
  seniorRate: number;
  regularRate: number;
}

function monthlyAccountStreams(
  c: Customership,
  scen: ScenarioConfig,
  seniorShare: number,
  month: number,
): AccountStream {
  const [sr, rr] = effectiveBillRates(c, scen);
  const w = activityWeight(c, month);
  if (w <= 0) {
    return {
      totalHours: 0,
      seniorHours: 0,
      regularHours: 0,
      fixedFeeHours: 0,
      tmHours: 0,
      fixedFeeRevenue: 0,
      tmRevenue: 0,
      totalRevenue: 0,
      seniorRate: sr,
      regularRate: rr,
    };
  }
  const blended = Math.max(1, seniorShare * sr + (1 - seniorShare) * rr);
  let ffRev = 0;
  let ffH = 0;
  let tmRev = 0;
  let tmH = 0;

  if (c.contract_type === 'hybrid') {
    if (c.fixed_fee_revenue == null && c.fixed_fee_hours == null && c.tm_budget == null) {
      const baseRev = c.budget_type === 'monetary' ? c.monthly_budget * w : c.monthly_budget * blended * w;
      ffRev = baseRev * 0.55;
      ffH = ffRev / blended;
      tmRev = baseRev * 0.45;
      tmH = tmRev / blended;
    } else {
      ffRev = (c.fixed_fee_revenue ?? 0) * w;
      ffH = c.fixed_fee_hours && c.fixed_fee_hours > 0 ? c.fixed_fee_hours * w : ffRev > 0 ? ffRev / blended : 0;
      const tmVal = (c.tm_budget ?? 0) * w;
      if ((c.tm_budget_type ?? 'monetary') === 'hours') {
        tmH = tmVal;
        tmRev = tmH * blended;
      } else {
        tmRev = tmVal;
        tmH = tmRev > 0 ? tmRev / blended : 0;
      }
    }
  } else if (c.contract_type === 'fixed_fee') {
    ffRev =
      c.fixed_fee_revenue != null
        ? c.fixed_fee_revenue * w
        : c.budget_type === 'monetary'
          ? c.monthly_budget * w
          : c.monthly_budget * blended * w;
    ffH =
      c.fixed_fee_hours && c.fixed_fee_hours > 0
        ? c.fixed_fee_hours * w
        : c.budget_type === 'hours'
          ? c.monthly_budget * w
          : ffRev > 0
            ? ffRev / blended
            : 0;
  } else {
    if (c.budget_type === 'hours') {
      tmH = c.monthly_budget * w;
      tmRev = tmH * blended;
    } else {
      tmRev = c.monthly_budget * w;
      tmH = tmRev / blended;
    }
  }

  const totalH = ffH + tmH;
  return {
    totalHours: totalH,
    seniorHours: totalH * seniorShare,
    regularHours: totalH * (1 - seniorShare),
    fixedFeeHours: ffH,
    tmHours: tmH,
    fixedFeeRevenue: ffRev,
    tmRevenue: tmRev,
    totalRevenue: ffRev + tmRev,
    seniorRate: sr,
    regularRate: rr,
  };
}

function monthlyBillableHours(
  c: Customership,
  scen: ScenarioConfig,
  seniorShare: number,
  month: number,
): [number, number, number] {
  const st = monthlyAccountStreams(c, scen, seniorShare, month);
  return [st.totalHours, st.seniorHours, st.regularHours];
}

function mentoringHours(c: Customership, regularH: number, params: ModelParameters): number {
  if (regularH <= 0) return 0;
  const f = c.complexity_factors;
  const d = normFactor(f.technical_difficulty);
  const u = normFactor(f.scope_uncertainty);
  return regularH * params.mentoring_overhead_factor * (0.2 + 0.6 * d + 0.2 * u);
}

function regularDragHours(c: Customership, regularH: number, params: ModelParameters): number {
  if (regularH <= 0) return 0;
  const d = normFactor(c.complexity_factors.technical_difficulty);
  return regularH * params.regular_complexity_drag * d ** 1.3 * 0.35;
}

function contextSwitchRate(concurrentPerFte: number, avgStake: number, params: ModelParameters): number {
  const extra = Math.max(0, concurrentPerFte - 1);
  if (extra <= 0) return 0;
  return Math.min(0.45, params.context_switch_penalty * extra ** 1.15 * (0.7 + 0.6 * avgStake));
}

function utilTriple(
  bill: number,
  mentor: number,
  ctx: number,
  nom: number,
  avail: number,
): UtilizationTriple {
  return {
    gross_billable: round(bill / Math.max(1e-6, nom), 4),
    net_available: round(bill / Math.max(1e-6, avail), 4),
    effective_cognitive: round((bill + mentor + ctx) / Math.max(1e-6, avail), 4),
  };
}

function fteNeeded(effHours: number, pool: RolePoolConfig, targetUtil?: number): number {
  const u = targetUtil ?? pool.target_utilization;
  const hPerFte = pool.nominal_hours_per_month * netAvailRatio(pool) * Math.max(0.2, u);
  return effHours / Math.max(1, hPerFte);
}

function effortSigma(c: Customership, params: ModelParameters): number {
  const f = c.complexity_factors;
  return (
    params.mc_base_volatility +
    params.mc_complexity_volatility * (0.7 * normFactor(f.scope_uncertainty) + 0.3 * normFactor(f.technical_difficulty))
  );
}

interface MonthSnap {
  month: number;
  active: Customership[];
  sBill: number;
  rBill: number;
  sMentor: number;
  sCtx: number;
  rCtx: number;
  revenue: number;
  fixedFeeRevenue: number;
  tmRevenue: number;
  fixedFeeHours: number;
  tmHours: number;
  cost: number;
  perAccount: Record<string, Record<string, number>>;
}

function evaluateMonthBaseline(
  scen: ScenarioConfig,
  month: number,
  shareOverrides?: Record<string, number>,
): MonthSnap {
  const params = scen.parameters;
  const active: Customership[] = [];
  const perAccount: Record<string, Record<string, number>> = {};
  let sBill = 0;
  let rBill = 0;
  let sMentor = 0;
  let rDrag = 0;
  let revTotal = 0;
  let ffRevTotal = 0;
  let tmRevTotal = 0;
  let ffHTotal = 0;
  let tmHTotal = 0;
  const stakeVals: number[] = [];
  let sTouches = 0;
  let rTouches = 0;

  for (const c of scen.customerships) {
    if (activityWeight(c, month) <= 0) continue;
    active.push(c);
    const share = shareOverrides?.[c.id] ?? computeSeniorShare(c, params);
    const strm = monthlyAccountStreams(c, scen, share, month);
    const totH = strm.totalHours;
    const sH = strm.seniorHours;
    const rH = strm.regularHours;
    const mH = mentoringHours(c, rH, params);
    const dH = regularDragHours(c, rH, params);
    const rev = strm.totalRevenue;
    const st = normFactor(c.complexity_factors.stakeholder_overhead);
    stakeVals.push(st);
    sTouches += 0.65 + 0.35 * st;
    if (rH > 8) rTouches += 0.85;

    sBill += sH;
    rBill += rH;
    sMentor += mH;
    rDrag += dH;
    revTotal += rev;
    ffRevTotal += strm.fixedFeeRevenue;
    tmRevTotal += strm.tmRevenue;
    ffHTotal += strm.fixedFeeHours;
    tmHTotal += strm.tmHours;
    perAccount[c.id] = {
      total_hours: totH,
      fixed_fee_hours: strm.fixedFeeHours,
      tm_hours: strm.tmHours,
      senior_hours: sH,
      regular_hours: rH,
      senior_share: share,
      mentoring_hours: mH,
      regular_drag_hours: dH,
      revenue: rev,
      fixed_fee_revenue: strm.fixedFeeRevenue,
      tm_revenue: strm.tmRevenue,
    };
  }

  const avgSt = stakeVals.length ? stakeVals.reduce((a, b) => a + b, 0) / stakeVals.length : 0.3;
  const sFte = fteForMonth(scen.workforce.senior, month);
  const rFte = fteForMonth(scen.workforce.regular, month);
  const sCsRate = contextSwitchRate(sTouches / Math.max(0.5, sFte), avgSt, params);
  const rCsRate = contextSwitchRate(rTouches / Math.max(0.5, rFte), avgSt, params);

  const sCtx = sBill * sCsRate;
  const rCtx = rBill * rCsRate + rDrag;

  for (const entry of Object.values(perAccount)) {
    const sf = sBill > 0 ? entry.senior_hours / sBill : 0;
    const rf = rBill > 0 ? entry.regular_hours / rBill : 0;
    entry.context_hours = sCtx * sf + rBill * rCsRate * rf + entry.regular_drag_hours;
    entry.cost =
      (entry.senior_hours + entry.mentoring_hours + sCtx * sf) * scen.workforce.senior.cost_rate +
      (entry.regular_hours + entry.regular_drag_hours) * scen.workforce.regular.cost_rate;
  }

  const sNom = nominalHours(scen.workforce.senior, month);
  const rNom = nominalHours(scen.workforce.regular, month);
  const sAvail = availableHours(scen.workforce.senior, month);
  const rAvail = availableHours(scen.workforce.regular, month);
  const sOv = Math.max(0, sBill + sMentor + sCtx - sAvail);
  const rOv = Math.max(0, rBill + rCtx - rAvail);
  const cost =
    sNom * scen.workforce.senior.cost_rate +
    rNom * scen.workforce.regular.cost_rate +
    sOv * scen.workforce.senior.cost_rate * params.contractor_rate_multiplier +
    rOv * scen.workforce.regular.cost_rate * params.contractor_rate_multiplier;

  return {
    month,
    active,
    sBill,
    rBill,
    sMentor,
    sCtx,
    rCtx,
    revenue: revTotal,
    fixedFeeRevenue: ffRevTotal,
    tmRevenue: tmRevTotal,
    fixedFeeHours: ffHTotal,
    tmHours: tmHTotal,
    cost,
    perAccount,
  };
}

function aggregateSummary(args: {
  model_id: string;
  model_name: string;
  category: string;
  tagline: string;
  monthly_series: MonthlyCapacityPoint[];
  allocations: CustomershipAllocation[];
  totalRev: number;
  totalFfRev?: number;
  totalTmRev?: number;
  totalCost: number;
  totalUnserved: number;
  totalSBill: number;
  totalRBill: number;
  diagnostics: Record<string, any>;
  overloadOverride?: number;
  slaOverride?: number;
}): ModelSummaryMetrics {
  const n = Math.max(1, args.monthly_series.length);
  const avgSReq = args.monthly_series.reduce((a, p) => a + p.senior_required_fte, 0) / n;
  const peakSReq = Math.max(0, ...args.monthly_series.map((p) => p.senior_required_fte));
  const avgRReq = args.monthly_series.reduce((a, p) => a + p.regular_required_fte, 0) / n;
  const peakRReq = Math.max(0, ...args.monthly_series.map((p) => p.regular_required_fte));
  const avgSSup = args.monthly_series.reduce((a, p) => a + p.senior_supply_fte, 0) / n;
  const avgRSup = args.monthly_series.reduce((a, p) => a + p.regular_supply_fte, 0) / n;

  const sUtil: UtilizationTriple = {
    gross_billable: round(args.monthly_series.reduce((a, p) => a + p.senior_util.gross_billable, 0) / n, 4),
    net_available: round(args.monthly_series.reduce((a, p) => a + p.senior_util.net_available, 0) / n, 4),
    effective_cognitive: round(args.monthly_series.reduce((a, p) => a + p.senior_util.effective_cognitive, 0) / n, 4),
  };
  const rUtil: UtilizationTriple = {
    gross_billable: round(args.monthly_series.reduce((a, p) => a + p.regular_util.gross_billable, 0) / n, 4),
    net_available: round(args.monthly_series.reduce((a, p) => a + p.regular_util.net_available, 0) / n, 4),
    effective_cognitive: round(args.monthly_series.reduce((a, p) => a + p.regular_util.effective_cognitive, 0) / n, 4),
  };

  const peakSEff = Math.max(0, ...args.monthly_series.map((p) => p.senior_util.effective_cognitive));
  const peakREff = Math.max(0, ...args.monthly_series.map((p) => p.regular_util.effective_cognitive));
  const totalMargin = args.totalRev - args.totalCost;
  const marginPct = args.totalRev > 0 ? (totalMargin / args.totalRev) * 100 : 0;
  const slaRisk = args.slaOverride ?? args.monthly_series.reduce((a, p) => a + p.sla_breach_prob, 0) / n;
  const overloadProb = args.overloadOverride ?? Math.min(1, Math.max(0, (Math.max(peakSEff, peakREff) - 0.85) / 0.25));

  let ffRevVal = args.totalFfRev;
  let tmRevVal = args.totalTmRev;
  if (ffRevVal == null || tmRevVal == null) {
    const allocRev = args.allocations.reduce((a, x) => a + x.monthly_revenue, 0);
    const allocFf = args.allocations.reduce((a, x) => a + (x.fixed_fee_revenue ?? 0), 0);
    const ffShare = allocRev > 0 ? Math.min(1, Math.max(0, allocFf / allocRev)) : 0;
    ffRevVal = args.totalRev * ffShare;
    tmRevVal = args.totalRev - ffRevVal;
  }

  return {
    model_id: args.model_id,
    model_name: args.model_name,
    category: args.category,
    tagline: args.tagline,
    avg_senior_required_fte: round(avgSReq, 2),
    peak_senior_required_fte: round(peakSReq, 2),
    avg_regular_required_fte: round(avgRReq, 2),
    peak_regular_required_fte: round(peakRReq, 2),
    senior_fte_gap: round(peakSReq - avgSSup, 2),
    regular_fte_gap: round(peakRReq - avgRSup, 2),
    senior_util: sUtil,
    regular_util: rUtil,
    peak_senior_effective_util: round(peakSEff, 4),
    peak_regular_effective_util: round(peakREff, 4),
    total_revenue: round(args.totalRev, 2),
    total_fixed_fee_revenue: round(ffRevVal, 2),
    total_tm_revenue: round(tmRevVal, 2),
    total_cost: round(args.totalCost, 2),
    total_margin: round(totalMargin, 2),
    margin_pct: round(marginPct, 2),
    unserved_hours: round(args.totalUnserved, 1),
    sla_breach_risk: round(slaRisk, 4),
    overload_probability: round(overloadProb, 4),
    recommended_senior_share: round(args.totalSBill / Math.max(1e-6, args.totalSBill + args.totalRBill), 4),
    monthly_series: args.monthly_series,
    customership_allocations: args.allocations,
    diagnostics: args.diagnostics,
  };
}

function buildAllocations(
  scen: ScenarioConfig,
  acctAccum: Record<string, Record<string, number>>,
  acctMonths: Record<string, number>,
): CustomershipAllocation[] {
  return scen.customerships
    .filter((c) => acctAccum[c.id])
    .map((c) => {
      const nm = Math.max(1, acctMonths[c.id] || 1);
      const a = acctAccum[c.id];
      const rev = a.revenue / nm;
      const cost = a.cost / nm;
      const [sr, rr] = effectiveBillRates(c, scen);
      return {
        customership_id: c.id,
        name: c.name,
        contract_type: c.contract_type,
        senior_bill_rate_effective: round(sr, 2),
        regular_bill_rate_effective: round(rr, 2),
        complexity_tier: c.complexity_tier,
        composite_complexity: round(compositeComplexity(c), 2),
        avg_monthly_billable_hours: round(a.total_hours / nm, 1),
        fixed_fee_hours: round((a.fixed_fee_hours || 0) / nm, 1),
        tm_hours: round((a.tm_hours || 0) / nm, 1),
        senior_hours: round(a.senior_hours / nm, 1),
        regular_hours: round(a.regular_hours / nm, 1),
        senior_share: round(a.senior_share / nm, 4),
        mentoring_hours: round(a.mentoring_hours / nm, 1),
        context_switch_hours: round(a.context_hours / nm, 1),
        unserved_hours: round((a.unserved_hours || 0) / nm, 1),
        monthly_revenue: round(rev, 2),
        fixed_fee_revenue: round((a.fixed_fee_revenue || 0) / nm, 2),
        tm_revenue: round((a.tm_revenue || 0) / nm, 2),
        monthly_cost: round(cost, 2),
        margin_pct: round(rev > 0 ? ((rev - cost) / rev) * 100 : 0, 1),
        risk_score: round(compositeComplexity(c) / 5, 3),
      };
    });
}

// ---------------------------------------------------------------------------
// 1. Deterministic Baseline & Cognitive Overhead
// ---------------------------------------------------------------------------
export function runDeterministic(scen: ScenarioConfig): ModelSummaryMetrics {
  const ws = scen.workforce.senior;
  const wr = scen.workforce.regular;
  const series: MonthlyCapacityPoint[] = [];
  const acctAccum: Record<string, Record<string, number>> = {};
  const acctMonths: Record<string, number> = {};
  let totalRev = 0, totalCost = 0, totalUnserved = 0, totalSBill = 0, totalRBill = 0;

  for (let m = 1; m <= scen.horizon_months; m++) {
    const snap = evaluateMonthBaseline(scen, m);
    const sNom = nominalHours(ws, m), rNom = nominalHours(wr, m);
    const sAvail = availableHours(ws, m), rAvail = availableHours(wr, m);
    const sEffDem = snap.sBill + snap.sMentor + snap.sCtx;
    const rEffDem = snap.rBill + snap.rCtx;

    let sBill = snap.sBill, rBill = snap.rBill, sMentor = snap.sMentor, sCtx = snap.sCtx, rCtx = snap.rCtx;
    let rev = snap.revenue, cost = snap.cost, unserved = 0;

    if (scen.calculation_mode === 'supply_constrained') {
      const sScale = sEffDem > 0 ? Math.min(1, (sAvail * ws.max_utilization) / sEffDem) : 1;
      const rScale = rEffDem > 0 ? Math.min(1, (rAvail * wr.max_utilization) / rEffDem) : 1;
      if (sScale < 1 || rScale < 1) {
        unserved = sBill * (1 - sScale) + rBill * (1 - rScale);
        sBill *= sScale; sMentor *= sScale; sCtx *= sScale;
        rBill *= rScale; rCtx *= rScale;
        const deliveredH = sBill + rBill;
        if (snap.fixedFeeHours > 0 || snap.tmHours > 0) {
          const ffServed = snap.fixedFeeHours > 0 ? Math.min(1, deliveredH / snap.fixedFeeHours) : 1;
          const remTm = Math.max(0, deliveredH - snap.fixedFeeHours);
          const tmServed = snap.tmHours > 0 ? Math.min(1, remTm / snap.tmHours) : 0;
          rev = snap.fixedFeeRevenue * ffServed + snap.tmRevenue * tmServed;
        } else {
          const servedFrac = deliveredH / Math.max(1e-6, snap.sBill + snap.rBill);
          rev = snap.revenue * servedFrac;
        }
        cost = sNom * ws.cost_rate + rNom * wr.cost_rate;
      }
    }

    const sU = utilTriple(sBill, sMentor, sCtx, sNom, sAvail);
    const rU = utilTriple(rBill, 0, rCtx, rNom, rAvail);
    const sT = scen.calculation_mode === 'supply_constrained' ? ws.max_utilization : ws.target_utilization;
    const rT = scen.calculation_mode === 'supply_constrained' ? wr.max_utilization : wr.target_utilization;
    const sla = Math.min(1, Math.max(0, (Math.max(sU.effective_cognitive, rU.effective_cognitive) - 0.8) / 0.3));
    const margin = rev - cost;

    series.push({
      month: m,
      label: MONTH_LABELS[m - 1] ?? `M${m}`,
      active_customerships: snap.active.length,
      senior_demand_hours: round(sBill, 1),
      senior_mentoring_hours: round(sMentor, 1),
      senior_context_hours: round(sCtx, 1),
      senior_available_hours: round(sAvail, 1),
      senior_nominal_hours: round(sNom, 1),
      senior_required_fte: round(fteNeeded(sEffDem, ws, sT), 2),
      senior_supply_fte: round(fteForMonth(ws, m), 2),
      senior_util: sU,
      regular_demand_hours: round(rBill, 1),
      regular_context_hours: round(rCtx, 1),
      regular_available_hours: round(rAvail, 1),
      regular_nominal_hours: round(rNom, 1),
      regular_required_fte: round(fteNeeded(rEffDem, wr, rT), 2),
      regular_supply_fte: round(fteForMonth(wr, m), 2),
      regular_util: rU,
      revenue: round(rev, 2),
      cost: round(cost, 2),
      gross_margin: round(margin, 2),
      margin_pct: round(rev > 0 ? (margin / rev) * 100 : 0, 2),
      unserved_hours: round(unserved, 1),
      sla_breach_prob: round(sla, 4),
    });

    totalRev += rev; totalCost += cost; totalUnserved += unserved; totalSBill += sBill; totalRBill += rBill;
    for (const [cid, entry] of Object.entries(snap.perAccount)) {
      acctMonths[cid] = (acctMonths[cid] || 0) + 1;
      acctAccum[cid] ??= Object.fromEntries(Object.keys(entry).map((k) => [k, 0]));
      for (const [k, v] of Object.entries(entry)) acctAccum[cid][k] += v;
    }
  }

  return aggregateSummary({
    model_id: 'deterministic',
    model_name: 'Deterministic & Cognitive Overhead',
    category: 'Analytical Benchmark',
    tagline: "Brooks' Law mentoring + Weinberg context-switching baseline",
    monthly_series: series,
    allocations: buildAllocations(scen, acctAccum, acctMonths),
    totalRev, totalCost, totalUnserved, totalSBill, totalRBill,
    diagnostics: {
      total_mentoring_hours: round(series.reduce((a, p) => a + p.senior_mentoring_hours, 0), 1),
    },
  });
}

// ---------------------------------------------------------------------------
// 2. Senior/Regular Mix Optimizer (Standalone LP/MILP Equivalent)
// ---------------------------------------------------------------------------
export function runMilpStandalone(scen: ScenarioConfig): ModelSummaryMetrics {
  const ws = scen.workforce.senior;
  const wr = scen.workforce.regular;
  const params = scen.parameters;
  const mode = scen.calculation_mode;
  const series: MonthlyCapacityPoint[] = [];
  const acctAccum: Record<string, Record<string, number>> = {};
  const acctMonths: Record<string, number> = {};
  let totalRev = 0, totalCost = 0, totalUnserved = 0, totalSBill = 0, totalRBill = 0;

  for (let m = 1; m <= scen.horizon_months; m++) {
    const base = evaluateMonthBaseline(scen, m);
    const sNom = nominalHours(ws, m), rNom = nominalHours(wr, m);
    const sAvail = availableHours(ws, m), rAvail = availableHours(wr, m);
    const capS = sAvail * (mode === 'target_utilization' ? ws.target_utilization : ws.max_utilization);
    const capR = rAvail * (mode === 'target_utilization' ? wr.target_utilization : wr.max_utilization);

    // Coordinate optimization: shift Senior share within [p_min, p_max] to relieve overloaded pool & boost margin
    const overrides: Record<string, number> = {};
    const sLoadRatio = (base.sBill + base.sMentor + base.sCtx) / Math.max(1, capS);
    const rLoadRatio = (base.rBill + base.rCtx) / Math.max(1, capR);
    for (const c of base.active) {
      const [pMin, pMax] = seniorShareBounds(c, params);
      const baseP = computeSeniorShare(c, params);
      if (sLoadRatio > rLoadRatio + 0.05) {
        // Relieve Senior bottleneck by shifting toward pMin on lower-complexity accounts
        overrides[c.id] = c.complexity_tier <= 3 ? pMin : 0.5 * (pMin + baseP);
      } else if (rLoadRatio > sLoadRatio + 0.05) {
        overrides[c.id] = pMax;
      } else {
        // Favor slightly higher margin mix
        const [sr, rr] = effectiveBillRates(c, scen);
        const sMargin = sr - ws.cost_rate;
        const rMargin = rr - wr.cost_rate;
        overrides[c.id] = sMargin > rMargin ? Math.min(pMax, baseP + params.senior_flex_band * 0.5) : pMin;
      }
    }

    const opt = evaluateMonthBaseline(scen, m, overrides);
    let sBill = opt.sBill, rBill = opt.rBill, sMentor = opt.sMentor, sCtx = opt.sCtx, rCtx = opt.rCtx;
    let rev = opt.revenue, unserved = 0;

    // Priority-based shedding in supply_constrained mode
    if (mode === 'supply_constrained') {
      const sEff = sBill + sMentor + sCtx;
      const rEff = rBill + rCtx;
      if (sEff > capS || rEff > capR) {
        const sorted = [...opt.active].sort((a, b) => a.priority - b.priority);
        let sEx = Math.max(0, sEff - capS);
        let rEx = Math.max(0, rEff - capR);
        for (const c of sorted) {
          if (sEx <= 0 && rEx <= 0) break;
          const e = opt.perAccount[c.id];
          const cutFrac = Math.min(
            1,
            Math.max(
              e.senior_hours > 0 ? sEx / (e.senior_hours + e.mentoring_hours + 1) : 0,
              e.regular_hours > 0 ? rEx / (e.regular_hours + 1) : 0,
            ),
          );
          const cutS = e.senior_hours * cutFrac;
          const cutR = e.regular_hours * cutFrac;
          const cutM = e.mentoring_hours * cutFrac;
          unserved += cutS + cutR;
          sBill -= cutS; rBill -= cutR; sMentor -= cutM;
          rev -= e.revenue * cutFrac;
          sEx = Math.max(0, sEx - (cutS + cutM));
          rEx = Math.max(0, rEx - cutR);
        }
        sCtx = sBill * (opt.sBill > 0 ? opt.sCtx / opt.sBill : 0);
        rCtx = rBill * (opt.rBill > 0 ? opt.rCtx / opt.rBill : 0);
      }
    }

    const extraS = mode === 'supply_constrained' ? 0 : Math.max(0, sBill + sMentor + sCtx - capS);
    const extraR = mode === 'supply_constrained' ? 0 : Math.max(0, rBill + rCtx - capR);
    const cost =
      sNom * ws.cost_rate +
      rNom * wr.cost_rate +
      (extraS * ws.cost_rate + extraR * wr.cost_rate) * params.contractor_rate_multiplier;
    const margin = rev - cost;

    const sU = utilTriple(sBill, sMentor, sCtx, sNom, sAvail);
    const rU = utilTriple(rBill, 0, rCtx, rNom, rAvail);
    const sla = Math.min(1, Math.max(unserved / Math.max(1, opt.sBill + opt.rBill) * 1.5, Math.max(0, (Math.max(sU.effective_cognitive, rU.effective_cognitive) - 0.82) / 0.28)));

    series.push({
      month: m,
      label: MONTH_LABELS[m - 1] ?? `M${m}`,
      active_customerships: opt.active.length,
      senior_demand_hours: round(sBill, 1),
      senior_mentoring_hours: round(sMentor, 1),
      senior_context_hours: round(sCtx, 1),
      senior_available_hours: round(sAvail, 1),
      senior_nominal_hours: round(sNom, 1),
      senior_required_fte: round(fteNeeded(sBill + sMentor + sCtx, ws, ws.target_utilization), 2),
      senior_supply_fte: round(fteForMonth(ws, m), 2),
      senior_util: sU,
      regular_demand_hours: round(rBill, 1),
      regular_context_hours: round(rCtx, 1),
      regular_available_hours: round(rAvail, 1),
      regular_nominal_hours: round(rNom, 1),
      regular_required_fte: round(fteNeeded(rBill + rCtx, wr, wr.target_utilization), 2),
      regular_supply_fte: round(fteForMonth(wr, m), 2),
      regular_util: rU,
      revenue: round(rev, 2),
      cost: round(cost, 2),
      gross_margin: round(margin, 2),
      margin_pct: round(rev > 0 ? (margin / rev) * 100 : 0, 2),
      unserved_hours: round(unserved, 1),
      sla_breach_prob: round(sla, 4),
    });

    totalRev += rev; totalCost += cost; totalUnserved += unserved; totalSBill += sBill; totalRBill += rBill;
    for (const [cid, entry] of Object.entries(opt.perAccount)) {
      acctMonths[cid] = (acctMonths[cid] || 0) + 1;
      acctAccum[cid] ??= Object.fromEntries(Object.keys(entry).map((k) => [k, 0]));
      for (const [k, v] of Object.entries(entry)) acctAccum[cid][k] += v;
    }
  }

  return aggregateSummary({
    model_id: 'milp',
    model_name: 'LP / MILP Mix Optimizer',
    category: 'Exact Operations Research',
    tagline: 'Optimal Senior/Regular mix maximizing margin under complexity & mentoring constraints',
    monthly_series: series,
    allocations: buildAllocations(scen, acctAccum, acctMonths),
    totalRev, totalCost, totalUnserved, totalSBill, totalRBill,
    diagnostics: { solver: 'Portable In-Browser Optimizer' },
  });
}

// ---------------------------------------------------------------------------
// 3. Queueing & Congestion-Aware (Kingman VUT / Erlang-C)
// ---------------------------------------------------------------------------
export function erlangC(servers: number, rho: number): number {
  if (rho <= 0) return 0;
  if (rho >= 0.995) return 1;
  const c = Math.max(1, Math.round(servers));
  const a = c * rho;
  let term = (1 - rho) / rho;
  let sumScaled = term;
  for (let k = c - 1; k >= 1; k--) {
    term *= k / a;
    sumScaled += term;
    if (sumScaled > 1e16) return 0;
    if (k < a && term < 1e-16 * sumScaled) break;
  }
  return 1 / (1 + sumScaled);
}

export function kingmanWait(servers: number, rho: number, ca2: number, cs2: number): number {
  if (rho <= 0.01) return 0;
  const r = Math.min(0.985, rho);
  return (erlangC(servers, r) / (Math.max(1, servers) * (1 - r))) * ((ca2 + cs2) / 2);
}

function sustainableCeiling(servers: number, ca2: number, cs2: number, thresh: number): number {
  let lo = 0.35, hi = 0.97;
  for (let i = 0; i < 24; i++) {
    const mid = 0.5 * (lo + hi);
    if (kingmanWait(servers, mid, ca2, cs2) <= thresh) lo = mid;
    else hi = mid;
  }
  return round(lo, 4);
}

export function runQueueing(scen: ScenarioConfig): ModelSummaryMetrics {
  const ws = scen.workforce.senior, wr = scen.workforce.regular, params = scen.parameters;
  const series: MonthlyCapacityPoint[] = [];
  const acctAccum: Record<string, Record<string, number>> = {};
  const acctMonths: Record<string, number> = {};
  let totalRev = 0, totalCost = 0, totalSBill = 0, totalRBill = 0, rwS = 0, rwR = 0;
  const sCeils: number[] = [], rCeils: number[] = [], sWqs: number[] = [], rWqs: number[] = [], cs2s: number[] = [];

  for (let m = 1; m <= scen.horizon_months; m++) {
    const snap = evaluateMonthBaseline(scen, m);
    const sNom = nominalHours(ws, m), rNom = nominalHours(wr, m);
    const sAvail = availableHours(ws, m), rAvail = availableHours(wr, m);
    const sFte = fteForMonth(ws, m), rFte = fteForMonth(wr, m);
    const nA = Math.max(1, snap.active.length);
    const uBar = snap.active.reduce((a, c) => a + normFactor(c.complexity_factors.scope_uncertainty), 0) / nA;
    const dBar = snap.active.reduce((a, c) => a + normFactor(c.complexity_factors.technical_difficulty), 0) / nA;
    const slaBar = snap.active.reduce((a, c) => a + normFactor(c.complexity_factors.sla_criticality), 0) / nA;

    const cs2S = params.base_service_cv_squared * (1 + 1.5 * uBar + 0.7 * dBar);
    const cs2R = params.base_service_cv_squared * (1 + 1.1 * uBar + 0.4 * dBar);
    cs2s.push(cs2S);
    const effThresh = Math.max(0.1, params.sla_wait_threshold_ratio * (1.25 - 0.55 * slaBar));

    const sEff = snap.sBill + snap.sMentor + snap.sCtx;
    const rEff = snap.rBill + snap.rCtx;
    const rhoS = sEff / Math.max(1, sAvail);
    const rhoR = rEff / Math.max(1, rAvail);
    const wqS = kingmanWait(sFte, rhoS, params.arrival_cv_squared, cs2S);
    const wqR = kingmanWait(rFte, rhoR, params.arrival_cv_squared, cs2R);
    sWqs.push(wqS); rWqs.push(wqR);

    const rws = snap.sBill * Math.min(0.35, params.rework_amplification * wqS);
    const rwr = snap.rBill * Math.min(0.35, params.rework_amplification * wqR);
    rwS += rws; rwR += rwr;

    const sc = sustainableCeiling(sFte, params.arrival_cv_squared, cs2S, effThresh);
    const rc = sustainableCeiling(rFte, params.arrival_cv_squared, cs2R, effThresh);
    sCeils.push(sc); rCeils.push(rc);

    const pwS = erlangC(sFte, Math.min(0.99, rhoS));
    const pwR = erlangC(rFte, Math.min(0.99, rhoR));
    const bS = wqS > 0.001 ? pwS * Math.exp(-effThresh / Math.max(0.01, wqS / Math.max(0.01, pwS))) : 0;
    const bR = wqR > 0.001 ? pwR * Math.exp(-effThresh / Math.max(0.01, wqR / Math.max(0.01, pwR))) : 0;
    const sla = Math.min(1, Math.max(bS, bR, Math.max(rhoS, rhoR) >= 1 ? 1 : 0));

    const cost = snap.cost + (rws * ws.cost_rate + rwr * wr.cost_rate) * 0.6;
    const margin = snap.revenue - cost;

    series.push({
      month: m,
      label: MONTH_LABELS[m - 1] ?? `M${m}`,
      active_customerships: snap.active.length,
      senior_demand_hours: round(snap.sBill, 1),
      senior_mentoring_hours: round(snap.sMentor, 1),
      senior_context_hours: round(snap.sCtx + rws, 1),
      senior_available_hours: round(sAvail, 1),
      senior_nominal_hours: round(sNom, 1),
      senior_required_fte: round(fteNeeded(sEff + rws, ws, Math.min(ws.target_utilization, sc)), 2),
      senior_supply_fte: round(sFte, 2),
      senior_util: utilTriple(snap.sBill, snap.sMentor, snap.sCtx + rws, sNom, sAvail),
      regular_demand_hours: round(snap.rBill, 1),
      regular_context_hours: round(snap.rCtx + rwr, 1),
      regular_available_hours: round(rAvail, 1),
      regular_nominal_hours: round(rNom, 1),
      regular_required_fte: round(fteNeeded(rEff + rwr, wr, Math.min(wr.target_utilization, rc)), 2),
      regular_supply_fte: round(rFte, 2),
      regular_util: utilTriple(snap.rBill, 0, snap.rCtx + rwr, rNom, rAvail),
      revenue: round(snap.revenue, 2),
      cost: round(cost, 2),
      gross_margin: round(margin, 2),
      margin_pct: round(snap.revenue > 0 ? (margin / snap.revenue) * 100 : 0, 2),
      unserved_hours: 0,
      sla_breach_prob: round(sla, 4),
    });

    totalRev += snap.revenue; totalCost += cost; totalSBill += snap.sBill; totalRBill += snap.rBill;
    for (const [cid, entry] of Object.entries(snap.perAccount)) {
      acctMonths[cid] = (acctMonths[cid] || 0) + 1;
      acctAccum[cid] ??= Object.fromEntries(Object.keys(entry).map((k) => [k, 0]));
      for (const [k, v] of Object.entries(entry)) acctAccum[cid][k] += v;
    }
  }

  const avgCs2 = cs2s.reduce((a, b) => a + b, 0) / Math.max(1, cs2s.length);
  const curve = [];
  for (let pct = 40; pct <= 96; pct += 2) {
    const rho = pct / 100;
    curve.push({
      utilization_pct: pct,
      senior_wait_multiplier: round(Math.min(8, kingmanWait(ws.fte_count, rho, params.arrival_cv_squared, avgCs2)), 3),
      regular_wait_multiplier: round(Math.min(8, kingmanWait(wr.fte_count, rho, params.arrival_cv_squared, avgCs2 * 0.85)), 3),
      erlang_c_senior: round(erlangC(ws.fte_count, rho), 4),
      erlang_c_regular: round(erlangC(wr.fte_count, rho), 4),
    });
  }

  return aggregateSummary({
    model_id: 'queueing',
    model_name: 'Queueing & Congestion (Kingman / Erlang-C)',
    category: 'Stochastic Service Operations',
    tagline: 'Non-linear utilization cliff, rework amplification & sustainable ρ* ceiling',
    monthly_series: series,
    allocations: buildAllocations(scen, acctAccum, acctMonths),
    totalRev, totalCost, totalUnserved: 0, totalSBill, totalRBill,
    diagnostics: {
      sustainable_senior_ceiling: round(sCeils.reduce((a, b) => a + b, 0) / Math.max(1, sCeils.length), 4),
      sustainable_regular_ceiling: round(rCeils.reduce((a, b) => a + b, 0) / Math.max(1, rCeils.length), 4),
      avg_senior_wait_multiplier: round(sWqs.reduce((a, b) => a + b, 0) / Math.max(1, sWqs.length), 3),
      avg_regular_wait_multiplier: round(rWqs.reduce((a, b) => a + b, 0) / Math.max(1, rWqs.length), 3),
      total_rework_senior_hours: round(rwS, 1),
      total_rework_regular_hours: round(rwR, 1),
      effective_service_cv_squared: round(avgCs2, 3),
      congestion_curve: curve,
    },
  });
}

// ---------------------------------------------------------------------------
// 4. Correlated Monte Carlo & Chance-Constrained Simulation
// ---------------------------------------------------------------------------
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function quantile(sorted: number[], q: number): number {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor(q * (sorted.length - 1))));
  return sorted[idx];
}

function histogram(values: number[], bins = 20) {
  if (!values.length) return [];
  let min = Infinity, max = -Infinity;
  for (const v of values) { if (v < min) min = v; if (v > max) max = v; }
  const span = Math.max(1e-6, max - min);
  const counts = new Array(bins).fill(0);
  for (const v of values) {
    const bi = Math.min(bins - 1, Math.floor(((v - min) / span) * bins));
    counts[bi]++;
  }
  const w = span / bins;
  return counts.map((c, i) => ({
    bin_start: round(min + i * w, 2),
    bin_end: round(min + (i + 1) * w, 2),
    midpoint: round(min + (i + 0.5) * w, 2),
    probability: round(c / values.length, 4),
    count: c,
  }));
}

export function runMonteCarlo(scen: ScenarioConfig): ModelSummaryMetrics {
  const ws = scen.workforce.senior, wr = scen.workforce.regular, params = scen.parameters;
  const nTrials = Math.min(1800, params.mc_trials);
  const alpha = params.chance_constraint_confidence;
  const rng = mulberry32(params.random_seed || 42);
  const randn = () => {
    const u1 = Math.max(1e-9, rng());
    const u2 = rng();
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  };

  const series: MonthlyCapacityPoint[] = [];
  const acctAccum: Record<string, Record<string, number>> = {};
  const acctMonths: Record<string, number> = {};
  let totalRev = 0, totalCost = 0, totalSBill = 0, totalRBill = 0;
  let peakMean = -1;
  let peakSFte: number[] = [], peakRFte: number[] = [], peakSUtil: number[] = [], peakRUtil: number[] = [];
  const ovProbs: number[] = [], cvarS: number[] = [], cvarR: number[] = [];
  const sP50: number[] = [], sP80: number[] = [], sP90: number[] = [], sP95: number[] = [];
  const rP50: number[] = [], rP80: number[] = [], rP90: number[] = [], rP95: number[] = [];

  const sqrtRho = Math.sqrt(params.mc_portfolio_correlation);
  const sqrtOneMinusRho = Math.sqrt(Math.max(0, 1 - params.mc_portfolio_correlation));

  for (let m = 1; m <= scen.horizon_months; m++) {
    const snap = evaluateMonthBaseline(scen, m);
    const sNom = nominalHours(ws, m), rNom = nominalHours(wr, m);
    const sAvail = availableHours(ws, m), rAvail = availableHours(wr, m);
    const sFte = fteForMonth(ws, m), rFte = fteForMonth(wr, m);

    const sCsMult = 1 + snap.sCtx / Math.max(1e-6, snap.sBill);
    const rDragSum = snap.active.reduce((a, c) => a + snap.perAccount[c.id].regular_drag_hours, 0);
    const rCsMult = 1 + Math.max(0, snap.rCtx - rDragSum) / Math.max(1e-6, snap.rBill);

    const sVec = snap.active.map((c) => snap.perAccount[c.id].senior_hours * sCsMult + snap.perAccount[c.id].mentoring_hours);
    const rVec = snap.active.map((c) => snap.perAccount[c.id].regular_hours * rCsMult + snap.perAccount[c.id].regular_drag_hours);
    const sigmas = snap.active.map((c) => effortSigma(c, params));

    const sSim: number[] = new Array(nTrials);
    const rSim: number[] = new Array(nTrials);
    let ovCount = 0;
    const sDef: number[] = new Array(nTrials);
    const rDef: number[] = new Array(nTrials);

    for (let t = 0; t < nTrials; t++) {
      // Exact equicorrelation factor decomposition: Z_i = sqrt(rho)*G + sqrt(1-rho)*E_i
      const common = randn();
      let st = 0, rt = 0;
      for (let i = 0; i < snap.active.length; i++) {
        const z = sqrtRho * common + sqrtOneMinusRho * randn();
        const mult = Math.exp(sigmas[i] * z - 0.5 * sigmas[i] * sigmas[i]);
        st += sVec[i] * mult;
        rt += rVec[i] * mult;
      }
      sSim[t] = st;
      rSim[t] = rt;
      const ds = Math.max(0, st - sAvail * ws.max_utilization);
      const dr = Math.max(0, rt - rAvail * wr.max_utilization);
      sDef[t] = ds;
      rDef[t] = dr;
      if (ds > 0 || dr > 0) ovCount++;
    }

    const sHPerFte = ws.nominal_hours_per_month * netAvailRatio(ws) * ws.target_utilization;
    const rHPerFte = wr.nominal_hours_per_month * netAvailRatio(wr) * wr.target_utilization;
    const sFteArr = sSim.map((v) => v / Math.max(1, sHPerFte));
    const rFteArr = rSim.map((v) => v / Math.max(1, rHPerFte));
    const sFteSorted = [...sFteArr].sort((a, b) => a - b);
    const rFteSorted = [...rFteArr].sort((a, b) => a - b);
    const sSimSorted = [...sSim].sort((a, b) => a - b);
    const rSimSorted = [...rSim].sort((a, b) => a - b);

    sP50.push(quantile(sFteSorted, 0.5)); sP80.push(quantile(sFteSorted, 0.8)); sP90.push(quantile(sFteSorted, 0.9)); sP95.push(quantile(sFteSorted, 0.95));
    rP50.push(quantile(rFteSorted, 0.5)); rP80.push(quantile(rFteSorted, 0.8)); rP90.push(quantile(rFteSorted, 0.9)); rP95.push(quantile(rFteSorted, 0.95));

    const ovM = ovCount / nTrials;
    ovProbs.push(ovM);
    const sDefSorted = [...sDef].sort((a, b) => a - b);
    const rDefSorted = [...rDef].sort((a, b) => a - b);
    const tailIdx = Math.floor(0.95 * (nTrials - 1));
    cvarS.push(sDefSorted.slice(tailIdx).reduce((a, b) => a + b, 0) / Math.max(1, nTrials - tailIdx));
    cvarR.push(rDefSorted.slice(tailIdx).reduce((a, b) => a + b, 0) / Math.max(1, nTrials - tailIdx));

    const meanSDef = sDef.reduce((a, b) => a + b, 0) / nTrials;
    const meanRDef = rDef.reduce((a, b) => a + b, 0) / nTrials;
    const cost = sNom * ws.cost_rate + rNom * wr.cost_rate + (meanSDef * ws.cost_rate + meanRDef * wr.cost_rate) * params.contractor_rate_multiplier;
    const margin = snap.revenue - cost;

    const sBuf = Math.max(0, quantile(sSimSorted, alpha) - (snap.sBill + snap.sMentor + snap.sCtx));
    const rBuf = Math.max(0, quantile(rSimSorted, alpha) - (snap.rBill + snap.rCtx));

    const meanLoad = (sSim.reduce((a, b) => a + b, 0) + rSim.reduce((a, b) => a + b, 0)) / nTrials;
    if (meanLoad > peakMean) {
      peakMean = meanLoad;
      peakSFte = sFteArr;
      peakRFte = rFteArr;
      peakSUtil = sSim.map((v) => (v / Math.max(1, sAvail)) * 100);
      peakRUtil = rSim.map((v) => (v / Math.max(1, rAvail)) * 100);
    }

    series.push({
      month: m,
      label: MONTH_LABELS[m - 1] ?? `M${m}`,
      active_customerships: snap.active.length,
      senior_demand_hours: round(snap.sBill, 1),
      senior_mentoring_hours: round(snap.sMentor, 1),
      senior_context_hours: round(snap.sCtx + sBuf, 1),
      senior_available_hours: round(sAvail, 1),
      senior_nominal_hours: round(sNom, 1),
      senior_required_fte: round(quantile(sFteSorted, alpha), 2),
      senior_supply_fte: round(sFte, 2),
      senior_util: utilTriple(snap.sBill, snap.sMentor, snap.sCtx + sBuf, sNom, sAvail),
      regular_demand_hours: round(snap.rBill, 1),
      regular_context_hours: round(snap.rCtx + rBuf, 1),
      regular_available_hours: round(rAvail, 1),
      regular_nominal_hours: round(rNom, 1),
      regular_required_fte: round(quantile(rFteSorted, alpha), 2),
      regular_supply_fte: round(rFte, 2),
      regular_util: utilTriple(snap.rBill, 0, snap.rCtx + rBuf, rNom, rAvail),
      revenue: round(snap.revenue, 2),
      cost: round(cost, 2),
      gross_margin: round(margin, 2),
      margin_pct: round(snap.revenue > 0 ? (margin / snap.revenue) * 100 : 0, 2),
      unserved_hours: 0,
      sla_breach_prob: round(ovM, 4),
    });

    totalRev += snap.revenue; totalCost += cost; totalSBill += snap.sBill; totalRBill += snap.rBill;
    for (const [cid, entry] of Object.entries(snap.perAccount)) {
      acctMonths[cid] = (acctMonths[cid] || 0) + 1;
      acctAccum[cid] ??= Object.fromEntries(Object.keys(entry).map((k) => [k, 0]));
      for (const [k, v] of Object.entries(entry)) acctAccum[cid][k] += v;
    }
  }

  const avgOv = ovProbs.reduce((a, b) => a + b, 0) / Math.max(1, ovProbs.length);
  return aggregateSummary({
    model_id: 'monte_carlo',
    model_name: `Monte Carlo & Chance-Constrained (P${Math.round(alpha * 100)})`,
    category: 'Risk-Aware Simulation',
    tagline: `${nTrials.toLocaleString()} correlated effort trials with CVaR95 tail risk`,
    monthly_series: series,
    allocations: buildAllocations(scen, acctAccum, acctMonths),
    totalRev, totalCost, totalUnserved: 0, totalSBill, totalRBill,
    overloadOverride: avgOv,
    slaOverride: avgOv,
    diagnostics: {
      trials: nTrials,
      confidence_level: alpha,
      portfolio_correlation: params.mc_portfolio_correlation,
      senior_fte_percentiles: { p50: round(Math.max(0, ...sP50), 2), p80: round(Math.max(0, ...sP80), 2), p90: round(Math.max(0, ...sP90), 2), p95: round(Math.max(0, ...sP95), 2) },
      regular_fte_percentiles: { p50: round(Math.max(0, ...rP50), 2), p80: round(Math.max(0, ...rP80), 2), p90: round(Math.max(0, ...rP90), 2), p95: round(Math.max(0, ...rP95), 2) },
      cvar95_senior_deficit_hours: round(Math.max(0, ...cvarS), 1),
      cvar95_regular_deficit_hours: round(Math.max(0, ...cvarR), 1),
      senior_fte_histogram: histogram(peakSFte),
      regular_fte_histogram: histogram(peakRFte),
      senior_util_histogram: histogram(peakSUtil),
      regular_util_histogram: histogram(peakRUtil),
    },
  });
}

// ---------------------------------------------------------------------------
// 5. Distributionally Robust Optimization (Wasserstein + Scarf Moment DRO)
// ---------------------------------------------------------------------------
function droCap(mean: number, std: number, eps: number, covInf: number, shortMult: number): [number, number] {
  if (mean <= 0) return [0, 0];
  const sInf = std * Math.sqrt(Math.max(1, covInf));
  const r = Math.max(0.15, shortMult - 1);
  const mBuf = Math.max(0, 0.5 * sInf * (Math.sqrt(r) - 1 / Math.sqrt(r)));
  const wBuf = eps * mean * Math.sqrt(shortMult / 2);
  return [mean + mBuf + wBuf, mBuf + wBuf];
}

function wcShortfall(supply: number, mean: number, std: number, eps: number, covInf: number): number {
  if (mean <= 0) return 0;
  const sInf = std * Math.sqrt(Math.max(1, covInf));
  const d = mean - supply;
  return 0.5 * (Math.sqrt(d * d + sInf * sInf) + d) + eps * mean;
}

export function runDro(scen: ScenarioConfig): ModelSummaryMetrics {
  const ws = scen.workforce.senior, wr = scen.workforce.regular, params = scen.parameters;
  const series: MonthlyCapacityPoint[] = [];
  const acctAccum: Record<string, Record<string, number>> = {};
  const acctMonths: Record<string, number> = {};
  let totalRev = 0, totalCost = 0, totalSBill = 0, totalRBill = 0, wcS = 0, wcR = 0;
  let peak = { sMean: 0, sStd: 0, rMean: 0, rStd: 0, sAvail: 1, rAvail: 1 };

  for (let m = 1; m <= scen.horizon_months; m++) {
    const snap = evaluateMonthBaseline(scen, m);
    const sNom = nominalHours(ws, m), rNom = nominalHours(wr, m);
    const sAvail = availableHours(ws, m), rAvail = availableHours(wr, m);
    const sCsMult = 1 + snap.sCtx / Math.max(1e-6, snap.sBill);
    const rDragSum = snap.active.reduce((a, c) => a + snap.perAccount[c.id].regular_drag_hours, 0);
    const rCsMult = 1 + Math.max(0, snap.rCtx - rDragSum) / Math.max(1e-6, snap.rBill);

    const sStdV = snap.active.map((c) => (snap.perAccount[c.id].senior_hours * sCsMult + snap.perAccount[c.id].mentoring_hours) * effortSigma(c, params));
    const rStdV = snap.active.map((c) => (snap.perAccount[c.id].regular_hours * rCsMult + snap.perAccount[c.id].regular_drag_hours) * effortSigma(c, params));

    const rho = params.mc_portfolio_correlation;
    const sumSq = (arr: number[]) => arr.reduce((a, v) => a + v * v, 0);
    const sumAll = (arr: number[]) => arr.reduce((a, v) => a + v, 0);
    const sStd = Math.sqrt(Math.max(0, (1 - rho) * sumSq(sStdV) + rho * sumAll(sStdV) ** 2));
    const rStd = Math.sqrt(Math.max(0, (1 - rho) * sumSq(rStdV) + rho * sumAll(rStdV) ** 2));
    const sMean = snap.sBill + snap.sMentor + snap.sCtx;
    const rMean = snap.rBill + snap.rCtx;

    if (sMean + rMean > peak.sMean + peak.rMean) peak = { sMean, sStd, rMean, rStd, sAvail, rAvail };

    const [sRob, sBuf] = droCap(sMean, sStd, params.dro_wasserstein_radius, params.dro_covariance_inflation, params.dro_shortfall_penalty_mult);
    const [rRob, rBuf] = droCap(rMean, rStd, params.dro_wasserstein_radius, params.dro_covariance_inflation, params.dro_shortfall_penalty_mult);
    const wcs = wcShortfall(sAvail * ws.max_utilization, sMean, sStd, params.dro_wasserstein_radius, params.dro_covariance_inflation);
    const wcr = wcShortfall(rAvail * wr.max_utilization, rMean, rStd, params.dro_wasserstein_radius, params.dro_covariance_inflation);
    wcS += wcs; wcR += wcr;

    const cost = sNom * ws.cost_rate + rNom * wr.cost_rate + (wcs * ws.cost_rate + wcr * wr.cost_rate) * params.dro_shortfall_penalty_mult;
    const margin = snap.revenue - cost;
    const sSlack = sAvail * ws.max_utilization - sMean;
    const rSlack = rAvail * wr.max_utilization - rMean;
    const sSig = sStd * Math.sqrt(params.dro_covariance_inflation) + params.dro_wasserstein_radius * sMean;
    const rSig = rStd * Math.sqrt(params.dro_covariance_inflation) + params.dro_wasserstein_radius * rMean;
    const sla = Math.min(1, Math.max(sSlack > 0 ? (sSig * sSig) / (sSig * sSig + sSlack * sSlack) : 1, rSlack > 0 ? (rSig * rSig) / (rSig * rSig + rSlack * rSlack) : 1));

    series.push({
      month: m,
      label: MONTH_LABELS[m - 1] ?? `M${m}`,
      active_customerships: snap.active.length,
      senior_demand_hours: round(snap.sBill, 1),
      senior_mentoring_hours: round(snap.sMentor, 1),
      senior_context_hours: round(snap.sCtx + sBuf, 1),
      senior_available_hours: round(sAvail, 1),
      senior_nominal_hours: round(sNom, 1),
      senior_required_fte: round(fteNeeded(sRob, ws, ws.target_utilization), 2),
      senior_supply_fte: round(fteForMonth(ws, m), 2),
      senior_util: utilTriple(snap.sBill, snap.sMentor, snap.sCtx + sBuf, sNom, sAvail),
      regular_demand_hours: round(snap.rBill, 1),
      regular_context_hours: round(snap.rCtx + rBuf, 1),
      regular_available_hours: round(rAvail, 1),
      regular_nominal_hours: round(rNom, 1),
      regular_required_fte: round(fteNeeded(rRob, wr, wr.target_utilization), 2),
      regular_supply_fte: round(fteForMonth(wr, m), 2),
      regular_util: utilTriple(snap.rBill, 0, snap.rCtx + rBuf, rNom, rAvail),
      revenue: round(snap.revenue, 2),
      cost: round(cost, 2),
      gross_margin: round(margin, 2),
      margin_pct: round(snap.revenue > 0 ? (margin / snap.revenue) * 100 : 0, 2),
      unserved_hours: 0,
      sla_breach_prob: round(sla, 4),
    });

    totalRev += snap.revenue; totalCost += cost; totalSBill += snap.sBill; totalRBill += snap.rBill;
    for (const [cid, entry] of Object.entries(snap.perAccount)) {
      acctMonths[cid] = (acctMonths[cid] || 0) + 1;
      acctAccum[cid] ??= Object.fromEntries(Object.keys(entry).map((k) => [k, 0]));
      for (const [k, v] of Object.entries(entry)) acctAccum[cid][k] += v;
    }
  }

  const robustnessCurve = [];
  for (let step = 0; step <= 30; step += 3) {
    const eps = step / 100;
    const [sh] = droCap(peak.sMean, peak.sStd, eps, params.dro_covariance_inflation, params.dro_shortfall_penalty_mult);
    const [rh] = droCap(peak.rMean, peak.rStd, eps, params.dro_covariance_inflation, params.dro_shortfall_penalty_mult);
    const wsE = wcShortfall(peak.sAvail * ws.max_utilization, peak.sMean, peak.sStd, eps, params.dro_covariance_inflation);
    const wrE = wcShortfall(peak.rAvail * wr.max_utilization, peak.rMean, peak.rStd, eps, params.dro_covariance_inflation);
    robustnessCurve.push({
      epsilon: round(eps, 2),
      senior_required_fte: round(fteNeeded(sh, ws, ws.target_utilization), 2),
      regular_required_fte: round(fteNeeded(rh, wr, wr.target_utilization), 2),
      worst_case_shortfall_hours: round(wsE + wrE, 1),
    });
  }

  const avgSla = series.reduce((a, p) => a + p.sla_breach_prob, 0) / Math.max(1, series.length);
  return aggregateSummary({
    model_id: 'dro',
    model_name: `Distributionally Robust (Wasserstein ε=${params.dro_wasserstein_radius.toFixed(2)})`,
    category: 'Modern Robust OR (2018–2026)',
    tagline: 'Ambiguity-set staffing resilient to miscalibrated complexity & tail shocks',
    monthly_series: series,
    allocations: buildAllocations(scen, acctAccum, acctMonths),
    totalRev, totalCost, totalUnserved: 0, totalSBill, totalRBill,
    overloadOverride: avgSla,
    slaOverride: avgSla,
    diagnostics: {
      wasserstein_radius: params.dro_wasserstein_radius,
      worst_case_senior_shortfall_hours: round(wcS, 1),
      worst_case_regular_shortfall_hours: round(wcR, 1),
      robustness_curve: robustnessCurve,
    },
  });
}

// ---------------------------------------------------------------------------
// 6. Multi-Objective Pareto Frontier
// ---------------------------------------------------------------------------
export function runPareto(scen: ScenarioConfig): ModelSummaryMetrics {
  const ws = scen.workforce.senior, wr = scen.workforce.regular, params = scen.parameters;
  const baseSnaps = Array.from({ length: scen.horizon_months }, (_, i) => evaluateMonthBaseline(scen, i + 1));
  const activeAny = scen.customerships.filter((c) => c.active);
  if (activeAny.length === 0) {
    const empty = runDeterministic(scen);
    return {
      ...empty,
      model_id: 'pareto',
      model_name: 'Multi-Objective Pareto Optimum',
      category: 'Multi-Criteria Decision Analysis',
      tagline: 'Add customers to compute the Margin vs. SLA Risk Pareto frontier',
      diagnostics: { frontier_points: [], knee_index: 0, knee_point: null },
    };
  }
  const nA = Math.max(1, activeAny.length);
  const uBar = activeAny.reduce((a, c) => a + normFactor(c.complexity_factors.scope_uncertainty), 0) / nA;
  const dBar = activeAny.reduce((a, c) => a + normFactor(c.complexity_factors.technical_difficulty), 0) / nA;
  const cs2S = params.base_service_cv_squared * (1 + 1.5 * uBar + 0.7 * dBar);
  const cs2R = params.base_service_cv_squared * (1 + 1.1 * uBar + 0.4 * dBar);

  const peakS = Math.max(100, ...baseSnaps.map((s) => s.sBill + s.sMentor + s.sCtx));
  const peakR = Math.max(100, ...baseSnaps.map((s) => s.rBill + s.rCtx));
  const sMid = fteNeeded(peakS, ws, ws.target_utilization);
  const rMid = fteNeeded(peakR, wr, wr.target_utilization);
  const linspace = (a: number, b: number, n: number) =>
    Array.from({ length: n }, (_, i) => a + ((b - a) * i) / Math.max(1, n - 1));

  const sGrid = linspace(Math.max(1, Math.min(ws.fte_count * 0.72, sMid * 0.75)), Math.max(ws.fte_count * 1.45, sMid * 1.45), 8);
  const rGrid = linspace(Math.max(1, Math.min(wr.fte_count * 0.72, rMid * 0.75)), Math.max(wr.fte_count * 1.45, rMid * 1.45), 8);

  const candidates: any[] = [];
  for (const sFte of sGrid) {
    const sNom = sFte * ws.nominal_hours_per_month;
    const sAvail = sNom * netAvailRatio(ws);
    for (const rFte of rGrid) {
      const rNom = rFte * wr.nominal_hours_per_month;
      const rAvail = rNom * netAvailRatio(wr);
      let totRev = 0, totCost = 0, maxSEff = 0, avgSEff = 0, avgREff = 0, slaSum = 0;
      for (const sn of baseSnaps) {
        const sEff = sn.sBill + sn.sMentor + sn.sCtx;
        const rEff = sn.rBill + sn.rCtx;
        const rhoS = sEff / Math.max(1, sAvail), rhoR = rEff / Math.max(1, rAvail);
        const wqS = kingmanWait(sFte, Math.min(0.985, rhoS), params.arrival_cv_squared, cs2S);
        const wqR = kingmanWait(rFte, Math.min(0.985, rhoR), params.arrival_cv_squared, cs2R);
        const rwS = sn.sBill * Math.min(0.3, params.rework_amplification * wqS);
        const rwR = sn.rBill * Math.min(0.3, params.rework_amplification * wqR);
        const uS = (sEff + rwS) / Math.max(1, sAvail);
        const uR = (rEff + rwR) / Math.max(1, rAvail);
        maxSEff = Math.max(maxSEff, uS); avgSEff += uS; avgREff += uR;
        const ovS = Math.max(0, sEff + rwS - sAvail * ws.max_utilization);
        const ovR = Math.max(0, rEff + rwR - rAvail * wr.max_utilization);
        totRev += sn.revenue;
        totCost += sNom * ws.cost_rate + rNom * wr.cost_rate + (ovS * ws.cost_rate + ovR * wr.cost_rate) * params.contractor_rate_multiplier + (rwS * ws.cost_rate + rwR * wr.cost_rate) * 0.45;
        const pwS = erlangC(sFte, Math.min(0.99, rhoS));
        const pwR = erlangC(rFte, Math.min(0.99, rhoR));
        const bS = wqS > 0.001 ? pwS * Math.exp(-params.sla_wait_threshold_ratio / Math.max(0.01, wqS / Math.max(0.01, pwS))) : 0;
        const bR = wqR > 0.001 ? pwR * Math.exp(-params.sla_wait_threshold_ratio / Math.max(0.01, wqR / Math.max(0.01, pwR))) : 0;
        slaSum += Math.min(1, Math.max(bS, bR, Math.max(rhoS, rhoR) >= 1 ? 1 : 0));
      }
      const margin = totRev - totCost;
      candidates.push({
        senior_fte: round(sFte, 2),
        regular_fte: round(rFte, 2),
        margin_pct: round(totRev > 0 ? (margin / totRev) * 100 : 0, 2),
        total_margin: round(margin, 2),
        total_cost: round(totCost, 2),
        total_revenue: round(totRev, 2),
        sla_risk: round(slaSum / scen.horizon_months, 4),
        senior_effective_util: round(avgSEff / scen.horizon_months, 4),
        regular_effective_util: round(avgREff / scen.horizon_months, 4),
        peak_senior_effective_util: round(maxSEff, 4),
      });
    }
  }

  // Filter non-dominated
  const frontier = candidates.filter(
    (a, i) =>
      !candidates.some(
        (b, j) =>
          i !== j &&
          b.margin_pct >= a.margin_pct - 1e-6 &&
          b.sla_risk <= a.sla_risk + 1e-6 &&
          b.peak_senior_effective_util <= a.peak_senior_effective_util + 1e-6 &&
          (b.margin_pct > a.margin_pct + 1e-4 || b.sla_risk < a.sla_risk - 1e-4 || b.peak_senior_effective_util < a.peak_senior_effective_util - 1e-4),
      ),
  );
  frontier.sort((a, b) => b.margin_pct - a.margin_pct);

  // Pick knee point
  const mins = [
    Math.min(...frontier.map((p) => -p.margin_pct)),
    Math.min(...frontier.map((p) => p.sla_risk)),
    Math.min(...frontier.map((p) => p.peak_senior_effective_util)),
  ];
  const maxs = [
    Math.max(...frontier.map((p) => -p.margin_pct)),
    Math.max(...frontier.map((p) => p.sla_risk)),
    Math.max(...frontier.map((p) => p.peak_senior_effective_util)),
  ];
  let kneeIdx = 0, bestDist = Infinity;
  frontier.forEach((p, idx) => {
    const n0 = (-p.margin_pct - mins[0]) / Math.max(1e-6, maxs[0] - mins[0]);
    const n1 = (p.sla_risk - mins[1]) / Math.max(1e-6, maxs[1] - mins[1]);
    const n2 = (p.peak_senior_effective_util - mins[2]) / Math.max(1e-6, maxs[2] - mins[2]);
    const d = Math.sqrt(0.36 * n0 * n0 + 0.36 * n1 * n1 + 0.28 * n2 * n2);
    if (d < bestDist) { bestDist = d; kneeIdx = idx; }
  });
  frontier.forEach((p, i) => {
    p.id = `pareto-${i + 1}`;
    p.is_knee = i === kneeIdx;
    p.profile = i === kneeIdx ? 'Balanced Optimum (Knee)' : p.margin_pct >= frontier[kneeIdx].margin_pct + 2.5 ? 'Margin-Focused' : 'Low-Risk / High-Resilience';
  });

  const knee = frontier[kneeIdx] ?? candidates[0];
  const det = runDeterministic(scen);
  return {
    ...det,
    model_id: 'pareto',
    model_name: 'Multi-Objective Pareto Optimum',
    category: 'Multi-Criteria Decision Analysis',
    tagline: `${frontier.length} non-dominated staffing trade-offs (Margin vs. SLA Risk vs. Senior Load)`,
    avg_senior_required_fte: knee.senior_fte,
    peak_senior_required_fte: knee.senior_fte,
    avg_regular_required_fte: knee.regular_fte,
    peak_regular_required_fte: knee.regular_fte,
    senior_fte_gap: round(knee.senior_fte - ws.fte_count, 2),
    regular_fte_gap: round(knee.regular_fte - wr.fte_count, 2),
    total_cost: knee.total_cost,
    total_margin: knee.total_margin,
    margin_pct: knee.margin_pct,
    sla_breach_risk: knee.sla_risk,
    overload_probability: knee.sla_risk,
    diagnostics: { frontier_points: frontier, knee_index: kneeIdx, knee_point: knee },
  };
}

export function runAllModelsLocal(scen: ScenarioConfig): ComparisonResponse {
  const det = runDeterministic(scen);
  const milp = runMilpStandalone(scen);
  const queue = runQueueing(scen);
  const mc = runMonteCarlo(scen);
  const dro = runDro(scen);
  const pareto = runPareto(scen);
  const models = [det, milp, queue, mc, dro, pareto];

  const insights: string[] = [];
  const hiddenGap = (det.senior_util.effective_cognitive - det.senior_util.net_available) * 100;
  if (hiddenGap >= 10) {
    insights.push(
      `Hidden Senior Saturation: Seniors show ${(det.senior_util.net_available * 100).toFixed(1)}% net billable utilization, while mentoring and switching add +${hiddenGap.toFixed(1)} pp to ${(det.senior_util.effective_cognitive * 100).toFixed(1)}% effective load.`,
    );
  }
  const sCeil = Number(queue.diagnostics.sustainable_senior_ceiling ?? 0.85);
  insights.push(
    queue.peak_senior_effective_util > sCeil
      ? `Queueing Cliff Warning: Peak Senior load (${(queue.peak_senior_effective_util * 100).toFixed(1)}%) exceeds the Kingman ceiling (${(sCeil * 100).toFixed(1)}%).`
      : `Healthy Queueing Margin: Peak Senior load (${(queue.peak_senior_effective_util * 100).toFixed(1)}%) stays within the Kingman ceiling (${(sCeil * 100).toFixed(1)}%).`,
  );
  insights.push(
    `Uncertainty spread (peak Senior FTE): baseline ${det.peak_senior_required_fte.toFixed(2)} FTE, Monte Carlo P${Math.round(scen.parameters.chance_constraint_confidence * 100)} ${mc.peak_senior_required_fte.toFixed(2)} FTE, DRO ${dro.peak_senior_required_fte.toFixed(2)} FTE.`,
  );
  const kp = pareto.diagnostics.knee_point;
  if (kp) {
    insights.push(
      `Pareto Balanced Optimum: ${kp.senior_fte.toFixed(1)} Senior + ${kp.regular_fte.toFixed(1)} Regular FTEs achieves ${kp.margin_pct.toFixed(1)}% margin at ${(kp.sla_risk * 100).toFixed(1)}% SLA risk.`,
    );
  }

  return {
    scenario_id: scen.id,
    scenario_name: scen.name,
    currency: scen.currency,
    horizon_months: scen.horizon_months,
    calculation_mode: scen.calculation_mode,
    preset: scen.parameters.preset,
    models,
    executive_insights: insights,
  };
}

// ---------------------------------------------------------------------------
// Teams & Named Roster Optimizers (with Mandatory Staff & Weighted Cloud Skills)
// ---------------------------------------------------------------------------
function normSkill(val: number): number {
  const v = Number(val) || 0;
  if (v <= 0) return 0;
  if (v < 1) return Math.max(0, Math.min(1, v));
  return Math.max(0, Math.min(1, v / 5));
}

function weightedAffinity(emp: RosterMember, cust: Customership): number {
  const reqW = Object.keys(cust.required_skill_weights || {}).length
    ? cust.required_skill_weights
    : Object.fromEntries((cust.required_skills || []).map((s) => [s, 4]));
  const entries = Object.entries(reqW);
  if (!entries.length) return 1;
  const empMap: Record<string, number> = {};
  for (const [k, v] of Object.entries(emp.skill_weights || {})) empMap[k.toLowerCase()] = normSkill(v);
  let tot = 0, matched = 0;
  for (const [k, w] of entries) {
    const nw = normSkill(w);
    tot += Math.max(0, nw);
    matched += Math.max(0, nw) * (empMap[k.toLowerCase()] ?? 0);
  }
  return tot > 0 ? Math.max(0, Math.min(1, matched / tot)) : 1;
}

export function computeTeamSummariesLocal(
  scen: ScenarioConfig,
  loads?: RosterPersonLoad[],
): TeamSummaryMetrics[] {
  const activeMembers = scen.roster.filter((m) => m.active);
  const loadMap = Object.fromEntries((loads ?? []).map((l) => [l.member_id, l]));
  const allSkills = Array.from(
    new Set([
      ...scen.teams.flatMap((t) => Object.keys(t.target_skill_weights || {})),
      ...activeMembers.flatMap((m) => Object.keys(m.skill_weights || {})),
    ]),
  ).sort();

  return scen.teams.map((team) => {
    const members = activeMembers.filter((m) => m.team_id === team.id);
    const sFte = members.filter((m) => m.role === 'senior').reduce((a, m) => a + m.fte, 0);
    const rFte = members.filter((m) => m.role === 'regular').reduce((a, m) => a + m.fte, 0);
    const totFte = sFte + rFte;
    const actualRatio = totFte > 0 ? sFte / totFte : 0;
    const senScore = totFte > 0 ? Math.max(0, 100 * (1 - Math.abs(actualRatio - team.target_senior_ratio) / 0.45)) : 0;

    const targetW = Object.keys(team.target_skill_weights || {}).length
      ? Object.fromEntries(Object.entries(team.target_skill_weights).map(([k, v]) => [k, normSkill(v)]))
      : Object.fromEntries(allSkills.map((s) => [s, 0.6]));

    const profile: Record<string, number> = {};
    const gaps: Record<string, number> = {};
    let covNum = 0, covDen = 0;
    for (const [sk, tw] of Object.entries(targetW)) {
      let strength = 0;
      if (totFte > 0) {
        const avgP = members.reduce((a, m) => a + m.fte * normSkill(m.skill_weights?.[sk] ?? 0), 0) / totFte;
        const peakP = Math.max(0, ...members.map((m) => normSkill(m.skill_weights?.[sk] ?? 0)));
        strength = Math.min(1, 0.55 * avgP + 0.45 * peakP);
      }
      profile[sk] = round(strength, 3);
      const desired = Math.min(0.95, 0.78 * tw);
      gaps[sk] = round(Math.max(0, desired - strength), 3);
      covNum += tw * Math.min(1, strength / Math.max(0.05, desired));
      covDen += tw;
    }

    const skillScore = covDen > 0 ? (covNum / covDen) * 100 : 100;
    const overall = 0.4 * senScore + 0.6 * skillScore;

    let bill = 0, mentor = 0, ctx = 0, avail = 0, nom = 0;
    const custSet = new Set<string>();
    for (const m of members) {
      const pool = m.role === 'senior' ? scen.workforce.senior : scen.workforce.regular;
      const pto = m.pto_pct_override ?? pool.pto_holiday_pct;
      const nr = Math.max(0.3, 1 - pto - pool.internal_admin_pct);
      nom += m.fte * pool.nominal_hours_per_month;
      avail += m.fte * pool.nominal_hours_per_month * nr;
      const ld = loadMap[m.id];
      if (ld) {
        bill += ld.billable_hours; mentor += ld.mentoring_hours; ctx += ld.context_switch_hours;
        ld.assignments.forEach((a) => custSet.add(a.customership_name));
      }
    }

    return {
      team_id: team.id,
      name: team.name,
      color: team.color,
      senior_fte: round(sFte, 2),
      regular_fte: round(rFte, 2),
      total_fte: round(totFte, 2),
      actual_senior_ratio: round(actualRatio, 3),
      target_senior_ratio: round(team.target_senior_ratio, 3),
      seniority_balance_score: round(senScore, 1),
      skill_balance_score: round(skillScore, 1),
      overall_balance_score: round(overall, 1),
      weighted_skill_profile: profile,
      skill_gaps: gaps,
      utilization: utilTriple(bill, mentor, ctx, Math.max(1, nom), Math.max(1, avail)),
      assigned_customerships: Array.from(custSet).sort(),
      member_names: members.map((m) => m.name),
    };
  });
}

export function solveRosterLocal(scen: ScenarioConfig, month = 1): RosterAssignmentResponse {
  const m = Math.max(1, Math.min(scen.horizon_months, month));
  const snap = evaluateMonthBaseline(scen, m);
  const members = scen.roster.filter((r) => r.active);
  const teamNames = Object.fromEntries(scen.teams.map((t) => [t.id, t.name]));

  const custCov: Record<string, CustomershipCoverage> = {};
  for (const c of snap.active) {
    const respIds = c.responsible_team_ids?.length
      ? Array.from(new Set(c.responsible_team_ids.filter(Boolean)))
      : c.preferred_team_id
        ? [c.preferred_team_id]
        : [];
    const respNames = respIds.map((tid) => teamNames[tid]).filter(Boolean);
    custCov[c.id] = {
      customership_id: c.id,
      name: c.name,
      complexity_tier: c.complexity_tier,
      preferred_team_id: respIds[0] ?? null,
      preferred_team_name: respNames.length ? respNames.join(', ') : 'Any team',
      responsible_team_ids: respIds,
      responsible_team_names: respNames,
      senior_required: round(snap.perAccount[c.id].senior_hours, 1),
      senior_assigned: 0,
      regular_required: round(snap.perAccount[c.id].regular_hours, 1),
      regular_assigned: 0,
      mandatory_member_ids: [...c.mandatory_member_ids],
      mandatory_met: 0,
      mandatory_total: c.mandatory_member_ids.filter((id) => members.some((emp) => emp.id === id)).length,
      weighted_skill_coverage: 0,
      assigned_staff: [],
    };
  }

  const personState: Record<
    string,
    { emp: RosterMember; nom: number; avail: number; rem: number; bill: number; mentor: number; assignments: RosterPersonLoad['assignments'] }
  > = {};
  for (const emp of members) {
    const pool = emp.role === 'senior' ? scen.workforce.senior : scen.workforce.regular;
    const pto = emp.pto_pct_override ?? pool.pto_holiday_pct;
    const nr = Math.max(0.3, 1 - pto - pool.internal_admin_pct);
    const nom = emp.fte * pool.nominal_hours_per_month;
    const avail = nom * nr;
    personState[emp.id] = { emp, nom, avail, rem: avail * pool.max_utilization, bill: 0, mentor: 0, assignments: [] };
  }

  let mandMet = 0;
  const mandTotal = Object.values(custCov).reduce((a, c) => a + c.mandatory_total, 0);
  let unassigned = 0;
  let crossTeam = 0;

  const place = (empId: string, c: Customership, hours: number, mRatio: number, isMand: boolean) => {
    if (hours <= 0.5) return;
    const st = personState[empId];
    const aff = weightedAffinity(st.emp, c);
    const respIds = custCov[c.id].responsible_team_ids ?? [];
    const isCross = Boolean(respIds.length > 0 && st.emp.team_id && !respIds.includes(st.emp.team_id));
    if (isCross) crossTeam++;
    const mh = hours * mRatio;
    st.bill += hours;
    st.mentor += mh;
    st.rem = Math.max(0, st.rem - (hours + mh));
    st.assignments.push({
      customership_id: c.id,
      customership_name: c.name,
      complexity_tier: c.complexity_tier,
      hours: round(hours, 1),
      mentoring_hours: round(mh, 1),
      skill_affinity: round(aff, 3),
      is_mandatory: isMand,
      is_cross_team: isCross,
    });
    if (isMand) { mandMet++; custCov[c.id].mandatory_met++; }
    if (st.emp.role === 'senior') custCov[c.id].senior_assigned = round(custCov[c.id].senior_assigned + hours, 1);
    else custCov[c.id].regular_assigned = round(custCov[c.id].regular_assigned + hours, 1);
    custCov[c.id].assigned_staff.push({
      member_id: st.emp.id,
      name: st.emp.name,
      role: st.emp.role,
      team_name: teamNames[st.emp.team_id || ''] ?? 'Unassigned',
      hours: round(hours, 1),
      skill_affinity: round(aff, 3),
      is_mandatory: isMand,
    });
  };

  for (const role of ['senior', 'regular'] as const) {
    const roleEmps = members.filter((e) => e.role === role);
    // 1. Place all mandatory pins FIRST (hard constraint!)
    const remainingDem: Record<string, number> = {};
    for (const c of snap.active) {
      const req = role === 'senior' ? snap.perAccount[c.id].senior_hours : snap.perAccount[c.id].regular_hours;
      const mRatio = role === 'senior' && req > 0 ? snap.perAccount[c.id].mentoring_hours / req : 0;
      let rem = req;
      const mands = roleEmps.filter((e) => c.mandatory_member_ids.includes(e.id));
      if (mands.length && req > 0.5) {
        const shareEach = req / Math.max(1, mands.length);
        for (const emp of mands) {
          const st = personState[emp.id];
          const take = Math.min(rem, Math.max(Math.min(rem, 12), Math.min(shareEach, st.rem / (1 + mRatio))));
          place(emp.id, c, take, mRatio, true);
          rem = Math.max(0, rem - take);
        }
      }
      remainingDem[c.id] = rem;
    }

    // 2. Allocate remaining hours by priority, skill affinity, and team cohesion
    const sortedCusts = [...snap.active].sort((a, b) => b.priority - a.priority);
    for (const c of sortedCusts) {
      let rem = remainingDem[c.id];
      const req = role === 'senior' ? snap.perAccount[c.id].senior_hours : snap.perAccount[c.id].regular_hours;
      const mRatio = role === 'senior' && req > 0 ? snap.perAccount[c.id].mentoring_hours / req : 0;
      const respIds = custCov[c.id].responsible_team_ids ?? [];
      const scored = roleEmps
        .filter((e) => !personState[e.id].assignments.some((a) => a.customership_id === c.id))
        .map((e) => {
          const st = personState[e.id];
          const sameTeam = respIds.length > 0 && e.team_id && respIds.includes(e.team_id) ? 0.35 : 0;
          const aff = weightedAffinity(e, c);
          const slotOk = st.assignments.length < e.max_concurrent_accounts ? 1 : 0;
          return { emp: e, score: slotOk * (aff + sameTeam + (st.rem > 10 ? 0.2 : 0)) };
        })
        .sort((a, b) => b.score - a.score);

      for (const item of scored) {
        if (rem <= 0.5) break;
        const st = personState[item.emp.id];
        if (st.assignments.length >= item.emp.max_concurrent_accounts || st.rem <= 2) continue;
        const capH = st.rem / (1 + mRatio);
        const take = Math.min(rem, capH);
        if (take > 0.5) {
          place(item.emp.id, c, take, mRatio, false);
          rem -= take;
        }
      }
      if (rem > 0.5) unassigned += rem;
    }
  }

  let totalCs = 0;
  const memberLoads: RosterPersonLoad[] = members.map((emp) => {
    const st = personState[emp.id];
    const nAccts = st.assignments.length;
    const csR = contextSwitchRate(nAccts, 0.45, scen.parameters);
    const csH = st.bill * csR;
    totalCs += csH;
    return {
      member_id: emp.id,
      name: emp.name,
      role: emp.role,
      team_id: emp.team_id,
      team_name: teamNames[emp.team_id || ''] ?? 'Unassigned',
      fte: emp.fte,
      available_hours: round(st.avail, 1),
      billable_hours: round(st.bill, 1),
      mentoring_hours: round(st.mentor, 1),
      context_switch_hours: round(csH, 1),
      assigned_accounts: nAccts,
      max_concurrent_accounts: emp.max_concurrent_accounts,
      skill_weights: emp.skill_weights,
      utilization: utilTriple(st.bill, st.mentor, csH, st.nom, st.avail),
      assignments: st.assignments,
    };
  });

  const covList = Object.values(custCov);
  covList.forEach((cov) => {
    const totH = cov.assigned_staff.reduce((a, s) => a + s.hours, 0);
    cov.weighted_skill_coverage = totH > 0 ? round(cov.assigned_staff.reduce((a, s) => a + s.hours * s.skill_affinity, 0) / totH, 3) : 0;
  });
  const avgCov = covList.length ? covList.reduce((a, c) => a + c.weighted_skill_coverage, 0) / covList.length : 1;

  return {
    month: m,
    solver_status: 'optimal (portable)',
    objective_value: round(totalCs + unassigned * 100, 1),
    total_context_switch_hours: round(totalCs, 1),
    unassigned_hours: round(unassigned, 1),
    mandatory_constraints_met: mandMet,
    mandatory_constraints_total: mandTotal,
    avg_skill_coverage: round(avgCov, 3),
    cross_team_assignments: crossTeam,
    team_summaries: computeTeamSummariesLocal(scen, memberLoads),
    members: memberLoads,
    customership_coverage: covList,
  };
}

export function balanceTeamsLocal(scen: ScenarioConfig): TeamBalanceResponse {
  const beforeSum = computeTeamSummariesLocal(scen);
  const beforeAvg = beforeSum.length ? beforeSum.reduce((a, t) => a + t.overall_balance_score, 0) / beforeSum.length : 0;
  if (!scen.teams.length || !scen.roster.length) {
    return {
      solver_status: 'empty',
      before_avg_balance_score: round(beforeAvg, 1),
      after_avg_balance_score: round(beforeAvg, 1),
      proposed_member_teams: {},
      team_summaries: beforeSum,
    };
  }

  // Local-search combinatorial optimizer (moves + swaps) maximizing average Team Balance Score
  const sim: ScenarioConfig = structuredClone(scen);
  const active = sim.roster.filter((m) => m.active);
  const scoreSim = () => {
    const sums = computeTeamSummariesLocal(sim);
    const avg = sums.reduce((a, t) => a + t.overall_balance_score, 0) / Math.max(1, sums.length);
    const minSc = Math.min(...sums.map((t) => t.overall_balance_score));
    // Reward both high average balance and no weak team
    return 0.7 * avg + 0.3 * minSc;
  };

  let bestScore = scoreSim();
  for (let pass = 0; pass < 4; pass++) {
    let improved = false;
    // Try single-member moves
    for (const emp of active) {
      const orig = emp.team_id;
      let bestTeam = orig;
      for (const team of sim.teams) {
        if (team.id === orig) continue;
        emp.team_id = team.id;
        const sc = scoreSim();
        if (sc > bestScore + 0.05) {
          bestScore = sc;
          bestTeam = team.id;
          improved = true;
        }
      }
      emp.team_id = bestTeam;
    }
    // Try pairwise swaps across teams
    for (let i = 0; i < active.length; i++) {
      for (let j = i + 1; j < active.length; j++) {
        if (active[i].team_id === active[j].team_id) continue;
        const ti = active[i].team_id, tj = active[j].team_id;
        active[i].team_id = tj; active[j].team_id = ti;
        const sc = scoreSim();
        if (sc > bestScore + 0.05) {
          bestScore = sc;
          improved = true;
        } else {
          active[i].team_id = ti; active[j].team_id = tj;
        }
      }
    }
    if (!improved) break;
  }

  const afterSum = computeTeamSummariesLocal(sim);
  const afterAvg = afterSum.length ? afterSum.reduce((a, t) => a + t.overall_balance_score, 0) / afterSum.length : 0;
  const proposed: Record<string, string> = {};
  for (const emp of active) proposed[emp.id] = emp.team_id ?? sim.teams[0].id;

  return {
    solver_status: 'optimal (portable)',
    before_avg_balance_score: round(beforeAvg, 1),
    after_avg_balance_score: round(afterAvg, 1),
    proposed_member_teams: proposed,
    team_summaries: afterSum,
  };
}

// ---------------------------------------------------------------------------
// What-If & Onboarding Headroom
// ---------------------------------------------------------------------------
const TIER_LABELS: Record<number, string> = {
  1: 'Tier 1 (Low / routine)',
  2: 'Tier 2 (Standard)',
  3: 'Tier 3 (Moderate complex)',
  4: 'Tier 4 (High complex)',
  5: 'Tier 5 (Mission critical)',
};

export function runWhatIfLocal(req: WhatIfRequest): WhatIfResponse {
  const baseDet = runDeterministic(req.scenario);
  const sim: ScenarioConfig = structuredClone(req.scenario);
  sim.workforce.senior.fte_count = Math.max(0.5, sim.workforce.senior.fte_count + req.senior_fte_delta);
  sim.workforce.regular.fte_count = Math.max(0.5, sim.workforce.regular.fte_count + req.regular_fte_delta);
  sim.workforce.senior.target_utilization = req.target_net_utilization;
  sim.workforce.regular.target_utilization = req.target_net_utilization;
  sim.workforce.senior.max_utilization = req.max_effective_utilization;
  sim.workforce.regular.max_utilization = req.max_effective_utilization;

  const bMult = 1 + req.budget_scale_pct / 100;
  for (const c of sim.customerships) {
    c.monthly_budget = Math.max(10, c.monthly_budget * bMult);
    if (req.complexity_shift !== 0) {
      const clamp = (v: number) => Math.max(1, Math.min(5, v + req.complexity_shift));
      c.complexity_factors = {
        technical_difficulty: clamp(c.complexity_factors.technical_difficulty),
        scope_uncertainty: clamp(c.complexity_factors.scope_uncertainty),
        stakeholder_overhead: clamp(c.complexity_factors.stakeholder_overhead),
        sla_criticality: clamp(c.complexity_factors.sla_criticality),
      };
      c.complexity_tier = Math.max(1, Math.min(5, Math.round(compositeComplexity(c))));
    }
  }
  for (let i = 0; i < req.hypothetical_count; i++) {
    const t = req.hypothetical_complexity_tier;
    sim.customerships.push({
      id: `hyp-${i + 1}`,
      name: `New Cloud Account #${i + 1}`,
      segment: 'Pipeline',
      budget_type: 'monetary',
      contract_type: 'retainer',
      monthly_budget: req.hypothetical_budget,
      complexity_tier: t,
      complexity_factors: { technical_difficulty: t, scope_uncertainty: t, stakeholder_overhead: t, sla_criticality: t },
      is_ongoing: true,
      start_month: 1,
      end_month: sim.horizon_months,
      ramp_months: 0,
      priority: 2.5,
      required_skills: [],
      required_skill_weights: {},
      mandatory_member_ids: [],
      active: true,
    });
  }

  const simDet = runDeterministic(sim);
  const simQ = runQueueing(sim);
  const peakSEff = Math.max(0, ...simQ.monthly_series.map((p) => p.senior_demand_hours + p.senior_mentoring_hours + p.senior_context_hours));
  const peakREff = Math.max(0, ...simQ.monthly_series.map((p) => p.regular_demand_hours + p.regular_context_hours));
  const peakSBill = Math.max(0, ...simDet.monthly_series.map((p) => p.senior_demand_hours));
  const peakRBill = Math.max(0, ...simDet.monthly_series.map((p) => p.regular_demand_hours));

  const sReq = Math.max(fteNeeded(peakSBill, sim.workforce.senior, req.target_net_utilization), fteNeeded(peakSEff, sim.workforce.senior, req.max_effective_utilization));
  const rReq = Math.max(fteNeeded(peakRBill, sim.workforce.regular, req.target_net_utilization), fteNeeded(peakREff, sim.workforce.regular, req.max_effective_utilization));

  const peakMo = simDet.monthly_series.reduce((best, p) =>
    Math.max(p.senior_util.effective_cognitive, p.regular_util.effective_cognitive) >
    Math.max(best.senior_util.effective_cognitive, best.regular_util.effective_cognitive)
      ? p
      : best,
  );
  const spareS = Math.max(0, peakMo.senior_available_hours * req.max_effective_utilization - (peakMo.senior_demand_hours + peakMo.senior_mentoring_hours + peakMo.senior_context_hours));
  const spareR = Math.max(0, peakMo.regular_available_hours * req.max_effective_utilization - (peakMo.regular_demand_hours + peakMo.regular_context_hours));

  const headroom: HeadroomByTier[] = [1, 2, 3, 4, 5].map((tier) => {
    const probe: Customership = {
      id: `p-${tier}`, name: `Probe T${tier}`, segment: 'Cloud', budget_type: 'monetary', contract_type: 'retainer',
      monthly_budget: req.hypothetical_budget, complexity_tier: tier,
      complexity_factors: { technical_difficulty: tier, scope_uncertainty: tier, stakeholder_overhead: tier, sla_criticality: tier },
      is_ongoing: true, start_month: 1, end_month: 1, ramp_months: 0, priority: 1, required_skills: [], required_skill_weights: {}, mandatory_member_ids: [], active: true,
    };
    const sh = computeSeniorShare(probe, sim.parameters);
    const [, sH, rH] = monthlyBillableHours(probe, sim, sh, 1);
    const mH = mentoringHours(probe, rH, sim.parameters);
    const dH = regularDragHours(probe, rH, sim.parameters);
    const capS = Math.floor(spareS / Math.max(1, (sH + mH) * 1.06));
    const capR = Math.floor(spareR / Math.max(1, (rH + dH) * 1.04));
    return {
      complexity_tier: tier,
      label: TIER_LABELS[tier],
      sample_monthly_budget: req.hypothetical_budget,
      max_additional_accounts: Math.min(capS, capR),
      limiting_role: capS <= capR ? 'Senior' : 'Regular',
      senior_hours_per_account: round(sH + mH, 1),
      regular_hours_per_account: round(rH + dH, 1),
    };
  });

  return {
    baseline_senior_util: baseDet.senior_util,
    baseline_regular_util: baseDet.regular_util,
    simulated_senior_util: simQ.senior_util,
    simulated_regular_util: simQ.regular_util,
    recommended_senior_hires: round(sReq - sim.workforce.senior.fte_count, 2),
    recommended_regular_hires: round(rReq - sim.workforce.regular.fte_count, 2),
    optimal_senior_share: simDet.recommended_senior_share,
    simulated_margin_pct: simQ.margin_pct,
    simulated_sla_risk: simQ.sla_breach_risk,
    queue_wait_multiplier: Number(simQ.diagnostics.avg_senior_wait_multiplier ?? 0),
    headroom_by_tier: headroom,
    monthly_series: simQ.monthly_series,
  };
}
