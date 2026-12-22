"""Dashboard plugin: GitHub pull requests — a PR badge per worktree, and a key to open it.

Badge (appended to the worktree's status cell):

  !3405            the PR number, in GitHub's own colour for the PR's state: green open, grey draft,
                   purple merged, red closed. It is also a terminal hyperlink to the PR.
  ○ / ✓ / ✗        review: still required / approved / changes requested
                   (no mark when the repo requires no review and nobody has given one)
  ready            GitHub would let you merge it now
  conflicts        not mergeable: conflicts with the base branch
  ci failed        the head commit's checks failed
  ci running       the head commit's checks have not finished
  behind           the base branch must be merged in first
  blocked          approved, but another branch-protection rule still blocks the merge
  !?               GitHub could not be asked (offline, `gh` missing or logged out). A `?` after a
                   badge means the same, with the last known status still shown.

Action:
  p  open the focused worktree's PR in the browser, or a standalone repository's when that panel is
     focused. With no PR for the branch it opens the repo's pull-request list.

A PR is matched on the branch a worktree *pushes to*, never the local branch name: winter's env
branches are called `alpha`, `beta`, … and track a differently named remote branch. A worktree
tracking its repo's main branch has no PR of its own and is skipped without asking GitHub.

One `gh api graphql` call covers every checked-out branch of a repo, across all environments, and at
most one more fetches the checks and reviews of the open PRs that need them. They run on a
background thread, so a refresh shows the last known status and picks up the answer next time; only
a branch never looked up before makes the refresh wait, for at most `FIRST_LOOKUP_WAIT` seconds.
"""

from __future__ import annotations

import dataclasses
import json
import logging
import os
import re
import subprocess
import sys
import threading
import time
import webbrowser
from pathlib import Path
from typing import TYPE_CHECKING

from rich.style import Style
from rich.text import Text

if TYPE_CHECKING:
    from winter_plugin_api import (
        ActionInvocation,
        ActionScope,
        IWinterPlugin,
        IWorktreeRepoStatusView,
        PluginRegistration,
        StandaloneRepoContext,
        TuiAction,
    )
else:
    # winter supplies the seam at runtime; winter_plugin_api is typecheck-only and not importable here.
    from winter_cli.plugins.types import ActionScope, PluginRegistration, StandaloneRepoContext, TuiAction

logger = logging.getLogger(__name__)

# Below the dashboard's 30s poll, so each automatic refresh asks once.
MAX_AGE = 20.0
FIRST_LOOKUP_WAIT = 4.0
GH_TIMEOUT = 15.0
# The follow-up call for checks and reviews: short, because the PRs already fetched wait for it.
DETAILS_TIMEOUT = 5.0
# Rulesets hardly ever change, so they are asked for far less often than the PRs.
RULES_MAX_AGE = 3600.0

# GitHub's Primer palette (dark theme).
GREEN = "#3fb950"
GREY = "#8b949e"
PURPLE = "#a371f7"
RED = "#f85149"
AMBER = "#d29922"

_GITHUB_REMOTE = re.compile(
    r"^(?:[\w+.-]+://)?(?:[^@/]+@)?(?:ssh\.)?github\.com(?::\d+)?[:/]+(?P<owner>[^/]+)/(?P<name>[^/]+?)(?:\.git)?/?$",
    re.IGNORECASE,
)

# Asked for on its own, the rollup `state` can be stale (SUCCESS while a job still runs); selecting
# `contexts` alongside it makes GitHub compute it afresh.
_PR_FIELDS = """
fragment pr on PullRequest {
  number url state isDraft isCrossRepository reviewDecision mergeable mergeStateStatus baseRefName
  commits(last: 1) { nodes { commit { statusCheckRollup { state contexts(first: 1) { totalCount } } } } }
}
"""
_CHECKS = """commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: 100) {
  totalCount
  nodes {
    __typename
    ... on CheckRun {
      databaseId name status conclusion checkSuite { workflowRun { databaseId event workflow { databaseId } } }
    }
    ... on StatusContext { state }
  }
} } } } }"""
_REVIEWS = "latestOpinionatedReviews(first: 50, writersOnly: true) { nodes { state } }"
_RULES = """rules(first: 50) { nodes {
  type parameters { ... on PullRequestParameters { requiredApprovingReviewCount } }
} }"""

# Approvals the rulesets require and when that was asked, keyed by base branch.
Rules = dict[str, tuple[int, float]]


