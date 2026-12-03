"""Named-Roster & Balanced-Team MILP Optimizers (SciPy HiGHS).

Supports:
1. Teams (delivery squads) with target seniority ratio & weighted skill profiles.
2. Continuous person skill weighting (0.0 - 1.0 proficiency) for balanced teams
   and weighted customership skill coverage.
3. Hard MILP mandatory-person constraints (`customership.mandatory_member_ids`)
   ensuring selected people are always assigned to required customerships.
4. Exact MILP Team Rebalancer (`optimize_balanced_teams`) optimizing person-to-team
   membership for balanced weighted skills and Senior/Regular mix.
"""

from __future__ import annotations

import copy
import numpy as np
from scipy.optimize import Bounds, LinearConstraint, milp

from app.engines.base import (
    compute_utilization_triple,
    context_switch_rate,
    evaluate_month_baseline,
    norm_factor,
)
from app.models.domain import (
    Customership,
    RoleTier,
    RosterAssignmentResponse,
    RosterMember,
    RosterPersonLoad,
    ScenarioConfig,
    TeamBalanceResponse,
    TeamConfig,
    TeamSummaryMetrics,
)


def _norm_skill(val: float) -> float:
    """Normalize a 1..5 skill proficiency or importance weight into [0, 1]."""
    v = float(val)
    if v <= 0.0:
        return 0.0
    if v <= 1.0:
        # Backward compatibility for legacy 0..1 scores; exact 1.0 in 1..5 = 0.2
        return max(0.0, min(1.0, v / 5.0 if v == 1.0 else v))
    return max(0.0, min(1.0, v / 5.0))


def _weighted_skill_affinity(emp: RosterMember, cust: Customership) -> float:
    """Compute weighted skill match in [0, 1] between a person and a customership (1-5 scale)."""
    req_w = cust.required_skill_weights or {s: 4.0 for s in cust.required_skills}
    if not req_w:
        return 1.0
    emp_w = {k.lower(): _norm_skill(v) for k, v in (emp.skill_weights or {s: 4.0 for s in emp.skills}).items()}
    total_req = sum(max(0.0, _norm_skill(w)) for w in req_w.values())
    if total_req <= 1e-6:
        return 1.0
    matched = sum(max(0.0, _norm_skill(w)) * emp_w.get(skill.lower(), 0.0) for skill, w in req_w.items())
    return max(0.0, min(1.0, matched / total_req))


