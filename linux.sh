#!/bin/bash

# This script should setup symlinks for dotfiles where appropriate
# launch with `bash linux.sh` to run
# launch with `bash linux.sh -f` to replace existing symlinks (it will not remove directories)
echo "Installing configuration files..."
LOCAL_PATH=$(dirname "$(readlink -f "$0")")
export MSYS=winsymlinks:nativestrict
FORCE=0
if [ "$1" == "-f" ]; then
    echo "[WARNING] Force mode enabled: files will be unlinked and relinked "
    FORCE=1
fi

function install() {
    if [ $FORCE != 0 ]; then
        if [ -f "$2" ]; then
            echo "[$3] $2 (file) already exists, unlinking"
            unlink "$2"
        elif [ -d "$2" ]; then
            echo "[$3] $2 (directory) already exists, unlinking"
            unlink "$2"
        fi
    fi

    if [ -f "$2" ]; then
        echo "[$3] $2 (file) already exists, ignoring"
        return 0
    elif [ -d "$2" ]; then
        echo "[$3] $2 (directory) already exists, ignoring"
        return 0
    fi

    echo "[$3] Sym-linking $1 to $2"
    ln -s "$1" "$2"
}

mkdir -p "$HOME/.config/opencode"
mkdir -p "$HOME/.grok"
mkdir -p "$HOME/.claude/ccline"

install "$LOCAL_PATH/core/opencode.json" "$HOME/.config/opencode/opencode.json" "OpenCode"
install "$LOCAL_PATH/core/opencode-cli.json" "$HOME/.config/opencode/cli.json" "OpenCode CLI"
install "$LOCAL_PATH/core/opencode-tui.json" "$HOME/.config/opencode/tui.json" "OpenCode TUI"
install "$LOCAL_PATH/core/.wezterm.lua" "$HOME/.wezterm.lua" "Wezterm"
install "$LOCAL_PATH/core/.gitconfig" "$HOME/.gitconfig" "GitConfig"
install "$LOCAL_PATH/core/.gitignore" "$HOME/.gitignore" "GitIgnore"
install "$LOCAL_PATH/nvim" "$HOME/.config/nvim" "Neovim"
install "$LOCAL_PATH/winter" "$HOME/.config/winter" "Winter"
install "$LOCAL_PATH/core/.tmux.conf" "$HOME/.tmux.conf" "Tmux"
install "$LOCAL_PATH/core/.zshrc" "$HOME/.zshrc" "Zsh"
install "$LOCAL_PATH/core/.zshenv" "$HOME/.zshenv" "Zsh"
install "$LOCAL_PATH/core/.zprofile" "$HOME/.zprofile" "Zsh"
install "$LOCAL_PATH/core/.fdignore" "$HOME/.fdignore" "fd"
install "$LOCAL_PATH/core/.rgignore" "$HOME/.rgignore" "rg"

install "$LOCAL_PATH/core/keymapper.conf" "$HOME/.config/keymapper.conf" "Keymapper"
install "$LOCAL_PATH/core/grok/config.toml" "$HOME/.grok/config.toml" "Grok"
install "$LOCAL_PATH/core/claude/keybindings.json" "$HOME/.claude/keybindings.json" "Claude Code"
install "$LOCAL_PATH/core/ccline/config.toml" "$HOME/.claude/ccline/config.toml" "ccline"
install "$LOCAL_PATH/core/ccline/cost-today.ts" "$HOME/.claude/ccline/cost-today.ts" "ccline"
install "$LOCAL_PATH/core/ccline/quota.ts" "$HOME/.claude/ccline/quota.ts" "ccline"

# Claude Code and OpenCode temp directories, expiring after 3 days
mkdir -p "$HOME/.config/user-tmpfiles.d" "$HOME/.claude"
install "$LOCAL_PATH/linux/ai-tmp.conf" "$HOME/.config/user-tmpfiles.d/ai-tmp.conf" "AI tmp"
systemd-tmpfiles --user --create "$LOCAL_PATH/linux/ai-tmp.conf"
systemctl --user enable --now systemd-tmpfiles-clean.timer
# Claude Code rewrites settings.json, so merge the key instead of symlinking
CLAUDE_SETTINGS="$HOME/.claude/settings.json"
[ -s "$CLAUDE_SETTINGS" ] || echo '{}' > "$CLAUDE_SETTINGS"
if MERGED=$(jq --arg dir "$HOME/.cache/claude-code-tmp" '.env.CLAUDE_CODE_TMPDIR = $dir' "$CLAUDE_SETTINGS"); then
    echo "$MERGED" > "$CLAUDE_SETTINGS"
else
    echo "[AI tmp] Could not update $CLAUDE_SETTINGS (is jq installed?)"
fi

# KDE-specific
if [ "$XDG_CURRENT_DESKTOP" = "KDE" ]; then
    echo "[KDE] Detected KDE desktop, installing KDE-specific files"
    install "$LOCAL_PATH/linux/kde/raise-or-run.sh" "$HOME/.raise-or-run.sh" "RaiseOrRun"

    # Dolphin: Details view for every folder. Set keys instead of symlinking,
    # since Dolphin rewrites these files and KConfig would replace a symlink.
    echo "[Dolphin] Using Details view for all folders"
    kwriteconfig6 --file dolphinrc --group General --key GlobalViewProps true
    # Compact rows: previews default to 32px in Details view, which sets row height
    kwriteconfig6 --file dolphinrc --group DetailsMode --key IconSize 16
    kwriteconfig6 --file dolphinrc --group DetailsMode --key PreviewSize 16
    DOLPHIN_GLOBAL_VIEW="$HOME/.local/share/dolphin/view_properties/global/.directory"
    mkdir -p "$(dirname "$DOLPHIN_GLOBAL_VIEW")"
    kwriteconfig6 --file "$DOLPHIN_GLOBAL_VIEW" --group Dolphin --key Version 4
    kwriteconfig6 --file "$DOLPHIN_GLOBAL_VIEW" --group Dolphin --key ViewMode 1

    echo "[KWin] Window effects and multi-monitor cursor"
    kwriteconfig6 --file kwinrc --group EdgeBarrier --key EdgeBarrier 0
    kwriteconfig6 --file kwinrc --group EdgeBarrier --key CornerBarrier false
    kwriteconfig6 --file kwinrc --group Plugins --key glideEnabled true
    kwriteconfig6 --file kwinrc --group Plugins --key scaleEnabled false
    kwriteconfig6 --file kwinrc --group Plugins --key cubeEnabled true
    dbus-send --session --type=method_call --dest=org.kde.KWin /KWin org.kde.KWin.reconfigure
else
    echo "[KDE] Not a KDE desktop, skipping KDE-specific files"
fi
