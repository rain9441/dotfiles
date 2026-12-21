# winter config

Synced config + plugins for the winter workspace CLI. `~/.config/winter` is symlinked here by `mac.sh` / `linux.sh`.

Machine-local overrides/secrets go in `config.local.toml` (gitignored), next to the shared `config.toml`.

## Dashboard plugins

`plugins/nvim` is a winter TUI dashboard plugin (open in Neovim, CodeDiff, …). It has two files:

- `winter-plugin.toml`: the manifest. Each `[[actions]]` entry declares an action's `id`, `title`, `key`, the
  dashboard `scopes` it applies to (`worktree`, `standalone`, `workspace`, `environment`), the `command` to run and its
  `mode`.
- `nvim.py`: the command every action runs. On each keypress the dashboard runs it with the action request as JSON on
  stdin, and the request's `id` selects the handler. It has 10 seconds to finish, so any Neovim/Neovide window it opens
  is started as a detached process.

It depends only on the Python standard library. The docstring at the top of `nvim.py` lists each action and what it
does.
