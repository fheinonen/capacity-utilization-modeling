#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
FRONTEND_DIR="$ROOT_DIR/frontend"
OUT_DIR="$ROOT_DIR/portable"
STAGE_DIR="$OUT_DIR/Cloud-Capacity-Modeler"

echo "==> Building standalone single-file HTML bundle..."
npm --prefix "$FRONTEND_DIR" run build:portable

rm -rf "$STAGE_DIR" "$OUT_DIR/Cloud-Capacity-Modeler-Portable.zip"
mkdir -p "$STAGE_DIR"

cp "$FRONTEND_DIR/dist-portable/index.html" "$STAGE_DIR/Cloud-Capacity-Modeler.html"

cat <<'EOF' > "$STAGE_DIR/HOW-TO-OPEN.txt"
Cloud Capacity & Utilization Modeler — Portable Offline Edition
===============================================================

1. Double-click "Cloud-Capacity-Modeler.html" to open it in any modern browser
   (Chrome, Edge, Safari, or Firefox).
2. No internet connection, installation, Python, or server is required.
3. Everything runs locally inside your browser:
   - Capacity Plan (Baseline, MILP Mix, Kingman Queueing, Monte Carlo, DRO, Pareto)
   - Accounts & Supply editor (hybrid EUR / hours budgets, complexity tiers, mandatory pins)
   - Teams & Roster optimizer (cloud squads, weighted skills, Auto-Balance Teams)
   - One-click "Export Excel" downloading a 5-sheet live-formula .xlsx workbook
   - Scenarios save automatically to your browser's local storage.
EOF

echo "==> Packaging ZIP archive..."
python3 - "$STAGE_DIR" "$OUT_DIR/Cloud-Capacity-Modeler-Portable.zip" <<'PY'
import sys, zipfile
from pathlib import Path

stage = Path(sys.argv[1])
zip_path = Path(sys.argv[2])
with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
    for p in sorted(stage.rglob("*")):
        if p.is_file():
            zf.write(p, arcname=str(p.relative_to(stage.parent)))
print(f"Created {zip_path} ({zip_path.stat().st_size / 1024:.1f} KB)")
PY

rm -rf "$STAGE_DIR"
echo "==> Done: $OUT_DIR/Cloud-Capacity-Modeler-Portable.zip"
