# Workforce Capacity & Utilization Modeling

An algorithmic workforce utilization and capacity modeling platform comparing six operations-research modeling paradigms side-by-side — plus a **Balanced-Team & Mandatory-Staff Roster MILP Optimizer**.

## Key Capabilities

### 1. Hybrid Customership Portfolio & Workforce Supply
- **Multi-Period Horizon**: Monthly planning (`1` to `12` months; `1` month = steady-state) with ongoing retainers or dated engagements and ramp-up curves.
- **Hybrid Budgets**: Mix **Monetary** budgets (`EUR`/`USD`/etc. converted via Senior & Regular rate cards) and **Hours** budgets in the same portfolio.
- **Hybrid Complexity**: Quick `1–5` tier selector with expandable sub-factors (*Technical Difficulty*, *Scope Uncertainty*, *Stakeholder Overhead*, *SLA Criticality*).
- **Three-Tier Utilization Accounting**: Every model reports **Gross Billable**, **Net Available** (after PTO/holidays & internal admin), and **Effective Cognitive Load** (including Senior mentoring & Weinberg context-switching overhead).

### 2. Six Side-by-Side Algorithmic Modeling Engines
1. **Deterministic Baseline & Cognitive Overhead** — Complexity-to-seniority curves, Brooks' Law mentoring load, and Weinberg multi-account context-switching friction.
2. **Mathematical Optimization (LP / MILP — SciPy HiGHS)** — Exact optimization across *Demand Sizing*, *Supply-Constrained Allocation*, and *Target-Utilization* modes.
3. **Queueing & Congestion-Aware (Kingman VUT / Erlang-C)** — Models non-linear waiting-time cliffs, congestion rework, and derives sustainable utilization ceilings ($\rho^*$).
4. **Stochastic Monte Carlo & Chance-Constrained** — Cholesky-correlated lognormal simulations producing P50/P80/P90/P95 FTE distributions and $\text{CVaR}_{95}$ tail deficits.
5. **Distributionally Robust Optimization (DRO)** — Wasserstein-1 & Scarf/Delage-Ye moment ambiguity-set staffing with a *Price of Robustness* curve across radius $\varepsilon$.
6. **Multi-Objective Pareto Frontier Optimization** — Non-dominated trade-off frontier across Gross Margin %, SLA Risk %, and Senior Cognitive Load with interactive knee-point selection.

### 3. Delivery Teams, Weighted Person Skills & Mandatory Roster MILP
- **Teams (Squads/Pods)**: Group Seniors and Regulars into teams with target Senior ratios and target weighted skill profiles; tracks Seniority Balance, Weighted Skill Balance, and Skill Gaps (`0–100`).
- **Weighted Person Skill Proficiencies**: Assign **1–5** skill ratings per person, team, and customership (matching the 1–5 complexity scale).
- **Mandatory Selected People**: Pin specific named staff members to customerships as **hard MILP constraints** (`mandatory_member_ids`).
- **Auto-Balance Teams (MILP)**: HiGHS binary MILP rebalancer optimizing person-to-team assignments for balanced weighted skills and target Seniority ratios.

### 4. Simplified Executive UI, CSV Import & Live-Formula Excel Export (`.xlsx`)
- Clean **3-tab operational workspace** (*Capacity Plan*, *Accounts & Supply*, *Teams & Roster*) with an optional **Advanced OR** toggle revealing all 6 research models, Queueing/MC/DRO/Pareto charts, What-If simulator, and mathematical parameter drawer.
- **People & Customerships CSV Import** (online & offline): import both **People (Roster)** — supporting **Wide Skill Matrix** columns (e.g. `name, role, team, fte, AWS, Azure, Google Cloud, Kubernetes` scored `1–5`) or compact `skill_weights` (`AWS:5;Kubernetes:4`) — and **Customerships** (defaulting to `AWS`, `Azure`, `Google Cloud`, `Kubernetes`) from comma (`,`) or European semicolon (`;`) CSVs, with one-click sample templates, automatic team creation, mandatory person name resolution, and optional FTE pool syncing.
- One-click **Export Excel (`.xlsx`)** downloads a formatted **5-sheet workbook with live Excel formulas** (*Executive Summary*, *Accounts & Demand*, *Monthly Capacity Plan*, *Teams & Skill Balance*, *Roster & Assignments*).

---

## Quick Start (Local Development)

### Prerequisites
- **Python 3.14** + [`uv`](https://docs.astral.sh/uv/)
- **Node.js 22+** (`npm`)

### 1. Run Backend (Python 3.14 + FastAPI)
```bash
cd backend
uv sync
uv run uvicorn app.main:app --reload --port 8000
```

### 2. Run Frontend (React + TypeScript + Vite)
```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173` (Vite proxies `/api/*` directly to `http://127.0.0.1:8000`).

### 3. Run Tests
```bash
cd backend
uv run pytest -v
```

### 4. Deploy on Railway (Recommended for Public / Mobile Access)
This repository is pre-configured for **zero-config single-service Railway deployment** via [`railway.toml`](railway.toml) and the root multi-stage [`Dockerfile`](Dockerfile) (which compiles the React frontend and serves both the SPA and the Python 3.14 FastAPI API on Railway's `$PORT`).

1. In [Railway](https://railway.com), click **New Project → Deploy from GitHub repo** and select `fheinonen/capacity-utilization-modeling`.
2. Railway automatically detects `railway.toml` + `Dockerfile`, builds the frontend & Python 3.14 backend, binds to `$PORT`, and verifies `/api/health`.
3. Click **Settings → Networking → Generate Domain** to get your public HTTPS URL (accessible from desktop and mobile).
4. *(Optional — Persist Saved Scenarios)* Attach a **Railway Volume** (e.g., mounted at `/data`). The backend automatically detects `RAILWAY_VOLUME_MOUNT_PATH` and stores `capacity_modeling.db` on the volume across redeploys.

### 5. Portable Offline ZIP Edition (Double-Click HTML, Zero Server)
A completely self-contained portable version is pre-built at [`portable/Cloud-Capacity-Modeler-Portable.zip`](portable/Cloud-Capacity-Modeler-Portable.zip) (~332 KB). Recipients simply:
1. Unzip `Cloud-Capacity-Modeler-Portable.zip`
2. Double-click **`Cloud-Capacity-Modeler.html`** in Chrome, Edge, Safari, or Firefox.

No Python, Node.js, server, or internet connection is required — all 6 modeling engines, Cloud Teams & Weighted-Skill Roster optimizers, `localStorage` saving, CSV import, and 5-sheet live-formula **Export Excel (`.xlsx`)** run 100% inside the browser.

To rebuild the portable ZIP after making changes:
```bash
./scripts/build-portable.sh
```

### 6. Run with Docker Compose
```bash
docker compose up --build
```