"""Neovim actions for the winter-workspace dashboard: open a checkout and run CodeDiff.

The dashboard runs this once per keypress with the action request (JSON) on stdin; the action's id selects the
handler. It has 10 seconds, so every window it opens is a detached process that outlives it.

Actions:
  open                      cd a running Neovim into the selection (winter.nvim session restore), else spawn Neovide
                            (also standalone, <workspace>)
  codediff-main             CodeDiff vs origin/<main_branch>                                    (also standalone, <workspace>)
  codediff-head1            CodeDiff vs HEAD~1                                                  (also standalone, <workspace>)
  codediff-uncommitted      CodeDiff of the working tree                                        (also standalone, <workspace>)
  codediff-sibling          CodeDiff vs the closest sibling environment's branch
  codediff-upstream         CodeDiff of the commits the upstream gained since HEAD diverged     (also standalone, <workspace>)
  codediff-env-main         one multi-repo CodeDiff of the environment, merge-base with origin/main..HEAD
  codediff-env-master       the same against origin/master
  codediff-env-uncommitted  one multi-repo CodeDiff of every worktree's working tree

Actions marked "<workspace>" also run on the workspace root's own repository. The dashboard falls back to the workspace
scope wherever nothing more specific is focused, so on an environment label or a product/harness label they act on the
workspace root too.

A no-op (nothing to diff, no upstream) is reported in Neovim and exits 0. A malformed request exits nonzero, so the
dashboard records the failure.
"""

from __future__ import annotations

import json
import os
import socket
import subprocess
import sys
from pathlib import Path

GREEK_LETTERS = [
    "alpha", "beta", "gamma", "delta", "epsilon", "zeta", "eta", "theta",
    "iota", "kappa", "lambda", "mu", "nu", "xi", "omicron", "pi",
    "rho", "sigma", "tau", "upsilon", "phi", "chi", "psi", "omega",
]

DEVNULL = subprocess.DEVNULL

# How to bring an existing Neovide window forward, keyed by the socket root it was found under.
RAISE_KDE = ["kdotool", "search", "Neovide", "windowactivate", "%1"]
RAISE_MAC = ["open", "-a", "Neovide"]


# --------------------------------------------------------------------------- #
# Process helpers                                                              #
# --------------------------------------------------------------------------- #


def spawn(args: list[str]) -> None:
    """Start a program that outlives this one: its own session, no inherited output."""
    try:
        subprocess.Popen(args, stdin=DEVNULL, stdout=DEVNULL, stderr=DEVNULL, start_new_session=True)
    except OSError:
        pass


def git(repo: str, *args: str) -> str | None:
    try:
        out = subprocess.run(
            ["git", "-C", repo, *args], stdin=DEVNULL, capture_output=True, timeout=5, check=True
        )
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired, OSError):
        return None
    return out.stdout.decode().strip()


def count(repo: str, rev_range: str) -> int | None:
    out = git(repo, "rev-list", "--count", rev_range)
    try:
        return int(out) if out is not None else None
    except ValueError:
        return None


def lua_quote(s: str) -> str:
    return "'" + s.replace("\\", "\\\\").replace("'", "\\'") + "'"


def vim_quote(s: str) -> str:
    return "'" + s.replace("'", "''") + "'"


# --------------------------------------------------------------------------- #
# Neovim server discovery and control                                          #
# --------------------------------------------------------------------------- #


def socket_is_live(path: str) -> bool:
    s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    s.settimeout(0.2)
    try:
        s.connect(path)
        return True
    except OSError:
        return False
    finally:
        s.close()


def probe_socket(path: str) -> str | None:
    """Classify the nvim on `path`: "neovide", "ui" (a UI is attached), or None (headless or unreachable)."""
    try:
        result = subprocess.run(
            ["nvim", "--server", path, "--remote-expr", "exists('g:neovide') . (!empty(nvim_list_uis()))"],
            stdin=DEVNULL, capture_output=True, timeout=2,
        )
    except (OSError, subprocess.TimeoutExpired):
        return None
    out = result.stdout.strip()
    if out[:1] == b"1":
        return "neovide"
    if out[1:2] == b"1":
        return "ui"
    return None


