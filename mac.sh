#!/bin/bash
# mac.sh - Symlink mac-specific dotfiles
# Usage: bash mac.sh [-f]
#   -f  Force: overwrite existing files

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FORCE=false
[ "$1" = "-f" ] && FORCE=true

link_file() {
    local src="$1"
    local dest="$2"
    local dest_dir
    dest_dir="$(dirname "$dest")"

    mkdir -p "$dest_dir"

    if [ -L "$dest" ]; then
        if [ "$FORCE" = true ]; then
            rm "$dest"
        else
            echo "  SKIP $dest (symlink exists, use -f to overwrite)"
            return
        fi
    elif [ -e "$dest" ]; then
        if [ "$FORCE" = true ]; then
            mv "$dest" "$dest.bak"
            echo "  BACKUP $dest → $dest.bak"
        else
            echo "  SKIP $dest (file exists, use -f to overwrite)"
            return
        fi
    fi

    ln -s "$src" "$dest"
    echo "  LINK $dest → $src"
}

echo "=== Mac dotfiles setup ==="

# Core dotfiles
echo "Linking core dotfiles..."
link_file "$SCRIPT_DIR/core/.wezterm.lua" "$HOME/.wezterm.lua"
link_file "$SCRIPT_DIR/core/.gitconfig" "$HOME/.gitconfig"
link_file "$SCRIPT_DIR/core/.gitignore" "$HOME/.gitignore"
link_file "$SCRIPT_DIR/nvim" "$HOME/.config/nvim"
link_file "$SCRIPT_DIR/winter" "$HOME/.config/winter"
link_file "$SCRIPT_DIR/core/opencode.json" "$HOME/.config/opencode/opencode.json"
link_file "$SCRIPT_DIR/core/opencode-cli.json" "$HOME/.config/opencode/cli.json"
link_file "$SCRIPT_DIR/core/opencode-tui.json" "$HOME/.config/opencode/tui.json"
link_file "$SCRIPT_DIR/core/grok/config.toml" "$HOME/.grok/config.toml"
link_file "$SCRIPT_DIR/core/rex/init.lua" "$HOME/.config/rex/init.lua"
link_file "$SCRIPT_DIR/core/claude/keybindings.json" "$HOME/.claude/keybindings.json"
link_file "$SCRIPT_DIR/core/ccline/config.toml" "$HOME/.claude/ccline/config.toml"
link_file "$SCRIPT_DIR/core/ccline/cost-today.ts" "$HOME/.claude/ccline/cost-today.ts"
link_file "$SCRIPT_DIR/core/ccline/quota.ts" "$HOME/.claude/ccline/quota.ts"
link_file "$SCRIPT_DIR/core/.tmux.conf" "$HOME/.tmux.conf"
link_file "$SCRIPT_DIR/core/.zshrc" "$HOME/.zshrc"
link_file "$SCRIPT_DIR/core/.zshenv" "$HOME/.zshenv"
link_file "$SCRIPT_DIR/core/.zprofile" "$HOME/.zprofile"
link_file "$SCRIPT_DIR/core/.fdignore" "$HOME/.fdignore"
link_file "$SCRIPT_DIR/core/.rgignore" "$HOME/.rgignore"

# Karabiner-Elements
if ! brew list karabiner-elements &>/dev/null; then
    echo ""
    echo "Karabiner-Elements is not installed. Install it with:"
    echo "  brew install --cask karabiner-elements"
    echo ""
fi

echo "Linking Karabiner config..."
link_file "$SCRIPT_DIR/mac/karabiner.json" "$HOME/.config/karabiner/karabiner.json"

# Window menu "Move to <display>" -> Option+Shift+Right (Karabiner maps
# Option+Shift+Left here too). The menu lists only the display the window
# isn't on, so with two monitors this is "move to the other screen". Both
# monitors are named 25M2S, so macOS numbers them; bind both titles.
echo "Setting move-to-other-display shortcut..."
for display in "25M2S (1)" "25M2S (2)"; do
    # Inner quotes: defaults parses both args as plist, and "(" needs quoting.
    defaults write -g NSUserKeyEquivalents -dict-add "\"Move to $display\"" '"~$\U2192"'
done

echo ""
echo "Done! Restart Karabiner-Elements to pick up karabiner.json changes"
echo "(it doesn't watch through the symlink), and restart apps to pick up"
echo "the window shortcut."