def compute_team_summaries(
    scenario: ScenarioConfig,
    member_loads: list[RosterPersonLoad] | None = None,
) -> list[TeamSummaryMetrics]:
    """Compute per-team seniority balance, weighted skill profile, gaps, and utilization."""
    teams = scenario.teams
    if not teams:
        return []

    w_s = scenario.workforce.senior
    w_r = scenario.workforce.regular
    load_by_id = {m.member_id: m for m in (member_loads or [])}

    # Collect global skill universe for consistent balance evaluation
    all_skills: set[str] = set()
    for t in teams:
        all_skills.update(t.target_skill_weights.keys())
    for emp in scenario.roster:
        if emp.active:
            all_skills.update(emp.skill_weights.keys())

    # Compute org-wide average normalized weighted skill per FTE as fallback target
    active_members = [m for m in scenario.roster if m.active]
    total_org_fte = max(0.1, sum(m.fte for m in active_members))
    org_skill_avg: dict[str, float] = {}
    for sk in sorted(all_skills):
        org_skill_avg[sk] = (
            sum(m.fte * _norm_skill(m.skill_weights.get(sk, 0.0)) for m in active_members) / total_org_fte
        )

    summaries: list[TeamSummaryMetrics] = []
    for team in teams:
        t_members = [m for m in active_members if m.team_id == team.id]
        s_fte = sum(m.fte for m in t_members if m.role == RoleTier.SENIOR)
        r_fte = sum(m.fte for m in t_members if m.role == RoleTier.REGULAR)
        tot_fte = s_fte + r_fte
        actual_s_ratio = (s_fte / tot_fte) if tot_fte > 0 else 0.0

        # Seniority balance score: 100 when exact match, decays smoothly with deviation
        ratio_err = abs(actual_s_ratio - team.target_senior_ratio)
        seniority_score = max(0.0, 100.0 * (1.0 - ratio_err / 0.45)) if tot_fte > 0 else 0.0

        # Team weighted skill profile (FTE-weighted normalized proficiency in [0..1])
        target_weights = (
            {sk: _norm_skill(w) for sk, w in team.target_skill_weights.items()}
            if team.target_skill_weights
            else {sk: max(0.25, org_skill_avg.get(sk, 0.4)) for sk in sorted(all_skills)}
        )
        profile: dict[str, float] = {}
        gaps: dict[str, float] = {}
        weighted_cov_num = 0.0
        weighted_cov_den = 0.0

        for sk, target_w in target_weights.items():
            # Team effective strength on skill: combines peak specialist + team breadth
            if tot_fte > 0:
                profs = [_norm_skill(m.skill_weights.get(sk, 0.0)) for m in t_members]
                avg_prof = sum(m.fte * _norm_skill(m.skill_weights.get(sk, 0.0)) for m in t_members) / tot_fte
                peak_prof = max(profs, default=0.0)
                eff_strength = min(1.0, 0.55 * avg_prof + 0.45 * peak_prof)
            else:
                eff_strength = 0.0

            profile[sk] = round(eff_strength, 3)
            desired = min(0.95, 0.78 * float(target_w))
            gap = max(0.0, desired - eff_strength)
            gaps[sk] = round(gap, 3)

            cov = min(1.0, eff_strength / max(0.05, desired))
            weighted_cov_num += float(target_w) * cov
            weighted_cov_den += float(target_w)

        skill_score = (weighted_cov_num / weighted_cov_den * 100.0) if weighted_cov_den > 0 else 100.0
        overall_score = 0.40 * seniority_score + 0.60 * skill_score

        # Aggregate team utilization from member_loads if available
        bill_h = 0.0
        mentor_h = 0.0
        cs_h = 0.0
        avail_h = 0.0
        nom_h = 0.0
        assigned_custs: set[str] = set()

        for m in t_members:
            pool = w_s if m.role == RoleTier.SENIOR else w_r
            pto = m.pto_pct_override if m.pto_pct_override is not None else pool.pto_holiday_pct
            net_r = max(0.3, 1.0 - pto - pool.internal_admin_pct)
            nom_h += m.fte * pool.nominal_hours_per_month
            avail_h += m.fte * pool.nominal_hours_per_month * net_r
            if m.id in load_by_id:
                ld = load_by_id[m.id]
                bill_h += ld.billable_hours
                mentor_h += ld.mentoring_hours
                cs_h += ld.context_switch_hours
                for a in ld.assignments:
                    assigned_custs.add(a["customership_name"])

        util = compute_utilization_triple(bill_h, mentor_h, cs_h, max(1.0, nom_h), max(1.0, avail_h))

        summaries.append(
            TeamSummaryMetrics(
                team_id=team.id,
                name=team.name,
                color=team.color,
                senior_fte=round(s_fte, 2),
                regular_fte=round(r_fte, 2),
                total_fte=round(tot_fte, 2),
                actual_senior_ratio=round(actual_s_ratio, 3),
                target_senior_ratio=round(team.target_senior_ratio, 3),
                seniority_balance_score=round(seniority_score, 1),
                skill_balance_score=round(skill_score, 1),
                overall_balance_score=round(overall_score, 1),
                weighted_skill_profile=profile,
                skill_gaps=gaps,
                utilization=util,
                assigned_customerships=sorted(assigned_custs),
                member_names=[m.name for m in t_members],
            )
        )

    return summaries


