import { execFile } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import {
  clampPct,
  num,
  parseTime,
  ProviderError,
  type InfoRow,
  type UsageSnapshot,
  type UsageWindow,
} from "./types.ts";

/**
 * Stream Deck starts plugins with a trimmed environment, so LOCALAPPDATA and PATH
 * may be missing: fall back to the default install folder under the home directory.
 */
export function agyCandidates(env: NodeJS.ProcessEnv = process.env, home: string = homedir()): string[] {
  const out: string[] = [];
  if (env["AGY_PATH"]) out.push(env["AGY_PATH"]);
  if (env["LOCALAPPDATA"]) out.push(join(env["LOCALAPPDATA"], "agy", "bin", "agy.exe"));
  out.push(join(home, "AppData", "Local", "agy", "bin", "agy.exe"));
  // Installed by a process of the packaged Claude app, Windows keeps it in the package's private store.
  const packages = join(home, "AppData", "Local", "Packages");
  try {
    for (const name of readdirSync(packages)) {
      if (name.startsWith("Claude_")) out.push(join(packages, name, "LocalCache", "Local", "agy", "bin", "agy.exe"));
    }
  } catch {
    // No packaged apps on this machine.
  }
  out.push(join(home, ".local", "bin", "agy"));
  return out;
}

export function findAgy(
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
  exists: (p: string) => boolean = existsSync,
): string | null {
  return agyCandidates(env, home).find((p) => exists(p)) ?? null;
}

interface Bucket {
  window: string;
  remaining: number;
  resetsAt: number | null;
}

interface Group {
  name: string;
  buckets: Bucket[];
}

function groupsOf(json: unknown): Group[] {
  const data = (json as { command?: { data?: { groups?: unknown } } } | null)?.command?.data;
  const groups = data?.groups;
  if (!Array.isArray(groups)) return [];
  const out: Group[] = [];
  for (const g of groups) {
    if (!g || typeof g !== "object") continue;
    const o = g as Record<string, unknown>;
    const name = typeof o["name"] === "string" ? o["name"] : "";
    const buckets: Bucket[] = [];
    if (Array.isArray(o["buckets"])) {
      for (const b of o["buckets"]) {
        if (!b || typeof b !== "object") continue;
        const bo = b as Record<string, unknown>;
        const remaining = num(bo["remaining_fraction"]);
        if (typeof bo["window"] !== "string" || remaining === null) continue;
        buckets.push({ window: bo["window"], remaining, resetsAt: parseTime(bo["reset_time"]) });
      }
    }
    out.push({ name, buckets });
  }
  return out;
}

function toWindow(b: Bucket | undefined): UsageWindow | null {
  if (!b) return null;
  return { usedPct: clampPct((1 - b.remaining) * 100), resetsAt: b.resetsAt };
}

function shortName(name: string): string {
  return name.replace(/\s+models?$/i, "").replace(/\s+and\s+/i, "+");
}

export function parseAgyUsage(json: unknown, now: number): UsageSnapshot {
  const status = (json as { status?: unknown } | null)?.status;
  if (status !== undefined && status !== "SUCCESS") throw new ProviderError("auth", "agy sem login");
  const groups = groupsOf(json);
  if (groups.length === 0) throw new ProviderError("parse", "sem grupos de cota");

  // The key follows Gemini (what `agy` runs by default); other groups go to the info page.
  const primary = groups.find((g) => /gemini/i.test(g.name)) ?? groups[0]!;
  const fiveHour = toWindow(primary.buckets.find((b) => b.window === "5h"));
  const weekly = toWindow(primary.buckets.find((b) => b.window === "weekly"));
  if (!fiveHour && !weekly) throw new ProviderError("parse", "sem janelas de uso");

  const info: InfoRow[] = [];
  for (const g of groups) {
    if (g === primary) continue;
    const short = shortName(g.name);
    const five = toWindow(g.buckets.find((b) => b.window === "5h"));
    const week = toWindow(g.buckets.find((b) => b.window === "weekly"));
    if (five) info.push({ label: `${short} 5h`, value: `${Math.round(five.usedPct)}%` });
    if (week) info.push({ label: `${short} sem`, value: `${Math.round(week.usedPct)}%` });
  }
  if (fiveHour?.resetsAt) info.push({ label: "Reset 5h", value: { at: fiveHour.resetsAt, style: "clock" } });

  return { fiveHour, weekly, info: info.slice(0, 3), fetchedAt: now };
}

export interface AgyDeps {
  run?: () => Promise<string>;
  now?: () => number;
}

function probe(p: string): string {
  try {
    statSync(p);
    return "ok";
  } catch (e) {
    return (e as NodeJS.ErrnoException).code ?? "?";
  }
}

function runAgy(): Promise<string> {
  return new Promise((resolve, reject) => {
    const exe = findAgy();
    if (!exe) {
      reject(new ProviderError("missing", `agy não encontrado (${agyCandidates().map((p) => `${p}: ${probe(p)}`).join(" | ")})`));
      return;
    }
    execFile(
      exe,
      ["-p", "/usage", "--output-format", "json"],
      {
        timeout: 60_000,
        windowsHide: true,
        maxBuffer: 1024 * 1024,
        // Keeps a passive probe from kicking off an `agy` self-update.
        env: { ...process.env, AGY_CLI_DISABLE_AUTO_UPDATE: "true" },
      },
      (err, stdout) => {
        if (err) {
          const code = (err as NodeJS.ErrnoException).code;
          if (code === "ENOENT") reject(new ProviderError("missing", "agy não encontrado"));
          else reject(new ProviderError("network", err.message.split("\n")[0] ?? "agy falhou"));
          return;
        }
        resolve(stdout);
      },
    );
  });
}

export async function fetchAgy(deps: AgyDeps = {}): Promise<UsageSnapshot> {
  const now = (deps.now ?? Date.now)();
  const out = await (deps.run ?? runAgy)();
  const start = out.indexOf("{");
  const end = out.lastIndexOf("}");
  if (start < 0 || end <= start) throw new ProviderError("parse", "agy sem JSON");
  let json: unknown;
  try {
    json = JSON.parse(out.slice(start, end + 1));
  } catch {
    throw new ProviderError("parse", "JSON inválido");
  }
  return parseAgyUsage(json, now);
}
