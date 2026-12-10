/**
 * Prints one day's Claude spend, from ccusage, split by model family:
 *
 *   $75 · O $73.24 · S $1.42 · H $0.34
 *
 * The total is in whole dollars. Each family adds up the cost of every model whose name contains "opus",
 * "sonnet" or "haiku", and a family whose cost rounds to $0.00 is left out.
 *
 * Usage:
 *   node cost-today.ts [--date YYYYMMDD] [--ccusage <path>] [--online]
 *
 *   --date      Day to report, in local time (default: today)
 *   --ccusage   ccusage executable (default: "ccusage" on PATH)
 *   --online    Fetch current model prices instead of using ccusage's cached prices
 */

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { parseArgs } from "node:util";

// ─── Domain ──────────────────────────────────────────────────────────────────

interface ModelCost {
  modelName: string;
  cost: number;
}

interface DailyReport {
  totalCost: number;
  modelBreakdowns: ModelCost[];
}

interface Family {
  label: string;
  nameFragment: string;
}

interface DaySpend {
  total: number;
  byFamily: { label: string; cost: number }[];
}

const FAMILIES: Family[] = [
  { label: "O", nameFragment: "opus" },
  { label: "S", nameFragment: "sonnet" },
  { label: "H", nameFragment: "haiku" },
];

const SEPARATOR = " · ";

export function summarize(day: DailyReport | undefined): DaySpend {
  if (!day) return { total: 0, byFamily: [] };

  const byFamily = FAMILIES.map(({ label, nameFragment }) => ({
    label,
    cost: day.modelBreakdowns
      .filter((model) => model.modelName.toLowerCase().includes(nameFragment))
      .reduce((sum, model) => sum + model.cost, 0),
  }));

  return { total: day.totalCost, byFamily };
}

export function format(spend: DaySpend): string {
  const total = `$${Math.round(spend.total)}`;
  const families = spend.byFamily
    .map(({ label, cost }) => ({ label, cents: cost.toFixed(2) }))
    .filter(({ cents }) => cents !== "0.00")
    .map(({ label, cents }) => `${label} $${cents}`);

  return [total, ...families].join(SEPARATOR);
}

// ─── I/O ─────────────────────────────────────────────────────────────────────

interface Options {
  date: string;
  ccusage: string;
  online: boolean;
}

function localDateStamp(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
}

function readOptions(): Options {
  const { values } = parseArgs({
    options: {
      date: { type: "string", default: localDateStamp(new Date()) },
      ccusage: { type: "string", default: "ccusage" },
      online: { type: "boolean", default: false },
    },
  });
  return { date: values.date, ccusage: values.ccusage, online: values.online };
}

async function fetchDailyReport({ date, ccusage, online }: Options): Promise<DailyReport | undefined> {
  const args = ["daily", "--since", date, "--until", date, "--json", "--breakdown"];
  if (!online) args.push("--offline");

  const { stdout } = await promisify(execFile)(ccusage, args);
  const report: { daily?: DailyReport[] } = JSON.parse(stdout);
  return report.daily?.at(-1);
}

async function main(): Promise<void> {
  const day = await fetchDailyReport(readOptions());
  console.log(format(summarize(day)));
}

if (import.meta.main) await main();