def solve_roster_assignment(scenario: ScenarioConfig, month: int = 1) -> RosterAssignmentResponse:
    """Assign active customership Senior & Regular hours to named roster members via MILP.

    Enforces:
      - Hard mandatory member assignments (`customership.mandatory_member_ids`)
      - Continuous person skill weighting affinity (`skill_weights` vs `required_skill_weights`)
      - Team cohesion (`customership.preferred_team_id` vs `member.team_id`)
      - Per-person available hours, mentoring load, and max concurrent account limits
    """
    m = max(1, min(scenario.horizon_months, month))
    snap = evaluate_month_baseline(scenario, m)
    active_custs = snap.active_customerships
    members = [r for r in scenario.roster if r.active]
    team_name_by_id = {t.id: t.name for t in scenario.teams}

    if not active_custs or not members:
        return RosterAssignmentResponse(
            month=m,
            solver_status="empty_input",
            objective_value=0.0,
            total_context_switch_hours=0.0,
            unassigned_hours=0.0,
            team_summaries=compute_team_summaries(scenario, []),
            members=[],
            customership_coverage=[],
        )

    w_s = scenario.workforce.senior
    w_r = scenario.workforce.regular
    params = scenario.parameters

    member_loads: list[RosterPersonLoad] = []
    cust_assigned: dict[str, dict] = {}
    for c in active_custs:
        resp_ids = c.effective_team_ids()
        resp_names = [team_name_by_id[tid] for tid in resp_ids if tid in team_name_by_id]
        cust_assigned[c.id] = {
            "customership_id": c.id,
            "name": c.name,
            "complexity_tier": c.complexity_tier,
            "preferred_team_id": resp_ids[0] if resp_ids else None,
            "preferred_team_name": ", ".join(resp_names) if resp_names else "Any team",
            "responsible_team_ids": resp_ids,
            "responsible_team_names": resp_names,
            "senior_required": round(snap.per_account[c.id]["senior_hours"], 1),
            "senior_assigned": 0.0,
            "regular_required": round(snap.per_account[c.id]["regular_hours"], 1),
            "regular_assigned": 0.0,
            "mandatory_member_ids": list(c.mandatory_member_ids),
            "mandatory_met": 0,
            "mandatory_total": 0,
            "weighted_skill_coverage": 0.0,
            "assigned_staff": [],
        }

    total_obj = 0.0
    total_cs = 0.0
    total_unassigned = 0.0
    total_mandatory_req = 0
    total_mandatory_met = 0
    cross_team_count = 0
    statuses: list[str] = []

    active_member_ids = {emp.id for emp in members}
    for c in active_custs:
        valid_mand = [mid for mid in c.mandatory_member_ids if mid in active_member_ids]
        cust_assigned[c.id]["mandatory_total"] = len(valid_mand)
        total_mandatory_req += len(valid_mand)

    for role in (RoleTier.SENIOR, RoleTier.REGULAR):
        role_members = [emp for emp in members if emp.role == role]
        pool = w_s if role == RoleTier.SENIOR else w_r
        demands = [
            snap.per_account[c.id]["senior_hours"]
            if role == RoleTier.SENIOR
            else snap.per_account[c.id]["regular_hours"]
            for c in active_custs
        ]
        mentoring_demands = [
            snap.per_account[c.id]["mentoring_hours"] if role == RoleTier.SENIOR else 0.0
            for c in active_custs
        ]

        if not role_members:
            total_unassigned += sum(demands)
            continue

        P = len(role_members)
        C = len(active_custs)

        # Variables:
        # x_{p,c} (P*C continuous): billable hours
        # y_{p,c} (P*C binary):     1 if person p assigned to customership c
        # u_c     (C continuous):   unassigned shortfall hours
        # o_p     (P continuous):   overtime hours above max_utilization
        n_x = P * C
        n_y = P * C
        n_u = C
        n_o = P
        num_vars = n_x + n_y + n_u + n_o

        def idx_x(p: int, c: int) -> int:
            return p * C + c

        def idx_y(p: int, c: int) -> int:
            return n_x + p * C + c

        def idx_u(c: int) -> int:
            return n_x + n_y + c

        def idx_o(p: int) -> int:
            return n_x + n_y + n_u + p

        integrality = np.zeros(num_vars, dtype=int)
        integrality[n_x : n_x + n_y] = 1

        lb = np.zeros(num_vars)
        ub = np.full(num_vars, np.inf)
        ub[n_x : n_x + n_y] = 1.0

        # Precompute employee available hours
        emp_avail = []
        emp_nom = []
        for emp in role_members:
            pto = emp.pto_pct_override if emp.pto_pct_override is not None else pool.pto_holiday_pct
            net_ratio = max(0.3, 1.0 - pto - pool.internal_admin_pct)
            nom_h = emp.fte * pool.nominal_hours_per_month
            emp_nom.append(nom_h)
            emp_avail.append(nom_h * net_ratio)

        # Track mandatory pins for this role: (p_i, c_i) -> min_hours
        mandatory_pairs: dict[tuple[int, int], float] = {}
        mandatory_count_per_person = [0] * P
        for c_i, cust in enumerate(active_custs):
            mand_ps = [p_i for p_i, emp in enumerate(role_members) if emp.id in cust.mandatory_member_ids]
            if not mand_ps or demands[c_i] <= 0.1:
                continue
            # Ensure sum of mandatory minimums <= 0.90 * demands[c_i] for guaranteed feasibility
            max_share_each = (0.90 * demands[c_i]) / len(mand_ps)
            for p_i in mand_ps:
                min_h = min(max_share_each, max(6.0, 0.20 * demands[c_i]), 0.45 * emp_avail[p_i])
                mandatory_pairs[(p_i, c_i)] = min_h
                mandatory_count_per_person[p_i] += 1
                # Hard pin y_{p,c} = 1 and x_{p,c} >= min_h
                lb[idx_y(p_i, c_i)] = 1.0
                lb[idx_x(p_i, c_i)] = min_h

        c_obj = np.zeros(num_vars)
        affinity_matrix = np.ones((P, C), dtype=np.float64)

        for c_i, cust in enumerate(active_custs):
            c_obj[idx_u(c_i)] = 1200.0 * cust.priority
            resp_teams = set(cust.effective_team_ids())
            for p_i, emp in enumerate(role_members):
                aff = _weighted_skill_affinity(emp, cust)
                affinity_matrix[p_i, c_i] = aff
                # Team cohesion penalty if customer has responsible team(s) and member is outside all of them
                cross_team_pen = (
                    16.0
                    if (resp_teams and emp.team_id and emp.team_id not in resp_teams)
                    else 0.0
                )
                # Reward weighted skill proficiency strongly on hourly allocation and activation
                c_obj[idx_x(p_i, c_i)] = 4.5 * (1.0 - aff) + (0.35 if cross_team_pen > 0 else 0.0) + 0.03 * p_i
                c_obj[idx_y(p_i, c_i)] = 24.0 + 18.0 * (1.0 - aff) + cross_team_pen

        for p_i in range(P):
            c_obj[idx_o(p_i)] = 280.0

        rows: list[np.ndarray] = []
        lbs: list[float] = []
        ubs: list[float] = []

        # 1. Demand fulfillment: sum_p x_{p,c} + u_c == demands[c]
        for c_i in range(C):
            row = np.zeros(num_vars)
            for p_i in range(P):
                row[idx_x(p_i, c_i)] = 1.0
            row[idx_u(c_i)] = 1.0
            rows.append(row)
            lbs.append(demands[c_i])
            ubs.append(demands[c_i])

        # 2. Employee capacity, max concurrent accounts, and x-y linking
        for p_i, emp in enumerate(role_members):
            row_cap = np.zeros(num_vars)
            for c_i in range(C):
                m_ratio = mentoring_demands[c_i] / demands[c_i] if demands[c_i] > 1e-6 else 0.0
                row_cap[idx_x(p_i, c_i)] = 1.0 + m_ratio
            row_cap[idx_o(p_i)] = -1.0
            rows.append(row_cap)
            lbs.append(-np.inf)
            ubs.append(emp_avail[p_i] * pool.max_utilization)

            # Allow extra slot if user explicitly pinned more mandatory accounts than max_concurrent_accounts
            eff_max_accts = max(emp.max_concurrent_accounts, mandatory_count_per_person[p_i])
            row_cnt = np.zeros(num_vars)
            for c_i in range(C):
                row_cnt[idx_y(p_i, c_i)] = 1.0
            rows.append(row_cnt)
            lbs.append(0.0)
            ubs.append(float(eff_max_accts))

            for c_i in range(C):
                big_m = max(mandatory_pairs.get((p_i, c_i), 0.0), min(demands[c_i], emp_avail[p_i] * 1.35))
                row_link = np.zeros(num_vars)
                row_link[idx_x(p_i, c_i)] = 1.0
                row_link[idx_y(p_i, c_i)] = -big_m
                rows.append(row_link)
                lbs.append(-np.inf)
                ubs.append(0.0)

        constraints = LinearConstraint(np.vstack(rows), lbs, ubs)
        res = milp(
            c=c_obj,
            integrality=integrality,
            bounds=Bounds(lb, ub),
            constraints=constraints,
            options={"time_limit": 6.0},
        )
        statuses.append("optimal" if res.success else (f"feasible:{res.status}" if res.x is not None else f"status:{res.status}"))

        if res.x is not None:
            sol = np.maximum(0.0, res.x)
            total_obj += float(res.fun) if res.fun is not None else 0.0
        else:
            sol = np.zeros(num_vars)
            for c_i in range(C):
                sol[idx_u(c_i)] = demands[c_i]

        for c_i in range(C):
            total_unassigned += float(sol[idx_u(c_i)])

        for p_i, emp in enumerate(role_members):
            bill_h = 0.0
            mentor_h = 0.0
            acct_list = []
            stake_vals = []
            for c_i, cust in enumerate(active_custs):
                xh = float(sol[idx_x(p_i, c_i)])
                if xh > 0.5:
                    bill_h += xh
                    m_ratio = mentoring_demands[c_i] / demands[c_i] if demands[c_i] > 1e-6 else 0.0
                    mh = xh * m_ratio
                    mentor_h += mh
                    is_mand = emp.id in cust.mandatory_member_ids
                    aff = float(affinity_matrix[p_i, c_i])
                    resp_teams = set(cust.effective_team_ids())
                    is_cross_team = bool(
                        resp_teams and emp.team_id and emp.team_id not in resp_teams
                    )
                    if is_cross_team:
                        cross_team_count += 1
                    if is_mand:
                        total_mandatory_met += 1
                        cust_assigned[cust.id]["mandatory_met"] += 1

                    stake_vals.append(norm_factor(cust.effective_factors().stakeholder_overhead))
                    acct_list.append(
                        {
                            "customership_id": cust.id,
                            "customership_name": cust.name,
                            "complexity_tier": cust.complexity_tier,
                            "hours": round(xh, 1),
                            "mentoring_hours": round(mh, 1),
                            "skill_affinity": round(aff, 3),
                            "is_mandatory": is_mand,
                            "is_cross_team": is_cross_team,
                        }
                    )
                    if role == RoleTier.SENIOR:
                        cust_assigned[cust.id]["senior_assigned"] = round(
                            cust_assigned[cust.id]["senior_assigned"] + xh, 1
                        )
                    else:
                        cust_assigned[cust.id]["regular_assigned"] = round(
                            cust_assigned[cust.id]["regular_assigned"] + xh, 1
                        )
                    cust_assigned[cust.id]["assigned_staff"].append(
                        {
                            "member_id": emp.id,
                            "name": emp.name,
                            "role": role.value,
                            "team_name": team_name_by_id.get(emp.team_id or "", "Unassigned"),
                            "hours": round(xh, 1),
                            "skill_affinity": round(aff, 3),
                            "is_mandatory": is_mand,
                        }
                    )

            n_accts = len(acct_list)
            avg_st = sum(stake_vals) / n_accts if n_accts > 0 else 0.3
            cs_r = context_switch_rate(float(n_accts), avg_st, params)
            cs_h = bill_h * cs_r
            total_cs += cs_h

            util = compute_utilization_triple(bill_h, mentor_h, cs_h, emp_nom[p_i], emp_avail[p_i])
            member_loads.append(
                RosterPersonLoad(
                    member_id=emp.id,
                    name=emp.name,
                    role=role,
                    team_id=emp.team_id,
                    team_name=team_name_by_id.get(emp.team_id or "", "Unassigned"),
                    fte=emp.fte,
                    available_hours=round(emp_avail[p_i], 1),
                    billable_hours=round(bill_h, 1),
                    mentoring_hours=round(mentor_h, 1),
                    context_switch_hours=round(cs_h, 1),
                    assigned_accounts=n_accts,
                    max_concurrent_accounts=emp.max_concurrent_accounts,
                    skill_weights=emp.skill_weights,
                    utilization=util,
                    assignments=acct_list,
                )
            )

    # Compute hour-weighted skill coverage per customership
    skill_covs: list[float] = []
    for cid, cinfo in cust_assigned.items():
        staff = cinfo["assigned_staff"]
        tot_h = sum(s["hours"] for s in staff)
        if tot_h > 0:
            w_cov = sum(s["hours"] * s["skill_affinity"] for s in staff) / tot_h
        else:
            w_cov = 0.0
        cinfo["weighted_skill_coverage"] = round(w_cov, 3)
        skill_covs.append(w_cov)

    team_summaries = compute_team_summaries(scenario, member_loads)
    avg_cov = sum(skill_covs) / len(skill_covs) if skill_covs else 1.0

    return RosterAssignmentResponse(
        month=m,
        solver_status=", ".join(statuses) if statuses else "optimal",
        objective_value=round(total_obj, 2),
        total_context_switch_hours=round(total_cs, 1),
        unassigned_hours=round(total_unassigned, 1),
        mandatory_constraints_met=total_mandatory_met,
        mandatory_constraints_total=total_mandatory_req,
        avg_skill_coverage=round(avg_cov, 3),
        cross_team_assignments=cross_team_count,
        team_summaries=team_summaries,
        members=member_loads,
        customership_coverage=list(cust_assigned.values()),
    )


