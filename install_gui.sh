#!/usr/bin/env bash
# Make the GUI easy to start:
#   1. the command "prolead-gui" (a link in ~/.local/bin), usable from any folder;
#   2. an app-menu entry "PROLEAD GUI" (Linux desktops) that opens it without a terminal.
#
# Usage: ./install_gui.sh [project-folder]
#   With a project folder, the menu entry opens that project; without, the example project.
set -euo pipefail
repo=$(cd "$(dirname "$0")" && pwd)
project=$(cd "${1:-$repo/example}" && pwd)
[ -f "$project/targets.json" ] || { echo "no targets.json in $project" >&2; exit 1; }

mkdir -p "$HOME/.local/bin"
ln -sf "$repo/bin/prolead-gui" "$HOME/.local/bin/prolead-gui"

apps="$HOME/.local/share/applications"
mkdir -p "$apps"
name="PROLEAD GUI"
[ "$project" != "$repo/example" ] && name="PROLEAD GUI ($(basename "$project"))"
id="prolead-gui-$(basename "$project" | tr -c 'A-Za-z0-9_\n-' '_')"
cat > "$apps/$id.desktop" <<DESK
[Desktop Entry]
Type=Application
Name=$name
Comment=Run and inspect PROLEAD leakage checks
Exec=$repo/bin/prolead-gui --project "$project"
Icon=$repo/gui/src/icon.svg
Terminal=false
Categories=Development;Electronics;
DESK
command -v update-desktop-database > /dev/null && update-desktop-database "$apps" 2> /dev/null || true

echo "Command:   prolead-gui            (in a project folder, or anywhere for the example)"
echo "App menu:  $name  ->  $project"
case ":$PATH:" in *":$HOME/.local/bin:"*) ;; *) echo "Note: add ~/.local/bin to your PATH to use the command." ;; esac
