# winter config

Config and plugins for the winter CLI. `mac.sh` / `linux.sh` symlink `~/.config/winter` to this directory.

Put machine-specific settings and secrets in `config.local.toml` (gitignored). It sits next to `config.toml`.

## Dashboard plugins

There are two plugins, `plugins/nvim` and `plugins/github`. Each one has:

- `winter-plugin.toml`, which lists the plugin's actions and observations.
  - An action is something you trigger with a key, like "open in Neovim". It sets `id`, `title`, `key`, `command`,
    `mode`, and `scopes` (which dashboard rows it shows up on: `worktree`, `standalone`, `workspace`, `environment`).
  - An observation adds extra status text to each worktree row. It sets `id`, `scopes` and `command`.
- A script that does the work. The dashboard runs it with a JSON request on stdin, and the script uses the request's
  `kind` and `id` to decide what to do. Actions get killed after 10 seconds, so anything long-running (like opening a
  window) has to be started as a detached process.

### nvim

Opens worktrees in Neovim and opens CodeDiff views. Runs `nvim.py`, which only uses the Python standard library. The
docstring at the top of `nvim.py` lists the actions.

### github

Runs `github.ts` with plain `node` (Node strips the types, so there's no build step or `package.json`). Needs
[`gh`](https://cli.github.com) installed and logged in.

- Shows a PR badge (e.g. `!3405`) with review and merge status on any worktree that isn't on the repo's main branch.
  The comment at the top of `github.ts` explains the symbols.
- `p` opens the branch's PR in the browser, or the repo's PR list if there isn't one.

Results are cached in `${XDG_CACHE_HOME:-~/.cache}/winter-github-plugin/`.

## Old plugins

`plugins/nvim/plugin.py` and `plugins/github/plugin.py` are the older Python versions of the same two plugins. winter-cli
imports them directly. The dashboard lists them but never runs them.

They're type-checked against [`winter-plugin-api`](https://github.com/paul-gross/winter-plugin-api):

```bash
cd plugins && uv run pyright
```