@dataclasses.dataclass(frozen=True)
class PullRequest:
    number: int
    url: str
    state: str  # OPEN | MERGED | CLOSED
    draft: bool
    review: str | None  # REVIEW_REQUIRED | APPROVED | CHANGES_REQUESTED
    mergeable: str  # MERGEABLE | CONFLICTING | UNKNOWN
    merge_state: str  # CLEAN | BLOCKED | BEHIND | DIRTY | UNSTABLE | HAS_HOOKS | DRAFT | UNKNOWN
    checks: str | None  # SUCCESS | PENDING | EXPECTED | FAILURE | ERROR


@dataclasses.dataclass(frozen=True)
class Branch:
    """The remote branch a checkout pushes to."""

    remote: str
    name: str


@dataclasses.dataclass
class RepoPrs:
    """What is known about one repo's PRs, keyed by remote branch; `None` means the branch has no PR."""

    prs: dict[str, PullRequest | None] = dataclasses.field(default_factory=dict)
    rules: Rules = dataclasses.field(default_factory=dict)
    asked_at: float | None = None
    failed: bool = False
    inflight: threading.Thread | None = None


# --------------------------------------------------------------------------- #
# Rendering                                                                   #
# --------------------------------------------------------------------------- #


def render_badge(pr: PullRequest | None, *, failed: bool = False) -> Text | None:
    if pr is None:
        return Text("!?", style=GREY) if failed else None

    badge = Text(f"!{pr.number}", style=Style(color=_state_colour(pr), bold=True, link=pr.url))
    for label, colour in _notes(pr):
        badge.append(f" {label}", style=colour)
    if failed:
        badge.append(" ?", style=GREY)
    return badge


def _state_colour(pr: PullRequest) -> str:
    if pr.state == "MERGED":
        return PURPLE
    if pr.state == "CLOSED":
        return RED
    return GREY if pr.draft else GREEN


def _notes(pr: PullRequest) -> list[tuple[str, str]]:
    if pr.state != "OPEN":
        return [(pr.state.lower(), _state_colour(pr))]

    notes: list[tuple[str, str]] = []
    if pr.draft:
        notes.append(("draft", GREY))
    elif pr.review == "APPROVED":
        notes.append(("✓", GREEN))
    elif pr.review == "CHANGES_REQUESTED":
        notes.append(("✗", RED))
    elif pr.review == "REVIEW_REQUIRED":
        notes.append(("○", AMBER))

    if pr.mergeable == "CONFLICTING" or pr.merge_state == "DIRTY":
        notes.append(("conflicts", RED))
    elif pr.checks in ("FAILURE", "ERROR"):
        notes.append(("ci failed", RED))
    elif pr.checks in ("PENDING", "EXPECTED"):
        notes.append(("ci running", AMBER))
    elif pr.merge_state == "BEHIND":
        notes.append(("behind", AMBER))
    elif pr.draft:
        pass
    elif pr.merge_state in ("CLEAN", "HAS_HOOKS", "UNSTABLE"):
        notes.append(("ready", GREEN))
    elif pr.merge_state == "BLOCKED" and pr.review == "APPROVED":
        # Without an approval the review mark already says what is blocking it.
        notes.append(("blocked", AMBER))
    return notes


# --------------------------------------------------------------------------- #
# git                                                                         #
# --------------------------------------------------------------------------- #


def _git(path: Path, *args: str) -> str | None:
    try:
        result = subprocess.run(
            ["git", "-C", str(path), *args],
            stdin=subprocess.DEVNULL,
            capture_output=True,
            text=True,
            timeout=5,
        )
    except (OSError, subprocess.TimeoutExpired):
        return None
    return result.stdout.strip() if result.returncode == 0 else None


def _parse_tracking(tracking: str | None) -> Branch | None:
    """Split an upstream such as `origin/chore/x`; an upstream that is a local branch has no remote."""
    remote, slash, name = (tracking or "").partition("/")
    return Branch(remote, name) if slash and remote and name else None


def _github_slug(path: Path, remote: str) -> tuple[str, str] | None:
    match = _GITHUB_REMOTE.match(_git(path, "remote", "get-url", remote) or "")
    return (match["owner"], match["name"]) if match else None


def _main_branch(repository: object, path: Path) -> str | None:
    """winter's per-repo `main_branch` (not on the plugin contract), else what origin/HEAD points at."""
    configured = getattr(repository, "main_branch", None)
    if configured:
        return configured
    head = _parse_tracking(_git(path, "symbolic-ref", "--short", "refs/remotes/origin/HEAD"))
    return head.name if head else None


