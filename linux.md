# Linux Setup

## Automated

Run `bash linux.sh` to symlink dotfiles. Use `bash linux.sh -f` to force re-link.

After running, create machine-local shell config files as needed:

- `~/.zshenv.local` - machine-specific env (NVM, brew, etc.)
- `~/.zshrc.local` - machine-specific shell config

## Manual Steps

### Global Shortcuts and Hyper key (keymapper)

Caps Lock as Hyper (Ctrl+Alt+Shift+Meta), the Hyper+Space QWERTY/Colemak-DH toggle (Hyper+Escape forces QWERTY), and app launcher shortcuts are managed by [keymapper](https://github.com/houmain/keymapper) via `~/.config/keymapper.conf` (symlinked from `core/keymapper.conf`).

Install keymapper from GitHub releases (RPM):

```bash
sudo dnf install https://github.com/houmain/keymapper/releases/download/5.4.2/keymapper-5.4.2-Linux-x86_64.rpm
sudo systemctl enable --now keymapperd.service
```

The `keymapper` client auto-starts via `/etc/xdg/autostart/keymapper.desktop`.

### Flatpak Aliases

Symlink flatpak apps into `~/.local/bin/` so raise-or-run can launch them:

```bash
ln -s /var/lib/flatpak/exports/bin/io.github.shiftey.Desktop ~/.local/bin/github-desktop
```

### Desktop Theme (Orchid Velvet, KDE Plasma 6)

Low-poly pink→purple theme: panel style, title bars with an orchid glow on the active window,
color scheme, Papirus icons with violet folders, splash, lock screen, per-monitor
wallpapers, KWin blur, and the WezTerm/Neovim backgrounds. Opt-in, since it downloads
Papirus (~30 MB) and restarts plasmashell. The first run also generates the wallpapers and
terminal background, which needs Node.js:

```bash
sudo dnf install nodejs
bash linux/kde/orchid-velvet/install.sh
```

`linux/kde/orchid-velvet/` has three parts:

- `theme/`: the KDE theme itself (panel, title bars, colors, global theme and splash).
  `install.sh` symlinks it into `~/.local/share` and applies it, so a `git pull` updates it.
- `assets/`: images used outside the theme: the wallpapers (desktop, lock and login screens)
  and `terminal-bg.png` (WezTerm and the login splash). They aren't in git: `install.sh`
  generates whatever is missing. Each design has a fixed `seed` in the tools; change it for a
  different layout.
- `tools/`: optional TypeScript scripts that regenerate the art in `theme/` and `assets/`.
  Run them only when you want to change the look: `cd tools && npm install`, then
  `node panel.ts` (or `titlebars.ts`, `terminal-bg.ts`, `wallpapers.ts`). `npm run check` type-checks them.

WezTerm (`core/.wezterm.lua`) and Neovim (`nvim/lua/custom/orchid-velvet.lua`) pick it up
automatically once `~/.local/share/orchid-velvet/` exists.

Manual step (needs your password): set the login screen wallpaper with `kcmshell6 kcm_plasmalogin`,
picking one of the generated wallpapers in `~/.local/share/orchid-velvet/assets/wallpapers/`.
`install.sh` prints which one it suggests when it finishes.

### Packages

Key packages to install:

- `neovim`, `neovide`
- `wezterm`
- `tmux`
- `delta` (git pager)
- `kdotool` (KDE window control)
- `fd-find`, `ripgrep`
- `oh-my-zsh`
- `nvm`
- `keymapper` (global shortcuts — see above)
- `google-chrome-stable` (RPM from Google's repo, not flatpak — provides `google-chrome`)
