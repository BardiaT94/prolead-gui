#!/usr/bin/env bash
# Synthesize one top module to a PROLEAD-ready gate netlist (Yosys, PROLEAD custom cells).
# Usage: ./synth.sh <top_module>      Output: netlist/<top_module>.v
# Same steps as PROLEAD's yosys/syn/synthesize.sh, but reads SystemVerilog.
set -euo pipefail
cd "$(dirname "$0")"
TOP=$1
PL=${PROLEAD_HOME:-$HOME/tools/PROLEAD}
LIB=$PL/yosys/lib
mkdir -p netlist
yosys -q -l "netlist/$TOP.yosys.log" -p "
read_verilog -sv rtl/*.sv
read_verilog -lib $LIB/custom_cells.v
setattr -set keep_hierarchy 1
synth -top $TOP
dfflibmap -liberty $LIB/custom_cells.lib
abc -liberty $LIB/custom_cells.lib
stat -liberty $LIB/custom_cells.lib
setattr -set keep_hierarchy 0
flatten
opt_clean -purge
select $TOP
write_verilog -noattr -selected netlist/$TOP.v
"
echo "netlist/$TOP.v"
