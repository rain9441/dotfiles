/**
 * GitHub pull requests for the winter-workspace dashboard: a PR badge per worktree, and a key to open it.
 *
 * The dashboard runs this once per request, with the request (JSON) on stdin; its `kind` and `id` pick the handler.
 *
 * Observation `pr` (worktree cells and environment detail; spans and the tone each is drawn in):
 *
 *   !3405            the PR number, toned by the PR's state: success open, muted draft, accent merged, error closed
 *   ○ / ✓ / ✗        review: still required (warning) / approved (success) / changes requested (error)
 *                    (no mark when the repo requires no review and nobody has given one)
 *   draft            the PR is a draft (muted)
 *   ready            GitHub would let you merge it now (success)
 *   conflicts        not mergeable: conflicts with the base branch (error)
 *   ci failed        the head commit's checks failed (error)
 *   ci running       the head commit's checks have not finished (warning)
 *   behind           the base branch must be merged in first (warning)
 *   blocked          review is not what is holding it, but a branch-protection rule still blocks the merge (warning)
 *   merged / closed  the branch's most recent PR is no longer open (accent / error)
 *    ?               GitHub could not be asked (offline, `gh` missing or logged out); the last known status is shown
 *
 * When GitHub cannot be asked and nothing is known yet, the item is an `error`: the dashboard shows its own `!` mark,
 * and environment detail shows why. A worktree with no PR shows nothing.
 *
 * Action `open-pr` (key `p`, worktree or standalone repository): open the checkout's PR in the browser, or the repo's
 * pull-request list when its branch has none. With WINTER_GITHUB_DRY_RUN=1 it prints the URL instead of opening it.
 *
 * A PR is matched on the branch a worktree *pushes to* (its upstream), never the local branch name: winter's env
 * branches are called `alpha`, `beta`, … and track a differently named remote branch. A worktree tracking its repo's
 * main branch, or tracking nothing, has no PR of its own and is skipped without asking GitHub.
 *
 * One `gh api graphql` call per repository covers every checked-out branch of it, across all environments; the repos
 * are asked in parallel. Answers are kept under ${XDG_CACHE_HOME:-~/.cache}/winter-github-plugin/: an answer (or a
 * failure) younger than FRESH_MS is reused without asking again, and the last answer is what a failed lookup shows.
 */

