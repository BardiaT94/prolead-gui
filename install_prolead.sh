#!/usr/bin/env bash
# Install PROLEAD (hardware side-channel leakage checker) from source with Nix.
#
# What it does:
#   1. Clones github.com/ChairImpSec/PROLEAD into ~/tools/PROLEAD (or pulls it).
#   2. Builds the master branch with Nix (flake package "prolead").
#      The first build compiles Boost with Python support; expect 20 to 40 min.
#   3. Links the binary to ~/.local/bin/PROLEAD so "PROLEAD -h" works anywhere.
#
# MIT License (this script). PROLEAD itself is BSD-3-Clause, by the Chair for Security
# Engineering at Ruhr University Bochum.
#
# Needs: git, Nix with flakes (Determinate Nix has them on by default),
#        Yosys for the synthesis step.
# Released v3.1.0 instead of master: set PROLEAD_PKG=prolead_31.
set -euo pipefail

DEST=${PROLEAD_HOME:-$HOME/tools/PROLEAD}
PKG=${PROLEAD_PKG:-prolead}

if [ -d "$DEST/.git" ]; then
    git -C "$DEST" pull --ff-only
else
    mkdir -p "$(dirname "$DEST")"
    git clone https://github.com/ChairImpSec/PROLEAD.git "$DEST"
fi

cd "$DEST"
nix --extra-experimental-features 'nix-command flakes' build ".#$PKG" -o result -L

mkdir -p "$HOME/.local/bin"
ln -sf "$DEST/result/bin/PROLEAD" "$HOME/.local/bin/PROLEAD"

echo
echo "Installed: $(readlink -f "$HOME/.local/bin/PROLEAD")"
echo "Check:     PROLEAD -h"
echo "GUI:       python3 gui/server.py"