def optimize_balanced_teams(scenario: ScenarioConfig) -> TeamBalanceResponse:
    """MILP optimizer assigning active roster members into balanced teams by weighted skills & seniority."""
    teams = scenario.teams
    members = [m for m in scenario.roster if m.active]
    before_summaries = compute_team_summaries(scenario)
    before_avg = (
        sum(t.overall_balance_score for t in before_summaries) / len(before_summaries)
        if before_summaries
        else 0.0
    )

    if not teams or not members:
        return TeamBalanceResponse(
            solver_status="empty_input",
            before_avg_balance_score=round(before_avg, 1),
            after_avg_balance_score=round(before_avg, 1),
            proposed_member_teams={m.id: m.team_id or "" for m in members},
            team_summaries=before_summaries,
        )

    P = len(members)
    T = len(teams)

    # Collect target skills across all teams
    skill_list = sorted(
        {sk for t in teams for sk in t.target_skill_weights}
        | {sk for m in members for sk in m.skill_weights}
    )
    S = len(skill_list)

    # Variables:
    # z_{p,t} (P*T binary): 1 if member p assigned to team t
    # d_s_pos_t, d_s_neg_t (2*T continuous): L1 deviation of team Senior FTE from target share
    # d_sk_neg_{t,s} (T*S continuous): shortfall of team t on skill s relative to target
    # d_sz_pos_t, d_sz_neg_t (2*T continuous): L1 deviation of team total FTE from fair share
    n_z = P * T
    n_ds = 2 * T
    n_sk = T * S
    n_sz = 2 * T
    num_vars = n_z + n_ds + n_sk + n_sz

    def idx_z(p: int, t: int) -> int:
        return p * T + t

    def idx_ds_pos(t: int) -> int:
        return n_z + t

    def idx_ds_neg(t: int) -> int:
        return n_z + T + t

    def idx_sk_neg(t: int, s: int) -> int:
        return n_z + n_ds + t * S + s

    def idx_sz_pos(t: int) -> int:
        return n_z + n_ds + n_sk + t

    def idx_sz_neg(t: int) -> int:
        return n_z + n_ds + n_sk + T + t

    integrality = np.zeros(num_vars, dtype=int)
    integrality[:n_z] = 1
    lb = np.zeros(num_vars)
    ub = np.full(num_vars, np.inf)
    ub[:n_z] = 1.0

    # Preferred team affinity for members who are mandatory on customerships owned by 1+ teams
    member_preferred_teams: dict[str, set[str]] = {}
    for c in scenario.customerships:
        resp_ids = c.effective_team_ids()
        if c.active and resp_ids:
            for mid in c.mandatory_member_ids:
                member_preferred_teams.setdefault(mid, set()).update(resp_ids)

    c_obj = np.zeros(num_vars)
    # Small preference for keeping mandatory-pinned people in their customership's team & minimizing churn
    for p_i, emp in enumerate(members):
        pref_ts = member_preferred_teams.get(emp.id, set())
        for t_i, team in enumerate(teams):
            if pref_ts and team.id not in pref_ts:
                c_obj[idx_z(p_i, t_i)] += 3.5
            if emp.team_id and emp.team_id != team.id:
                c_obj[idx_z(p_i, t_i)] += 0.15  # tie-break minimal disruption

    for t_i, team in enumerate(teams):
        c_obj[idx_ds_pos(t_i)] = 14.0
        c_obj[idx_ds_neg(t_i)] = 14.0
        c_obj[idx_sz_pos(t_i)] = 6.0
        c_obj[idx_sz_neg(t_i)] = 6.0
        for s_i, sk in enumerate(skill_list):
            w = _norm_skill(team.target_skill_weights.get(sk, 2.0))
            c_obj[idx_sk_neg(t_i, s_i)] = 18.0 * w

    rows: list[np.ndarray] = []
    lbs: list[float] = []
    ubs: list[float] = []

    # 1. Each member belongs to exactly one team
    for p_i in range(P):
        row = np.zeros(num_vars)
        for t_i in range(T):
            row[idx_z(p_i, t_i)] = 1.0
        rows.append(row)
        lbs.append(1.0)
        ubs.append(1.0)

    total_fte = sum(m.fte for m in members)
    fair_fte_per_team = total_fte / max(1, T)

    for t_i, team in enumerate(teams):
        # 2. Team size balance around fair_fte_per_team
        row_sz = np.zeros(num_vars)
        for p_i, emp in enumerate(members):
            row_sz[idx_z(p_i, t_i)] = emp.fte
        row_sz[idx_sz_pos(t_i)] = -1.0
        row_sz[idx_sz_neg(t_i)] = 1.0
        rows.append(row_sz)
        lbs.append(fair_fte_per_team)
        ubs.append(fair_fte_per_team)

        # Require at least 1 member per team if P >= T
        if P >= T:
            row_min = np.zeros(num_vars)
            for p_i in range(P):
                row_min[idx_z(p_i, t_i)] = 1.0
            rows.append(row_min)
            lbs.append(1.0)
            ubs.append(np.inf)

        # 3. Team Seniority ratio target: sum_{senior} fte*z - target * sum_{all} fte*z = ds_pos - ds_neg
        row_sr = np.zeros(num_vars)
        for p_i, emp in enumerate(members):
            is_sen = 1.0 if emp.role == RoleTier.SENIOR else 0.0
            row_sr[idx_z(p_i, t_i)] = emp.fte * (is_sen - team.target_senior_ratio)
        row_sr[idx_ds_pos(t_i)] = -1.0
        row_sr[idx_ds_neg(t_i)] = 1.0
        rows.append(row_sr)
        lbs.append(0.0)
        ubs.append(0.0)

        # 4. Weighted skill coverage target per team: sum_p fte * prof(p,s) * z_{p,t} + d_sk_neg >= desired_sum
        for s_i, sk in enumerate(skill_list):
            target_w = _norm_skill(team.target_skill_weights.get(sk, 2.0))
            desired_avg = min(0.85, 0.72 * target_w)
            desired_sum = desired_avg * fair_fte_per_team
            row_sk = np.zeros(num_vars)
            for p_i, emp in enumerate(members):
                row_sk[idx_z(p_i, t_i)] = emp.fte * _norm_skill(emp.skill_weights.get(sk, 0.0))
            row_sk[idx_sk_neg(t_i, s_i)] = 1.0
            rows.append(row_sk)
            lbs.append(desired_sum)
            ubs.append(np.inf)

    res = milp(
        c=c_obj,
        integrality=integrality,
        bounds=Bounds(lb, ub),
        constraints=LinearConstraint(np.vstack(rows), lbs, ubs),
        options={"time_limit": 3.5},
    )

    proposed: dict[str, str] = {}
    if res.success and res.x is not None:
        sol = res.x
        for p_i, emp in enumerate(members):
            t_best = int(np.argmax([sol[idx_z(p_i, t_i)] for t_i in range(T)]))
            proposed[emp.id] = teams[t_best].id
    else:
        for emp in members:
            proposed[emp.id] = emp.team_id or teams[0].id

    # Re-evaluate team summaries with proposed assignments
    sim = copy.deepcopy(scenario)
    for emp in sim.roster:
        if emp.id in proposed:
            emp.team_id = proposed[emp.id]
    after_summaries = compute_team_summaries(sim)
    after_avg = (
        sum(t.overall_balance_score for t in after_summaries) / len(after_summaries)
        if after_summaries
        else 0.0
    )

    return TeamBalanceResponse(
        solver_status="optimal" if res.success else f"status:{res.status}",
        before_avg_balance_score=round(before_avg, 1),
        after_avg_balance_score=round(after_avg, 1),
        proposed_member_teams=proposed,
        team_summaries=after_summaries,
    )
