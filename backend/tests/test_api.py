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

        r_del = client.delete(f"/api/scenarios/{clone_id}")
        assert r_del.status_code == 200

        # 8. Methodology & presets
        r_meth = client.get("/api/modeling/methodology")
        assert r_meth.status_code == 200
        assert len(r_meth.json()) == 6

        r_pres = client.get("/api/modeling/presets/conservative")
        assert r_pres.status_code == 200
        assert r_pres.json()["preset"] == "conservative"

        # 9. Built SPA serving (when frontend/dist exists) & /api 404 isolation
        from app.main import STATIC_DIR

        r_missing_api = client.get("/api/does-not-exist")
        assert r_missing_api.status_code == 404
        if STATIC_DIR is not None:
            r_root = client.get("/")
            assert r_root.status_code == 200
            assert "Capacity & Utilization Modeler" in r_root.text