import { execFile, spawn } from "node:child_process";
import { mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// Below the dashboard's 30s refresh, so each automatic refresh asks once, while the observations of one refresh
// (overview chunks, environment detail) share one answer.
const FRESH_MS = 20_000;
// An action and an observation batch each have 10 seconds from spawn before the dashboard kills the program. Every
// child process is given only what is left of DEADLINE_MS, so a hung `git` or `gh` is abandoned early enough to still
// answer with the failure and the last known status.
const DEADLINE_MS = 8_500;
const MIN_TIMEOUT_MS = 250;

function timeLeft(): number {
  return Math.max(MIN_TIMEOUT_MS, Math.floor(DEADLINE_MS - process.uptime() * 1000));
}

type Tone = "normal" | "muted" | "accent" | "success" | "warning" | "error";

interface Span {
  text: string;
  tone: Tone;
}

interface PullRequest {
  number: number;
  url: string;
  state: string; // OPEN | MERGED | CLOSED
  draft: boolean;
  review: string | null; // REVIEW_REQUIRED | APPROVED | CHANGES_REQUESTED
  mergeable: string; // MERGEABLE | CONFLICTING | UNKNOWN
  mergeState: string; // CLEAN | BLOCKED | BEHIND | DIRTY | UNSTABLE | HAS_HOOKS | DRAFT | UNKNOWN
  checks: string | null; // SUCCESS | PENDING | EXPECTED | FAILURE | ERROR
}

/** What is known about one repository's PRs, keyed by remote branch; `null` means the branch has no PR. */
interface RepoCache {
  askedAt: number | null;
  failedAt: number | null;
  failure: string | null;
  prs: Record<string, PullRequest | null>;
}

interface Slug {
  owner: string;
  name: string;
}

interface Repository {
  name: string;
  path: string;
  main_branch: string;
  upstream?: string | null;
}

interface Selection {
  scope: string;
  repository?: Repository;
}

interface ObserveItem {
  ref: string;
  selection: Selection;
}

interface Request {
  version: number;
  kind: string;
  id: string;
  workspace: { root: string; main_branch: string };
  selection?: Selection;
  items?: ObserveItem[];
}

// --------------------------------------------------------------------------- //
// Rendering                                                                   //
// --------------------------------------------------------------------------- //

function badge(pr: PullRequest, failed: boolean): Span[] {
  const spans: Span[] = [{ text: `!${pr.number}`, tone: stateTone(pr) }];
  for (const note of notes(pr)) spans.push({ text: ` ${note.text}`, tone: note.tone });
  if (failed) spans.push({ text: " ?", tone: "muted" });
  return spans;
}

function stateTone(pr: PullRequest): Tone {
  if (pr.state === "MERGED") return "accent";
  if (pr.state === "CLOSED") return "error";
  return pr.draft ? "muted" : "success";
}

function notes(pr: PullRequest): Span[] {
  if (pr.state !== "OPEN") return [{ text: pr.state.toLowerCase(), tone: stateTone(pr) }];

  const out: Span[] = [];
  if (pr.draft) out.push({ text: "draft", tone: "muted" });
  else if (pr.review === "APPROVED") out.push({ text: "✓", tone: "success" });
  else if (pr.review === "CHANGES_REQUESTED") out.push({ text: "✗", tone: "error" });
  else if (pr.review === "REVIEW_REQUIRED") out.push({ text: "○", tone: "warning" });

  if (pr.mergeable === "CONFLICTING" || pr.mergeState === "DIRTY") out.push({ text: "conflicts", tone: "error" });
  else if (pr.checks === "FAILURE" || pr.checks === "ERROR") out.push({ text: "ci failed", tone: "error" });
  else if (pr.checks === "PENDING" || pr.checks === "EXPECTED") out.push({ text: "ci running", tone: "warning" });
  else if (pr.mergeState === "BEHIND") out.push({ text: "behind", tone: "warning" });
  else if (pr.draft) {
    // A draft is never ready to merge; its draft note already says so.
  } else if (["CLEAN", "HAS_HOOKS", "UNSTABLE"].includes(pr.mergeState)) out.push({ text: "ready", tone: "success" });
  else if (pr.mergeState === "BLOCKED" && pr.review !== "REVIEW_REQUIRED" && pr.review !== "CHANGES_REQUESTED") {
    // A pending or rejected review already has a mark that says what is blocking it.
    out.push({ text: "blocked", tone: "warning" });
  }
  return out;
}

// --------------------------------------------------------------------------- //
// Processes                                                                   //
// --------------------------------------------------------------------------- //

interface Ran {
  ok: boolean;
  stdout: string;
  stderr: string;
}

function run(file: string, args: string[], timeout: number, env?: Record<string, string | undefined>): Promise<Ran> {
  return new Promise((resolve) => {
    const child = execFile(
      file,
      args,
      { timeout, maxBuffer: 16 * 1024 * 1024, env: env ?? process.env, encoding: "utf8" },
      (error, stdout, stderr) => {
        let message = stderr.trim();
        if (error?.killed) message = `timed out after ${(timeout / 1000).toFixed(1)}s`;
        else if (error && !message) message = error.message;
        resolve({ ok: !error, stdout, stderr: message });
      },
    );
    child.stdin?.end();
  });
}

async function git(path: string, ...args: string[]): Promise<string | null> {
  const result = await run("git", ["-C", path, ...args], timeLeft());
  return result.ok ? result.stdout.trim() : null;
}

function canonical(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

// --------------------------------------------------------------------------- //
// git                                                                         //
// --------------------------------------------------------------------------- //

interface Upstream {
  remote: string;
  branch: string;
}

/** Every local branch of a repository's shared ref store: its upstream, and the worktree it is checked out in. */
interface RefListing {
  byWorktree: Map<string, Upstream | null>;
  checkedOut: Upstream[];
}

async function listRefs(path: string): Promise<RefListing | null> {
  const out = await git(
    path,
    "for-each-ref",
    "refs/heads",
    "--format=%(upstream:remotename)%09%(upstream:remoteref)%09%(worktreepath)",
  );
  if (out === null) return null;
  const listing: RefListing = { byWorktree: new Map(), checkedOut: [] };
  for (const line of out.split("\n")) {
    const [remote = "", ref = "", worktree = ""] = line.split("\t");
    if (!worktree) continue;
    const upstream = remote && ref ? { remote, branch: ref.replace(/^refs\/heads\//, "") } : null;
    listing.byWorktree.set(canonical(worktree), upstream);
    if (upstream) listing.checkedOut.push(upstream);
  }
  return listing;
}

/** The checkout's configured upstream, whether or not that ref has ever been fetched; null on a detached head. */
async function currentUpstream(path: string): Promise<Upstream | null> {
  const head = await git(path, "symbolic-ref", "--quiet", "HEAD");
  if (!head) return null;
  const out = await git(path, "for-each-ref", head, "--format=%(upstream:remotename)%09%(upstream:remoteref)");
  const [remote = "", ref = ""] = (out ?? "").split("\t");
  return remote && ref ? { remote, branch: ref.replace(/^refs\/heads\//, "") } : null;
}

const GITHUB_REMOTE =
  /^(?:[\w+.-]+:\/\/)?(?:[^@/]+@)?(?:ssh\.)?github\.com(?::\d+)?[:/]+(?<owner>[^/]+)\/(?<name>[^/]+?)(?:\.git)?\/?$/i;

async function githubSlug(path: string, remote: string): Promise<Slug | null> {
  const url = await git(path, "remote", "get-url", remote);
  const match = GITHUB_REMOTE.exec(url ?? "");
  return match?.groups ? { owner: match.groups.owner, name: match.groups.name } : null;
}

// --------------------------------------------------------------------------- //
// GitHub                                                                      //
// --------------------------------------------------------------------------- //

// Asked for on its own, the rollup `state` can be stale (SUCCESS while a job still runs); selecting `contexts`
// alongside it makes GitHub compute it afresh.
const PR_FIELDS = `
fragment pr on PullRequest {
  number url state isDraft isCrossRepository reviewDecision mergeable mergeStateStatus
  commits(last: 1) { nodes { commit { statusCheckRollup { state contexts(first: 1) { totalCount } } } } }
}`;

type FetchResult = { ok: true; prs: Record<string, PullRequest | null> } | { ok: false; error: string };

/** The PR for each branch: the open one, else the most recent, else null. */
async function fetchPrs(slug: Slug, branches: string[]): Promise<FetchResult> {
  if (branches.length === 0) return { ok: true, prs: {} };
  const lookups = branches
    .map(
      (branch, i) =>
        `b${i}: pullRequests(headRefName: ${JSON.stringify(branch)}, first: 10,` +
        " orderBy: {field: CREATED_AT, direction: DESC}) { nodes { ...pr } }",
    )
    .join("\n");
  const query =
    `query { repository(owner: ${JSON.stringify(slug.owner)}, name: ${JSON.stringify(slug.name)}) { ${lookups} } }` +
    PR_FIELDS;
  const env = { ...process.env, GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1", NO_COLOR: "1" };
  const result = await run("gh", ["api", "graphql", "-f", `query=${query}`], timeLeft(), env);
  if (!result.ok) return { ok: false, error: result.stderr || "gh failed" };
  try {
    const repository = JSON.parse(result.stdout).data.repository;
    const prs: Record<string, PullRequest | null> = {};
    branches.forEach((branch, i) => {
      prs[branch] = pick(repository[`b${i}`].nodes);
    });
    return { ok: true, prs };
  } catch (error) {
    return { ok: false, error: `unexpected answer from GitHub: ${String(error)}` };
  }
}

interface PrNode {
  number: number;
  url: string;
  state: string;
  isDraft: boolean;
  isCrossRepository: boolean;
  reviewDecision: string | null;
  mergeable: string;
  mergeStateStatus: string;
  commits: { nodes: { commit: { statusCheckRollup: { state: string } | null } }[] };
}

function pick(nodes: PrNode[]): PullRequest | null {
  // A fork's PR can share our branch name without being ours.
  const own = nodes.filter((node) => !node.isCrossRepository);
  const node = own.find((n) => n.state === "OPEN") ?? own[0];
  if (!node) return null;
  const commit = node.commits.nodes[0]?.commit;
  return {
    number: node.number,
    url: node.url,
    state: node.state,
    draft: node.isDraft,
    review: node.reviewDecision ?? null,
    mergeable: node.mergeable,
    mergeState: node.mergeStateStatus,
    checks: commit?.statusCheckRollup?.state ?? null,
  };
}

// --------------------------------------------------------------------------- //
// Cache                                                                       //
// --------------------------------------------------------------------------- //

function cacheDir(): string {
  const base = process.env.XDG_CACHE_HOME || join(homedir(), ".cache");
  return join(base, "winter-github-plugin");
}

function cacheFile(slug: Slug): string {
  const safe = (part: string) => part.toLowerCase().replace(/[^a-z0-9._-]/g, "_");
  return join(cacheDir(), `${safe(slug.owner)}__${safe(slug.name)}.json`);
}

function readCache(slug: Slug): RepoCache {
  try {
    const cached = JSON.parse(readFileSync(cacheFile(slug), "utf8"));
    return { askedAt: null, failedAt: null, failure: null, prs: {}, ...cached };
  } catch {
    return { askedAt: null, failedAt: null, failure: null, prs: {} };
  }
}

function writeCache(slug: Slug, cache: RepoCache): void {
  try {
    mkdirSync(cacheDir(), { recursive: true });
    const file = cacheFile(slug);
    const temporary = `${file}.${process.pid}.tmp`;
    writeFileSync(temporary, JSON.stringify(cache));
    renameSync(temporary, file);
  } catch {
    // A cache that cannot be written only costs a lookup next time.
  }
}

/** The repo's PRs for `branches`, asking GitHub unless a fresh answer (or a fresh failure) is already cached. */
async function lookup(slug: Slug, branches: string[], wanted: string[]): Promise<RepoCache> {
  const cache = readCache(slug);
  const now = Date.now();
  const fresh = (at: number | null) => at !== null && now - at < FRESH_MS;
  const failedLast = cache.failedAt !== null && (cache.askedAt === null || cache.failedAt > cache.askedAt);
  if (failedLast ? fresh(cache.failedAt) : fresh(cache.askedAt) && wanted.every((b) => b in cache.prs)) return cache;

  const result = await fetchPrs(slug, branches);
  const updated: RepoCache = result.ok
    ? { askedAt: now, failedAt: null, failure: null, prs: result.prs }
    : { ...cache, failedAt: now, failure: result.error };
  writeCache(slug, updated);
  return updated;
}

// --------------------------------------------------------------------------- //
// Observation                                                                 //
// --------------------------------------------------------------------------- //

type Outcome = { ref: string; spans: Span[] } | { ref: string; empty: true } | { ref: string; error: string };

interface Pending {
  ref: string;
  branch: string;
}

interface RepoGroup {
  slug: Slug;
  checkedOut: Set<string>;
  pending: Pending[];
}

async function observe(request: Request): Promise<Outcome[]> {
  const items = request.items ?? [];
  const outcomes = new Map<string, Outcome>();
  const listings: RefListing[] = [];
  const groups = new Map<string, RepoGroup>();

  // Sequential, so one ref listing serves every worktree of a repository.
  for (const item of items) {
    const repository = item.selection.repository;
    if (item.selection.scope !== "worktree" || !repository) {
      outcomes.set(item.ref, { ref: item.ref, empty: true });
      continue;
    }
    const path = canonical(repository.path);
    let listing = listings.find((l) => l.byWorktree.has(path));
    if (!listing) {
      const listed = await listRefs(repository.path);
      if (listed === null) {
        outcomes.set(item.ref, { ref: item.ref, error: "git could not read the worktree" });
        continue;
      }
      listings.push(listed);
      listing = listed;
    }
    const upstream = listing.byWorktree.get(path) ?? null;
    if (upstream === null || upstream.branch === repository.main_branch) {
      outcomes.set(item.ref, { ref: item.ref, empty: true });
      continue;
    }
    const slug = await githubSlug(repository.path, upstream.remote);
    if (slug === null) {
      outcomes.set(item.ref, { ref: item.ref, empty: true });
      continue;
    }
    const key = `${slug.owner}/${slug.name}`.toLowerCase();
    let group = groups.get(key);
    if (!group) {
      group = { slug, checkedOut: new Set(), pending: [] };
      groups.set(key, group);
    }
    for (const other of listing.checkedOut) {
      if (other.remote === upstream.remote && other.branch !== repository.main_branch) group.checkedOut.add(other.branch);
    }
    group.checkedOut.add(upstream.branch);
    group.pending.push({ ref: item.ref, branch: upstream.branch });
  }

  await Promise.all(
    [...groups.values()].map(async (group) => {
      const wanted = group.pending.map((p) => p.branch);
      const cache = await lookup(group.slug, [...group.checkedOut].sort(), wanted);
      const failed = cache.failedAt !== null && (cache.askedAt === null || cache.failedAt > cache.askedAt);
      for (const { ref, branch } of group.pending) {
        const pr = cache.prs[branch];
        if (pr) outcomes.set(ref, { ref, spans: badge(pr, failed) });
        // A branch last known to have no PR stays blank; only one nothing is known about is an error.
        else if (failed && !(branch in cache.prs)) {
          outcomes.set(ref, { ref, error: `GitHub could not be asked: ${cache.failure ?? "unknown"}` });
        }
        else outcomes.set(ref, { ref, empty: true });
      }
    }),
  );

  return items.map((item) => outcomes.get(item.ref) ?? { ref: item.ref, error: "not observed" });
}

// --------------------------------------------------------------------------- //
// Action                                                                      //
// --------------------------------------------------------------------------- //

/**
 * Whether the checkout tracks its repo's main branch. A standalone repository without a `main_branch` of its own is
 * sent the workspace's, so the remote's default branch counts too.
 */
async function isMainBranch(repository: Repository, upstream: Upstream): Promise<boolean> {
  if (upstream.branch === repository.main_branch) return true;
  const head = await git(repository.path, "symbolic-ref", "--quiet", `refs/remotes/${upstream.remote}/HEAD`);
  return head === `refs/remotes/${upstream.remote}/${upstream.branch}`;
}

/** The checkout's PR, else its repo's PR list; null when the remote is not on GitHub. */
async function prUrl(repository: Repository): Promise<string | null> {
  const upstream = await currentUpstream(repository.path);
  const slug = await githubSlug(repository.path, upstream?.remote ?? "origin");
  if (slug === null) return null;
  if (upstream !== null && !(await isMainBranch(repository, upstream))) {
    const known = readCache(slug).prs[upstream.branch] ?? null;
    if (known?.state === "OPEN") return known.url;
    // Ask again rather than trust a cached "no PR": it may have been opened seconds ago.
    const result = await fetchPrs(slug, [upstream.branch]);
    const pr = result.ok ? result.prs[upstream.branch] : known;
    if (pr) return pr.url;
  }
  return `https://github.com/${slug.owner}/${slug.name}/pulls`;
}

function openInBrowser(url: string): void {
  const opener = process.platform === "darwin" ? "open" : "xdg-open";
  const child = spawn(opener, [url], { detached: true, stdio: "ignore" });
  child.on("error", () => {});
  child.unref();
}

async function act(request: Request): Promise<number> {
  const repository = request.selection?.repository;
  if (!repository) {
    process.stderr.write("the selection names no repository\n");
    return 2;
  }
  const url = await prUrl(repository);
  if (url === null) {
    process.stderr.write(`${repository.name} has no GitHub remote\n`);
    return 1;
  }
  if (process.env.WINTER_GITHUB_DRY_RUN === "1") process.stdout.write(`${url}\n`);
  else openInBrowser(url);
  return 0;
}

// --------------------------------------------------------------------------- //
// Entry point                                                                 //
// --------------------------------------------------------------------------- //

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

async function main(): Promise<number> {
  let request: Request;
  try {
    request = JSON.parse(await readStdin());
  } catch (error) {
    process.stderr.write(`the request is not JSON: ${String(error)}\n`);
    return 2;
  }
  if (request.version === 1 && request.kind === "observe" && request.id === "pr") {
    process.stdout.write(`${JSON.stringify({ items: await observe(request) })}\n`);
    return 0;
  }
  if (request.version === 1 && request.kind === "action" && request.id === "open-pr") return act(request);
  process.stderr.write(`unsupported request: ${request.version}/${request.kind}/${request.id}\n`);
  return 2;
}

process.exitCode = await main();
