#!/usr/bin/env bash
# Run PROLEAD targets: synthesize, then evaluate.
# Usage: ./run.sh <target>...   (no argument: every target in targets.json, in order)
# Targets, top modules and expected verdicts live in targets.json.
# Results: results/<target>/ (report.txt is the console log); each run is also archived in
# results/<target>/runs/<date_time>/ for the GUI's Compare tab.
set -euo pipefail
cd "$(dirname "$0")"
PL=${PROLEAD_HOME:-$HOME/tools/PROLEAD}
PROLEAD_BIN=${PROLEAD_BIN:-$(command -v PROLEAD || echo "$PL/result/bin/PROLEAD")}
GUI_SERVER=${GUI_SERVER:-../gui/server.py}   # archives each run for the GUI's Compare tab

field() {
    python3 -c 'import json,sys; t=json.load(open("targets.json")); print(t[sys.argv[1]][sys.argv[2]])' "$1" "$2"
}

run_one() {
    local t=$1 top expect got
    top=$(field "$t" top) || { echo "unknown target $t" >&2; exit 1; }
    expect=$(field "$t" expect)
    ./synth.sh "$top" > /dev/null
    mkdir -p "results/$t"
    find "results/$t" -maxdepth 1 -type f -delete   # keep runs/ (archive) and waves/
    echo "== $t ($top), expected $expect"
    "$PROLEAD_BIN" -l "$PL/libs/custom.json" -n custom \
        -d "netlist/$top.v" -m "$top" \
        -c "configs/$t.json" -r "results/$t" > "results/$t/report.txt" 2>&1 || true
    got=$(grep -oE '(OKAY|LEAKAGE) \|$' "results/$t/report.txt" | tail -1 | cut -d' ' -f1)
    got=${got:-ERROR}
    grep -E '\| +(OKAY|LEAKAGE) \|$' "results/$t/report.txt" | tail -1 || grep 'what()' "results/$t/report.txt" || true
    if [ "$got" = "$expect" ]; then echo "   -> $got, as expected"; else echo "   -> $got, EXPECTED $expect"; fi
    python3 "$GUI_SERVER" --project . --archive "$t" --source run.sh > /dev/null
}

if [ $# -eq 0 ]; then
    mapfile -t ALL < <(python3 -c 'import json; print("\n".join(json.load(open("targets.json"))))')
    set -- "${ALL[@]}"
fi
for t in "$@"; do
    run_one "$t"
done