def _current_upstream(path: Path) -> Branch | None:
    """The checkout's configured upstream, whether or not that ref has ever been fetched."""
    head = _git(path, "symbolic-ref", "--quiet", "HEAD")
    if not head:
        return None
    upstream = _git(path, "for-each-ref", head, "--format=%(upstream:remotename)%09%(upstream:remoteref)")
    remote, _, ref = (upstream or "").partition("\t")
    return Branch(remote, ref.removeprefix("refs/heads/")) if remote and ref else None


def _checked_out_branches(path: Path, remote: str) -> set[str]:
    """The remote branch behind every worktree of this repo — every environment shares one ref store."""
    listing = _git(
        path,
        "for-each-ref",
        "refs/heads",
        "--format=%(upstream:remotename)%09%(upstream:remoteref)%09%(worktreepath)",
    )
    branches: set[str] = set()
    for line in (listing or "").splitlines():
        upstream_remote, ref, worktree = (line.split("\t") + ["", ""])[:3]
        if worktree and upstream_remote == remote:
            branches.add(ref.removeprefix("refs/heads/"))
    return branches


# --------------------------------------------------------------------------- #
# GitHub                                                                      #
# --------------------------------------------------------------------------- #


class GitHubError(Exception):
    pass


def _graphql(owner: str, name: str, selection: str, fragments: str = "", timeout: float = GH_TIMEOUT) -> dict:
    """The `repository` object GitHub answers with."""
    query = f"query {{ repository(owner: {json.dumps(owner)}, name: {json.dumps(name)}) {{ {selection} }} }}{fragments}"
    try:
        result = subprocess.run(
            ["gh", "api", "graphql", "-f", f"query={query}"],
            stdin=subprocess.DEVNULL,
            capture_output=True,
            text=True,
            timeout=timeout,
            env={**os.environ, "GH_PROMPT_DISABLED": "1"},
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise GitHubError(str(exc)) from exc
    if result.returncode != 0:
        raise GitHubError(result.stderr.strip() or f"gh exited {result.returncode}")
    return json.loads(result.stdout)["data"]["repository"]


def fetch_prs(
    owner: str, name: str, branches: list[str], rules: Rules | None = None
) -> dict[str, PullRequest | None]:
    """The PR for each branch: the open one, else the most recent, else `None`.

    Without `rules` the checks and review are GitHub's own verdicts; with it, `_add_details` corrects
    them and brings `rules` up to date in place.
    """
    if not branches:
        return {}
    lookups = "\n".join(
        f"b{i}: pullRequests(headRefName: {json.dumps(branch)}, first: 10,"
        " orderBy: {field: CREATED_AT, direction: DESC}) { nodes { ...pr } }"
        for i, branch in enumerate(branches)
    )
    repository = _graphql(owner, name, lookups, _PR_FIELDS)
    nodes = {branch: _pick(repository[f"b{i}"]["nodes"]) for i, branch in enumerate(branches)}
    prs = {branch: _to_pull_request(node) if node else None for branch, node in nodes.items()}
    if rules is None:
        return prs
    bases = {node["number"]: node["baseRefName"] for node in nodes.values() if node}
    try:
        return _add_details(owner, name, prs, bases, rules)
    except (GitHubError, ValueError, KeyError, IndexError, TypeError) as exc:
        logger.debug("pull request details lookup failed for %s/%s: %s", owner, name, exc)
        return prs


def _pick(nodes: list[dict]) -> dict | None:
    # A fork's PR can share our branch name without being ours.
    own = [node for node in nodes if not node["isCrossRepository"]]
    return next((n for n in own if n["state"] == "OPEN"), own[0] if own else None)


def _to_pull_request(node: dict) -> PullRequest:
    commits = node["commits"]["nodes"]
    rollup = commits[0]["commit"]["statusCheckRollup"] if commits else None
    return PullRequest(
        number=node["number"],
        url=node["url"],
        state=node["state"],
        draft=node["isDraft"],
        review=node["reviewDecision"],
        mergeable=node["mergeable"],
        merge_state=node["mergeStateStatus"],
        checks=rollup["state"] if rollup else None,
    )


def _add_details(
    owner: str, name: str, prs: dict[str, PullRequest | None], bases: dict[int, str], rules: Rules
) -> dict[str, PullRequest | None]:
    """Correct the two verdicts GitHub gets wrong for a badge, with one more call covering only the PRs
    that need it:

    - checks: a run cancelled in favour of a newer one still makes the rollup FAILURE (`failed_checks`).
    - review: `reviewDecision` is null while a review only a ruleset requires is missing (`ruleset_review`).
    """
    now = time.monotonic()
    open_prs = [pr for pr in prs.values() if pr and pr.state == "OPEN"]
    failing = {pr.number for pr in open_prs if pr.checks == "FAILURE"}
    undecided = {pr.number for pr in open_prs if not pr.review}
    stale = sorted(
        base for base in {bases[n] for n in undecided} if base not in rules or now - rules[base][1] >= RULES_MAX_AGE
    )
    lookups = [
        *(f"c{n}: pullRequest(number: {n}) {{ {_CHECKS} }}" for n in sorted(failing)),
        *(f"v{n}: pullRequest(number: {n}) {{ {_REVIEWS} }}" for n in sorted(undecided)),
        *(
            f"r{i}: ref(qualifiedName: {json.dumps(f'refs/heads/{base}')}) {{ {_RULES} }}"
            for i, base in enumerate(stale)
        ),
    ]
    if not lookups:
        return prs
    answer = _graphql(owner, name, "\n".join(lookups), timeout=DETAILS_TIMEOUT)
    known = {
        **rules,
        **{base: (_required_approvals(answer[f"r{i}"]), now) for i, base in enumerate(stale)},
    }

    def corrected(pr: PullRequest) -> PullRequest:
        checks, review = pr.checks, pr.review
        if pr.number in failing:
            commits = answer[f"c{pr.number}"]["commits"]["nodes"]
            rollup = commits[0]["commit"]["statusCheckRollup"] if commits else None
            checks = failed_checks(rollup["contexts"] if rollup else None)
        if pr.number in undecided:
            reviews = (answer[f"v{pr.number}"]["latestOpinionatedReviews"] or {}).get("nodes") or []
            review = ruleset_review([r["state"] for r in reviews], known[bases[pr.number]][0])
        return dataclasses.replace(pr, checks=checks, review=review)

    result = {branch: corrected(pr) if pr else None for branch, pr in prs.items()}
    rules.update(known)
    return result


def failed_checks(contexts: dict | None) -> str:
    """What a FAILURE rollup amounts to once superseded cancellations are left out: runs a concurrency
    group cancelled in favour of a newer workflow run (same workflow, event and job) that did not skip
    the job. Every other failure counts."""
    if not contexts or contexts["totalCount"] > len(contexts["nodes"]):
        return "FAILURE"

    def workflow_run(context: dict) -> dict | None:
        return (context.get("checkSuite") or {}).get("workflowRun")

    def superseded(old: dict) -> bool:
        old_run = workflow_run(old)
        if old["conclusion"] != "CANCELLED" or not old_run:
            return False
        return any(
            (run := workflow_run(other)) is not None
            and run["databaseId"] > old_run["databaseId"]
            and run["workflow"]["databaseId"] == old_run["workflow"]["databaseId"]
            and run["event"] == old_run["event"]
            and other["name"] == old["name"]
            and other["conclusion"] != "SKIPPED"
            for other in contexts["nodes"]
        )

    pending = False
    for context in contexts["nodes"]:
        if context["__typename"] == "StatusContext":
            if context["state"] in ("PENDING", "EXPECTED"):
                pending = True
            elif context["state"] != "SUCCESS":
                return "FAILURE"
        elif context["status"] != "COMPLETED":
            pending = True
        elif context["conclusion"] not in ("SUCCESS", "NEUTRAL", "SKIPPED") and not superseded(context):
            return "FAILURE"
    return "PENDING" if pending else "SUCCESS"


def _required_approvals(ref: dict | None) -> int:
    rules = ((ref or {}).get("rules") or {}).get("nodes") or []
    counts = [
        (rule["parameters"] or {}).get("requiredApprovingReviewCount") or 0
        for rule in rules
        if rule["type"] == "PULL_REQUEST"
    ]
    return max(counts, default=0)


def ruleset_review(reviews: list[str], required: int) -> str | None:
    """The `reviewDecision` GitHub leaves out, judged from the approvals the base branch's rulesets require."""
    if "CHANGES_REQUESTED" in reviews:
        return "CHANGES_REQUESTED"
    if required == 0:
        return None
    return "APPROVED" if reviews.count("APPROVED") >= required else "REVIEW_REQUIRED"


class PrCache:
    """Last known PRs per (repo, remote), refreshed on background threads."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._repos: dict[tuple[str, str], RepoPrs] = {}

    def get(self, repo: str, path: Path, branch: Branch, main: str | None) -> tuple[PullRequest | None, bool]:
        """The branch's PR and whether the last attempt to ask GitHub failed."""
        with self._lock:
            entry = self._repos.setdefault((repo, branch.remote), RepoPrs())
            stale = entry.asked_at is None or time.monotonic() - entry.asked_at > MAX_AGE
            unknown = branch.name not in entry.prs
            started = None
            if entry.inflight is None and (stale or (unknown and not entry.failed)):
                started = threading.Thread(
                    target=self._refresh, args=(entry, path, branch, main), name=f"github-prs-{repo}", daemon=True
                )
                entry.inflight = started
                started.start()
        # Only the caller that starts a lookup waits for it, so a hung network costs a refresh one
        # wait per repo rather than one per worktree.
        if started is not None and unknown:
            started.join(FIRST_LOOKUP_WAIT)
        with self._lock:
            return entry.prs.get(branch.name), entry.failed

    def known(self, repo: str, branch: Branch) -> PullRequest | None:
        """The branch's PR if it has already been looked up; never asks GitHub."""
        with self._lock:
            entry = self._repos.get((repo, branch.remote))
            return entry.prs.get(branch.name) if entry else None

    def _refresh(self, entry: RepoPrs, path: Path, branch: Branch, main: str | None) -> None:
        prs: dict[str, PullRequest | None] | None = None
        try:
            slug = _github_slug(path, branch.remote)
            branches = (_checked_out_branches(path, branch.remote) | {branch.name}) - {main}
            prs = fetch_prs(*slug, sorted(branches), entry.rules) if slug else dict.fromkeys(branches)
        except Exception as exc:
            logger.debug("pull request lookup failed for %s: %s", path, exc)
        finally:
            with self._lock:
                if prs is not None:
                    entry.prs = prs
                entry.failed = prs is None
                entry.asked_at = time.monotonic()
                entry.inflight = None


# --------------------------------------------------------------------------- #
# Plugin                                                                      #
# --------------------------------------------------------------------------- #


class GitHubPlugin:
    name = "github"

    def __init__(self) -> None:
        self._cache = PrCache()

    def register(self, config: object) -> PluginRegistration:
        return PluginRegistration(
            worktree_repo_decorators=[self._decorate],
            tui_actions=[
                TuiAction(
                    name="github-pr",
                    scope=[ActionScope.feature_worktree, ActionScope.standalone_repository],
                    key="p",
                    description="Open PR",
                    handler=self._open_pr,
                )
            ],
        )

    def _decorate(self, repo_status: IWorktreeRepoStatusView, repo_path: Path) -> None:
        # `winter ws status --json` runs decorators too but drops worktree badges; only the dashboard
        # loads Textual, so this keeps GitHub out of the one-shot commands.
        if "textual" not in sys.modules:
            return
        # winter has already read the upstream, but it is not on the plugin contract.
        branch = _parse_tracking(getattr(repo_status, "tracking_branch", None))
        if branch is None:
            return
        repository = repo_status.worktree.repository
        main = _main_branch(repository, repo_path)
        if branch.name == main:
            return
        pr, failed = self._cache.get(repository.name, repo_path, branch, main)
        badge = render_badge(pr, failed=failed)
        if badge is not None:
            repo_status.extensions["github-pr"] = badge

    def _open_pr(self, invocation: ActionInvocation) -> None:
        # An exception escaping an action handler takes the whole dashboard down.
        try:
            context = invocation.context
            if isinstance(context, StandaloneRepoContext):
                repository, path = context.repo, context.repo.path
            else:
                repository, path = invocation.worktree.repository, invocation.worktree.path
            url = self._pr_url(repository.name, path, _main_branch(repository, path))
            if url is not None:
                webbrowser.open(url)
        except Exception:
            logger.debug("could not open the pull request", exc_info=True)

    def _pr_url(self, repo: str, path: Path, main: str | None) -> str | None:
        """The checkout's PR, else its repo's PR list; `None` when the remote is not on GitHub."""
        branch = _current_upstream(path)
        if branch is not None and branch.name != main:
            pr = self._cache.known(repo, branch)
            if pr is not None and pr.state == "OPEN":
                return pr.url
        slug = _github_slug(path, branch.remote if branch else "origin")
        if slug is None:
            return None
        if branch is not None and branch.name != main:
            # Ask again rather than trust a cached "no PR": it may have been opened seconds ago.
            try:
                pr = fetch_prs(*slug, [branch.name])[branch.name]
            except GitHubError:
                pr = self._cache.known(repo, branch)
            if pr is not None:
                return pr.url
        return f"https://github.com/{slug[0]}/{slug[1]}/pulls"


def create_plugin() -> IWinterPlugin:
    return GitHubPlugin()
