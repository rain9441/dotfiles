/**
 * Prints the account's 5-hour and weekly rate-limit usage, from the newest sample across recent ccline sessions:
 *
 *   48% / 21%
 *
 * The limits are account-wide, so any session's newest sample stands for all of them. A window whose reset time
 * has passed shows 0%, and a window the account has no limit for shows "-". A yellow dot follows when either window is above the warning level, and a red dot when
 * either is at or past the critical level. Nothing is printed when no session has a sample yet.
 *
 * Usage:
 *   node quota.ts [--sessions <dir>] [--recent <n>] [--warn-above <pct>] [--critical-at <pct>]
 *
 *   --sessions      ccline's session state folder (default: ~/.claude/ccline/state/sessions)
 *   --recent        How many of the most recently saved sessions to search (default: 8)
 *   --warn-above    Show a yellow dot above this percentage (default: 80)
 *   --critical-at   Show a red dot at or above this percentage (default: 100)
 */

import { readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";

// ─── Domain ──────────────────────────────────────────────────────────────────

/** One rate-limit reading. Times are Unix seconds; usage is a percentage. */
interface Sample {
  t: number;
  h5?: number;
  h5_reset?: number;
  d7?: number;
  d7_reset?: number;
}

interface Thresholds {
  warnAbove: number;
  criticalAt: number;
}

interface Usage {
  fiveHour?: number;
  weekly?: number;
}

const WARNING_DOT = "\u{1F7E1}";
const CRITICAL_DOT = "\u{1F534}";

function isSample(entry: unknown): entry is Sample {
  if (typeof entry !== "object" || entry === null) return false;
  const { h5, d7 } = entry as Record<string, unknown>;
  return typeof h5 === "number" || typeof d7 === "number";
}

/** The last rate-limit reading in one session's sample history, if it has any. */
export function latestSample(samples: unknown[]): Sample | undefined {
  return samples.findLast(isSample);
}

/** The newest reading across sessions. */
export function newest(samples: Sample[]): Sample | undefined {
  return samples.reduce<Sample | undefined>((best, sample) => (!best || sample.t > best.t ? sample : best), undefined);
}

/** A window counts as 0% once its reset time has passed; with no reset time, the reading stands. */
export function currentUsage(sample: Sample, nowSeconds: number): Usage {
  const current = (used: number | undefined, resetsAt: number | undefined) =>
    used !== undefined && resetsAt !== undefined && resetsAt <= nowSeconds ? 0 : used;
  return {
    fiveHour: current(sample.h5, sample.h5_reset),
    weekly: current(sample.d7, sample.d7_reset),
  };
}

export function format(usage: Usage, { warnAbove, criticalAt }: Thresholds): string {
  const worst = Math.max(usage.fiveHour ?? 0, usage.weekly ?? 0);
  const dot = worst >= criticalAt ? ` ${CRITICAL_DOT}` : worst > warnAbove ? ` ${WARNING_DOT}` : "";
  const percent = (used: number | undefined) => (used === undefined ? "-" : `${used.toFixed(0)}%`);
  return `${percent(usage.fiveHour)} / ${percent(usage.weekly)}${dot}`;
}

// ─── I/O ─────────────────────────────────────────────────────────────────────

interface Options extends Thresholds {
  sessionsDir: string;
  recent: number;
}

function readOptions(): Options {
  const { values } = parseArgs({
    options: {
      sessions: { type: "string", default: join(homedir(), ".claude", "ccline", "state", "sessions") },
      recent: { type: "string", default: "8" },
      "warn-above": { type: "string", default: "80" },
      "critical-at": { type: "string", default: "100" },
    },
  });
  return {
    sessionsDir: values.sessions,
    recent: Number(values.recent),
    warnAbove: Number(values["warn-above"]),
    criticalAt: Number(values["critical-at"]),
  };
}

/** Paths of the most recently saved session files, newest first. A missing folder means no sessions. */
async function recentSessionFiles(sessionsDir: string, count: number): Promise<string[]> {
  const names = await readdir(sessionsDir).catch(() => []);
  const files = await Promise.all(
    names
      .filter((name) => name.endsWith(".json"))
      .map(async (name) => {
        const path = join(sessionsDir, name);
        const modified = await stat(path).then((info) => info.mtimeMs, () => 0);
        return { path, modified };
      }),
  );
  return files
    .sort((a, b) => b.modified - a.modified)
    .slice(0, count)
    .map(({ path }) => path);
}

/** A session's sample history. A file that is unreadable or half-written counts as empty. */
async function readSamples(path: string): Promise<unknown[]> {
  try {
    const { samples } = JSON.parse(await readFile(path, "utf8"));
    return Array.isArray(samples) ? samples : [];
  } catch {
    return [];
  }
}

async function main(): Promise<void> {
  const options = readOptions();
  const paths = await recentSessionFiles(options.sessionsDir, options.recent);
  const histories = await Promise.all(paths.map(readSamples));
  const sample = newest(histories.map(latestSample).filter((found) => found !== undefined));
  if (!sample) return;

  console.log(format(currentUsage(sample, Date.now() / 1000), options));
}

if (import.meta.main) await main();