def find_nvim() -> tuple[str, list[str]] | None:
    """The newest Neovide server, else the newest nvim with a UI attached; with how to raise its window.

    Linux keeps the socket at the top of $XDG_RUNTIME_DIR (globbed flat: FUSE mounts live there too); macOS nests it
    under $TMPDIR/nvim.<user>/. Headless nvims, such as test runners, never win.
    """
    roots: list[tuple[Path, list[str], bool]] = []
    xdg = os.environ.get("XDG_RUNTIME_DIR")
    if xdg:
        roots.append((Path(xdg), RAISE_KDE, False))
    tmpdir = os.environ.get("TMPDIR") or "/tmp"
    roots.append((Path(tmpdir) / f"nvim.{os.environ.get('USER', '')}", RAISE_MAC, True))

    sockets: list[tuple[Path, list[str], float]] = []
    for root, raise_cmd, recursive in roots:
        if not root.exists():
            continue
        try:
            found = list(root.rglob("nvim.*") if recursive else root.glob("nvim.*"))
        except OSError:
            continue
        for sock in found:
            try:
                sockets.append((sock, raise_cmd, sock.stat().st_mtime))
            except OSError:
                continue
    sockets.sort(key=lambda entry: entry[2], reverse=True)

    ui_fallback: tuple[str, list[str]] | None = None
    for sock, raise_cmd, _mtime in sockets:
        if not sock.is_socket() or not socket_is_live(str(sock)):
            continue
        kind = probe_socket(str(sock))
        if kind == "neovide":
            return str(sock), raise_cmd
        if kind == "ui" and ui_fallback is None:
            ui_fallback = (str(sock), raise_cmd)
    return ui_fallback


def remote_send(keys: str, fallback: list[str]) -> None:
    """Send keys to the running Neovim and raise it; spawn Neovide with `fallback` args when none answers."""
    found = find_nvim()
    if found is not None:
        sock, raise_cmd = found
        try:
            subprocess.run(
                ["nvim", "--server", sock, "--remote-send", keys],
                stdin=DEVNULL, stdout=DEVNULL, stderr=DEVNULL, timeout=5,
            )
        except (OSError, subprocess.TimeoutExpired):
            pass
        else:
            spawn(raise_cmd)
            return
    spawn(["neovide", "--", *fallback])


def echo(message: str | None) -> tuple[str, list[str]]:
    """The remote keys and the Neovide args that echo `message`."""
    if not message:
        return "", []
    return f":echom {vim_quote(message)}<CR>", ["-c", f"echom {vim_quote(message)}"]


def warn(message: str) -> None:
    text = f"echohl WarningMsg | echom {vim_quote(message)} | echohl None"
    remote_send(f"<C-\\><C-n>:{text}<CR>", ["-c", f"autocmd VimEnter * ++once {text}"])


# --------------------------------------------------------------------------- #
# Launchers                                                                    #
# --------------------------------------------------------------------------- #


def open_in_nvim(path: str, label: str) -> None:
    switch = f"require('winter').switch_to({lua_quote(path)}, {lua_quote(label)})"
    remote_send(f"<C-\\><C-n>:lua {switch}<CR>", ["-c", f"lua {switch}"])


def codediff(repo: str, arg: str, notify: str | None = None) -> None:
    """Run `:CodeDiff <arg>` rooted at `repo`.

    CodeDiff resolves the git root from getcwd() and opens its tab asynchronously, so a temporary tab carries the tcd
    and a one-shot TabNew autocmd closes it and re-applies the tcd once CodeDiff's own tab appears.
    """
    remote_echo, neovide_echo = echo(notify)
    keys = (
        "<C-\\><C-n>"
        f":tabnew | tcd {repo}<CR>"
        f":autocmd TabNew * ++once exe tabpagenr()-1 .. 'tabclose' | tcd {repo}<CR>"
        f":CodeDiff {arg}<CR>"
        f"{remote_echo}"
    )
    remote_send(keys, ["--cmd", f"cd {repo}", "-c", "autocmd TabNew * ++once 1tabclose", "-c", f"CodeDiff {arg}",
                       *neovide_echo])


def codediff_lua(lua: str, notify: str | None) -> None:
    remote_echo, neovide_echo = echo(notify)
    remote_send(f"<C-\\><C-n>:lua {lua}<CR>{remote_echo}",
                ["-c", "autocmd TabNew * ++once 1tabclose", "-c", f"lua {lua}", *neovide_echo])


# --------------------------------------------------------------------------- #
# Actions                                                                      #
# --------------------------------------------------------------------------- #


def selected_repo(req: dict) -> dict:
    """The repository the action runs on. At the workspace scope (the `<workspace>` row) that is the workspace root
    itself, which the request names only by `root` and `main_branch`."""
    sel = req["selection"]
    if sel["scope"] == "workspace":
        ws = req["workspace"]
        return {"name": Path(ws["root"]).name, "path": ws["root"], "main_branch": ws["main_branch"]}
    return sel["repository"]


def act_open(req: dict) -> None:
    sel, repo = req["selection"], selected_repo(req)
    label = f"{sel['environment']['name']}/{repo['name']}" if sel["scope"] == "worktree" else repo["name"]
    open_in_nvim(repo["path"], label)


def act_codediff_main(req: dict) -> None:
    repo = selected_repo(req)
    codediff(repo["path"], f"origin/{repo['main_branch']}...")


