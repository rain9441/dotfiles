#!/bin/bash
# Orchid Velvet: low-poly pink->purple KDE Plasma 6 theme.
#
# Links the theme/ folders into ~/.local/share, then applies the global theme
# (theme/look-and-feel/contents/defaults lists which pieces it uses). The rest of this
# script covers what a global theme can't: Papirus icons, blur, lock screen and
# per-monitor wallpapers. Safe to re-run.
#
#   bash linux/kde/orchid-velvet/install.sh
#
# Manual step afterwards: login screen wallpaper (needs your password), see linux.md.
set -euo pipefail

ROOT=$(dirname "$(readlink -f "$0")")
THEME="$ROOT/theme"
SHARE="$HOME/.local/share"
# Through the ~/.local/share link, so KDE's settings survive the repo moving.
WALLPAPER_DIR="$SHARE/orchid-velvet/assets/wallpapers"

# Wallpapers by Plasma desktop screen index (0 = primary). Extra screens cycle through.
WALLPAPERS=(06-orchid-ice 09-eggplant-rose 08-nebula-mint 10-void-electric)
LOCK_WALLPAPER=06-orchid-ice
LOGIN_WALLPAPER=03-midnight-cyan

step() { echo "[OrchidVelvet] $*"; }

# Replace whatever is at $2 (file, folder or old link) with a symlink to $1.
link() {
    mkdir -p "$(dirname "$2")"
    rm -rf "$2"
    ln -s "$1" "$2"
}

for cmd in curl kwriteconfig6 plasma-apply-lookandfeel dbus-send; do
    command -v "$cmd" >/dev/null || { echo "[OrchidVelvet] missing dependency: $cmd" >&2; exit 1; }
done

step "Linking theme into $SHARE"
link "$ROOT"                        "$SHARE/orchid-velvet"   # assets/: wallpapers and WezTerm background
link "$THEME/OrchidVelvet.colors"   "$SHARE/color-schemes/OrchidVelvet.colors"
link "$THEME/desktoptheme"          "$SHARE/plasma/desktoptheme/orchid-velvet"
link "$THEME/aurorae"               "$SHARE/aurorae/themes/OrchidVelvet"
link "$THEME/look-and-feel"         "$SHARE/plasma/look-and-feel/org.orchidvelvet.desktop"

# assets/ isn't in git: generate whatever is missing (on first install, or after deleting files).
TOOLS_TO_RUN=()
[ -f "$ROOT/assets/terminal-bg.png" ] || TOOLS_TO_RUN+=(terminal-bg.ts)
for w in "${WALLPAPERS[@]}" "$LOCK_WALLPAPER" "$LOGIN_WALLPAPER"; do
    if [ ! -f "$ROOT/assets/wallpapers/$w.jpg" ]; then
        TOOLS_TO_RUN+=(wallpapers.ts)
        break
    fi
done
if [ ${#TOOLS_TO_RUN[@]} -gt 0 ]; then
    step "Generating assets: ${TOOLS_TO_RUN[*]} (needs Node.js)"
    command -v npm >/dev/null || { echo "[OrchidVelvet] missing dependency: nodejs (sudo dnf install nodejs)" >&2; exit 1; }
    (
        cd "$ROOT/tools"
        npm ci --no-fund --no-audit
        for tool in "${TOOLS_TO_RUN[@]}"; do node "$tool"; done
    )
fi

if [ ! -d "$SHARE/icons/Papirus-Dark" ]; then
    step "Downloading Papirus icons"
    TMP=$(mktemp -d)
    REPO=https://github.com/PapirusDevelopmentTeam/papirus-icon-theme
    # releases/latest redirects to .../releases/tag/<version>
    TAG=$(curl -fsSL -o /dev/null -w '%{url_effective}' "$REPO/releases/latest")
    TAG=${TAG##*/}
    curl -fsSL -o "$TMP/papirus.tar.gz" "$REPO/archive/refs/tags/$TAG.tar.gz"
    tar xzf "$TMP/papirus.tar.gz" -C "$TMP" --wildcards '*/Papirus/*' '*/Papirus-Dark/*'
    mkdir -p "$SHARE/icons"
    cp -a "$TMP"/papirus-icon-theme-*/Papirus "$TMP"/papirus-icon-theme-*/Papirus-Dark "$SHARE/icons/"
    rm -rf "$TMP"
fi

step "Papirus folders -> violet"
# Folder icons are symlinks like folder.svg -> folder-blue.svg; point them at -violet.
find "$SHARE/icons/Papirus" "$SHARE/icons/Papirus-Dark" -path '*/places/*' -type l | while read -r icon; do
    target=$(readlink "$icon")
    violet=${target/#folder-blue/folder-violet}
    violet=${violet/#user-blue/user-violet}
    if [ "$violet" != "$target" ] && [ -e "$(dirname "$icon")/$violet" ]; then
        ln -sfn "$violet" "$icon"
    fi
done

step "Blur strength"
kwriteconfig6 --file kwinrc --group Plugins --key blurEnabled true
kwriteconfig6 --file kwinrc --group Effect-blur --key BlurStrength 12
kwriteconfig6 --file kwinrc --group Effect-blur --key NoiseStrength 3

step "Lock screen wallpaper"
LOCK="file://$WALLPAPER_DIR/$LOCK_WALLPAPER.jpg"
kwriteconfig6 --file kscreenlockerrc --group Greeter --key WallpaperPlugin org.kde.image
kwriteconfig6 --file kscreenlockerrc --group Greeter --group Wallpaper --group org.kde.image --group General --key Image "$LOCK"
kwriteconfig6 --file kscreenlockerrc --group Greeter --group Wallpaper --group org.kde.image --group General --key PreviewImage "$LOCK"

step "Applying global theme"
plasma-apply-lookandfeel --apply org.orchidvelvet.desktop
dbus-send --session --type=method_call --dest=org.kde.KWin /KWin org.kde.KWin.reconfigure

step "Wallpapers per screen"
# Plasma has no command for a different wallpaper on each monitor, so we send plasmashell
# a short script in its desktop scripting API.
WALLPAPER_URLS=""
for name in "${WALLPAPERS[@]}"; do
    WALLPAPER_URLS+="\"file://$WALLPAPER_DIR/$name.jpg\", "
done
SET_WALLPAPERS=$(cat <<EOF
var wallpapers = [$WALLPAPER_URLS];

desktops().forEach(function (desktop) {
    if (desktop.screen < 0) return; // not on any monitor

    // Monitor 0 gets the first wallpaper, monitor 1 the second, and so on (wrapping around).
    desktop.wallpaperPlugin = "org.kde.image";
    desktop.currentConfigGroup = ["Wallpaper", "org.kde.image", "General"];
    desktop.writeConfig("Image", wallpapers[desktop.screen % wallpapers.length]);
});
EOF
)
dbus-send --session --type=method_call --dest=org.kde.plasmashell \
    /PlasmaShell org.kde.PlasmaShell.evaluateScript "string:$SET_WALLPAPERS"

step "Restarting plasmashell (clears the cached panel art)"
rm -rf "$HOME/.cache/ksvg-elements" "$HOME"/.cache/plasma_theme_*.kcache
systemctl --user restart plasma-plasmashell.service

echo
step "Done. One manual step: login screen wallpaper (needs your password):"
echo "    kcmshell6 kcm_plasmalogin  ->  $WALLPAPER_DIR/$LOGIN_WALLPAPER.jpg"
