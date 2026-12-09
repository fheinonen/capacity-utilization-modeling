"""End-to-end FastAPI integration tests for scenarios, modeling, roster/teams, and CSV/JSON I/O."""

from __future__ import annotations

import os
import tempfile

# Point SQLite to an isolated temp file before importing app
_tmp_db = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
_tmp_db.close()
os.environ["CAPMODEL_DB_PATH"] = _tmp_db.name

from fastapi.testclient import TestClient

from app.main import app


def test_full_api_lifecycle():
    with TestClient(app) as client:
        # 1. Health check
        h = client.get("/api/health")
        assert h.status_code == 200
        assert h.json()["python"] == "3.14"

        # 2. Seeded scenarios exist
        r_list = client.get("/api/scenarios")
        assert r_list.status_code == 200
        scenarios = r_list.json()
        assert len(scenarios) >= 3
        first_id = scenarios[0]["id"]

        # 3. Get full scenario with teams & roster
        r_get = client.get(f"/api/scenarios/{first_id}")
        assert r_get.status_code == 200
        scen = r_get.json()
        assert len(scen["teams"]) >= 2
        assert len(scen["roster"]) >= 6

        # 4. Run 6-model comparison
        r_comp = client.post("/api/modeling/compare", json=scen)
        assert r_comp.status_code == 200
        comp = r_comp.json()
        assert len(comp["models"]) == 6
        assert len(comp["executive_insights"]) >= 3

        # 5. Run Roster MILP assignment (with teams, skill weights & mandatory people)
        r_rost = client.post("/api/modeling/roster-assign?month=3", json=scen)
        assert r_rost.status_code == 200
        rost = r_rost.json()
        assert rost["mandatory_constraints_met"] == rost["mandatory_constraints_total"]
        assert len(rost["team_summaries"]) == len(scen["teams"])

        # 6. Run Balanced-Team MILP optimizer
        r_bal = client.post("/api/modeling/teams/balance", json=scen)
        assert r_bal.status_code == 200
        bal = r_bal.json()
        assert bal["solver_status"] == "optimal"

        # 7. Clone scenario, export CSV, re-import CSV, delete clone
        r_clone = client.post(f"/api/scenarios/{first_id}/clone")
        assert r_clone.status_code == 201
        clone_id = r_clone.json()["id"]

        r_csv = client.get(f"/api/scenarios/{clone_id}/export/csv")
        assert r_csv.status_code == 200
        assert "mandatory_member_ids" in r_csv.text

        r_imp = client.post(
            f"/api/scenarios/{clone_id}/import/csv?replace=true",
            files={"file": ("portfolio.csv", r_csv.text.encode("utf-8"), "text/csv")},
        )
        assert r_imp.status_code == 200
        assert len(r_imp.json()["customerships"]) == len(scen["customerships"])

        # 7b. Export & Import People (Roster) CSV (including European ';' delimiter & pool FTE sync)
        r_rcsv = client.get(f"/api/scenarios/{clone_id}/export/roster-csv")
        assert r_rcsv.status_code == 200
        assert "skill_weights" in r_rcsv.text

        euro_people_csv = (
            "name;role;team;fte;max_concurrent_accounts;AWS;Cloud Security;Terraform / IaC\n"
            "Matti Meikäläinen;senior;New Sovereign Cloud Squad;1,0;3;5;4,5;4\n"
            "Liisa Virtanen;regular;New Sovereign Cloud Squad;0,8;2;4;;4,5\n"
        )
        r_rimp = client.post(
            f"/api/scenarios/{clone_id}/import/roster-csv?replace=true&sync_pools=true",
            files={"file": ("people.csv", euro_people_csv.encode("utf-8"), "text/csv")},
        )
        assert r_rimp.status_code == 200
        rimp_json = r_rimp.json()
        assert len(rimp_json["roster"]) == 2
        assert rimp_json["roster"][0]["skill_weights"]["AWS"] == 5.0
        assert rimp_json["roster"][0]["skill_weights"]["Cloud Security"] == 4.5
        assert rimp_json["roster"][1]["skill_weights"]["Terraform / IaC"] == 4.5
        assert rimp_json["workforce"]["senior"]["fte_count"] == 1.0
        assert rimp_json["workforce"]["regular"]["fte_count"] == 0.8
        assert any(t["name"] == "New Sovereign Cloud Squad" for t in rimp_json["teams"])

        # Import customership referencing Matti by person name & 2 responsible squads (semicolon-separated)
        cust_by_name_csv = (
            "name,budget_type,monthly_budget,complexity_tier,responsible_teams,mandatory_people\n"
            "GovCloud Sovereign,monetary,32000,5,New Sovereign Cloud Squad;Azure Cloud Squad,Matti Meikäläinen\n"
        )
        r_cimp2 = client.post(
            f"/api/scenarios/{clone_id}/import/csv?replace=true",
            files={"file": ("accounts.csv", cust_by_name_csv.encode("utf-8"), "text/csv")},
        )
        assert r_cimp2.status_code == 200
        matti_id = rimp_json["roster"][0]["id"]
        gov_cust = r_cimp2.json()["customerships"][0]
        assert matti_id in gov_cust["mandatory_member_ids"]
        assert len(gov_cust["responsible_team_ids"]) == 2
        assert gov_cust["preferred_team_id"] == gov_cust["responsible_team_ids"][0]

        # Verify roster MILP honors both responsible teams with zero cross-team penalty
        r_multi = client.post("/api/modeling/roster-assign?month=1", json=r_cimp2.json())
        assert r_multi.status_code == 200
        multi_cov = r_multi.json()["customership_coverage"][0]
        assert len(multi_cov["responsible_team_ids"]) == 2
        assert "New Sovereign Cloud Squad" in multi_cov["responsible_team_names"]
        assert "Azure Cloud Squad" in multi_cov["responsible_team_names"]
        assert r_multi.json()["cross_team_assignments"] == 0

        # Import hybrid account with custom Senior & Regular bill rates
        hybrid_csv = (
            "name,contract_type,fixed_fee_revenue,fixed_fee_hours,tm_budget,tm_budget_type,senior_bill_rate,regular_bill_rate,complexity_tier\n"
            "HybridCloud Corp,hybrid,20000,140,100,hours,185,125,4\n"
        )
        r_hyb = client.post(
            f"/api/scenarios/{clone_id}/import/csv?replace=true",
            files={"file": ("hybrid.csv", hybrid_csv.encode("utf-8"), "text/csv")},
        )
        assert r_hyb.status_code == 200
        hyb_cust = r_hyb.json()["customerships"][0]
        assert hyb_cust["contract_type"] == "hybrid"
        assert hyb_cust["fixed_fee_revenue"] == 20000.0
        assert hyb_cust["fixed_fee_hours"] == 140.0
        assert hyb_cust["tm_budget"] == 100.0
        assert hyb_cust["tm_budget_type"] == "hours"
        assert hyb_cust["senior_bill_rate"] == 185.0
        assert hyb_cust["regular_bill_rate"] == 125.0

        # Verify custom ScenarioDefaults persist and apply to blank CSV columns
        clone_scen = client.get(f"/api/scenarios/{clone_id}").json()
        clone_scen["defaults"]["default_max_concurrent_accounts"] = 2
        clone_scen["defaults"]["default_member_fte"] = 0.8
        clone_scen["defaults"]["default_contract_type"] = "hybrid"
        clone_scen["defaults"]["default_monthly_budget"] = 33000.0
        clone_scen["defaults"]["default_complexity_tier"] = 4
        r_put = client.put(f"/api/scenarios/{clone_id}", json=clone_scen)
        assert r_put.status_code == 200
        assert r_put.json()["defaults"]["default_max_concurrent_accounts"] == 2

        r_min_p = client.post(
            f"/api/scenarios/{clone_id}/import/roster-csv?replace=true&sync_pools=false",
            files={"file": ("min_p.csv", b"name\nBlank Defaults Engineer\n", "text/csv")},
        )
        assert r_min_p.status_code == 200
        assert r_min_p.json()["roster"][0]["max_concurrent_accounts"] == 2
        assert r_min_p.json()["roster"][0]["fte"] == 0.8

        r_min_c = client.post(
            f"/api/scenarios/{clone_id}/import/csv?replace=true",
            files={"file": ("min_c.csv", b"name\nBlank Defaults Customer\n", "text/csv")},
        )
        assert r_min_c.status_code == 200
        c0 = r_min_c.json()["customerships"][0]
        assert c0["contract_type"] == "hybrid"
        assert c0["monthly_budget"] == 33000.0
        assert c0["complexity_tier"] == 4

        # Verify default_max_concurrent_accounts & roster max_concurrent_accounts accept 0..99 and reject out-of-range
        for valid_max in (0, 25, 99):
            clone_scen = client.get(f"/api/scenarios/{clone_id}").json()
            clone_scen["defaults"]["default_max_concurrent_accounts"] = valid_max
            for m in clone_scen["roster"]:
                m["max_concurrent_accounts"] = valid_max
            r_put_max = client.put(f"/api/scenarios/{clone_id}", json=clone_scen)
            assert r_put_max.status_code == 200
            assert r_put_max.json()["defaults"]["default_max_concurrent_accounts"] == valid_max
            assert all(m["max_concurrent_accounts"] == valid_max for m in r_put_max.json()["roster"])

        # Blank CSV column inherits default=99, explicit 0 stays 0, explicit 150 clamps to 99
        r_range_csv = client.post(
            f"/api/scenarios/{clone_id}/import/roster-csv?replace=true&sync_pools=false",
            files={
                "file": (
                    "range_p.csv",
                    b"name,max_concurrent_accounts\nDefault NinetyNine,\nExplicit Zero,0\nExplicit High,150\n",
                    "text/csv",
                )
            },
        )
        assert r_range_csv.status_code == 200
        by_name = {m["name"]: m["max_concurrent_accounts"] for m in r_range_csv.json()["roster"]}
        assert by_name == {"Default NinetyNine": 99, "Explicit Zero": 0, "Explicit High": 99}

        for invalid_max in (-1, 100):
            bad_scen = client.get(f"/api/scenarios/{clone_id}").json()
            bad_scen["defaults"]["default_max_concurrent_accounts"] = invalid_max
            assert client.put(f"/api/scenarios/{clone_id}", json=bad_scen).status_code == 422

        r_del = client.delete(f"/api/scenarios/{clone_id}")
        assert r_del.status_code == 200

        # 8. Methodology & presets
        r_meth = client.get("/api/modeling/methodology")
        assert r_meth.status_code == 200
        assert len(r_meth.json()) == 6

        r_pres = client.get("/api/modeling/presets/conservative")
        assert r_pres.status_code == 200
        assert r_pres.json()["preset"] == "conservative"

        # 9. Excel (.xlsx) workbook export verification (5 sheets + live formulas)
        import io
        from openpyxl import load_workbook

        r_xlsx = client.post("/api/modeling/export/xlsx?month=3", json=scen)
        assert r_xlsx.status_code == 200
        assert "spreadsheetml" in r_xlsx.headers["content-type"]
        wb = load_workbook(io.BytesIO(r_xlsx.content), data_only=False)
        assert wb.sheetnames == [
            "Executive Summary",
            "Accounts & Demand",
            "Monthly Capacity Plan",
            "Teams & Skill Balance",
            "Roster & Assignments",
        ]
        # Verify live formulas exist in Executive Summary and Accounts & Demand (Senior h/mo L4 & Total Rev Q4)
        assert str(wb["Executive Summary"]["F6"].value).startswith("=")
        assert str(wb["Accounts & Demand"]["L4"].value).startswith("=")
        assert str(wb["Accounts & Demand"]["Q4"].value).startswith("=")

        r_xlsx_get = client.get(f"/api/scenarios/{first_id}/export/xlsx?month=2")
        assert r_xlsx_get.status_code == 200

        # 10. Built SPA serving (when frontend/dist exists) & /api 404 isolation
        from app.main import STATIC_DIR

        r_missing_api = client.get("/api/does-not-exist")
        assert r_missing_api.status_code == 404
        if STATIC_DIR is not None:
            r_root = client.get("/")
            assert r_root.status_code == 200
            assert "Cloud Capacity Modeler" in r_root.text