def act_codediff_head1(req: dict) -> None:
    codediff(selected_repo(req)["path"], "HEAD~1...")


def act_codediff_uncommitted(req: dict) -> None:
    codediff(selected_repo(req)["path"], "")


def act_codediff_upstream(req: dict) -> None:
    repo = selected_repo(req)
    path = repo["path"]
    # A worktree's request carries its upstream; a standalone repository's or the workspace root's does not.
    upstream = repo["upstream"] if "upstream" in repo else git(path, "rev-parse", "--abbrev-ref", "@{u}")
    if not upstream:
        warn(f"No upstream tracking branch configured for {repo['name']}")
        return
    behind = count(path, f"HEAD..{upstream}") or 0
    if behind == 0:
        warn(f"Already up to date with {upstream} — nothing new to review")
        return
    codediff(path, "HEAD...@{u}", f"Reviewing {behind} new commit(s) on {upstream}")


def act_codediff_sibling(req: dict) -> None:
    """Diff against the sibling env branch closest to HEAD: the nearest strict ancestor, else the smallest
    symmetric difference."""
    sel = req["selection"]
    path, name, current = sel["repository"]["path"], sel["repository"]["name"], sel["environment"]["name"]
    root = Path(req["workspace"]["root"])

    best_ancestor: tuple[int, str] | None = None
    best_any: tuple[int, str] | None = None
    for sibling in GREEK_LETTERS:
        if sibling == current or not (root / sibling / name).is_dir():
            continue
        if git(path, "rev-parse", "--verify", "--quiet", sibling) is None:
            continue
        ahead, behind = count(path, f"{sibling}..HEAD"), count(path, f"HEAD..{sibling}")
        if ahead is None or behind is None or (ahead == 0 and behind == 0):
            continue
        if behind == 0 and (best_ancestor is None or ahead < best_ancestor[0]):
            best_ancestor = (ahead, sibling)
        if best_any is None or ahead + behind < best_any[0]:
            best_any = (ahead + behind, sibling)

    target = (best_ancestor or best_any or (0, None))[1]
    if target is None:
        warn("No sibling environments with distinct commits found")
        return
    codediff(path, f"{target}...", f"Diffing against sibling environment: {target}")


def env_roots(req: dict) -> list[str]:
    return [wt["path"] for wt in req["selection"]["environment"]["worktrees"]]


def codediff_env(req: dict, branch: str) -> None:
    """One multi-repo CodeDiff, each repo from its merge-base with origin/<branch> to HEAD. Committed work only; a
    repo without origin/<branch> is skipped."""
    roots = env_roots(req)
    if not roots:
        warn("No feature-environment worktrees found for multi-repo diff")
        return
    specs, skipped = [], 0
    for root in roots:
        base = git(root, "merge-base", f"origin/{branch}", "HEAD")
        if not base:
            skipped += 1
            continue
        specs.append(f"{{root={lua_quote(root)}, base={lua_quote(base)}, target='HEAD'}}")
    if not specs:
        warn(f"No repos with an origin/{branch} base for multi-repo diff")
        return
    notify = f"Multi-repo diff: {len(specs)} repo(s) vs {branch}"
    if skipped:
        notify += f" ({skipped} skipped — no origin/{branch})"
    codediff_lua(f"require('codediff').diff_repos({{{', '.join(specs)}}})", notify)


def act_codediff_env_uncommitted(req: dict) -> None:
    roots = env_roots(req)
    if not roots:
        warn("No feature-environment worktrees found for multi-repo diff")
        return
    entries = ", ".join(f"{{root={lua_quote(root)}}}" for root in roots)
    codediff_lua(f"require('codediff').diff_repos_uncommitted({{{entries}}})",
                 f"Multi-repo uncommitted diff: {len(roots)} worktree(s)")


ACTIONS = {
    "open": act_open,
    "codediff-main": act_codediff_main,
    "codediff-head1": act_codediff_head1,
    "codediff-uncommitted": act_codediff_uncommitted,
    "codediff-sibling": act_codediff_sibling,
    "codediff-upstream": act_codediff_upstream,
    "codediff-env-main": lambda req: codediff_env(req, "main"),
    "codediff-env-master": lambda req: codediff_env(req, "master"),
    "codediff-env-uncommitted": act_codediff_env_uncommitted,
}


def main() -> int:
    req = json.load(sys.stdin)
    if req.get("version") != 1 or req.get("kind") != "action" or req.get("id") not in ACTIONS:
        print(f"unsupported request: {req.get('version')}/{req.get('kind')}/{req.get('id')}", file=sys.stderr)
        return 2
    ACTIONS[req["id"]](req)
    return 0


if __name__ == "__main__":
    sys.exit(main())
