import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { titleCase } from "../format.ts";
import {
  clampPct,
  num,
  parseTime,
  ProviderError,
  type InfoRow,
  type UsageSnapshot,
  type UsageWindow,
} from "./types.ts";

// Endpoint the ChatGPT/Codex apps use for their own limits screen. Undocumented.
export const CODEX_USAGE_URL = "https://chatgpt.com/backend-api/wham/usage";

export interface CodexAuth {
  accessToken: string;
  accountId: string | null;
  /** JWT expiry, epoch ms. */
  expiresAt: number | null;
}

function jwtExpiry(token: string): number | null {
  const part = token.split(".")[1];
  if (!part) return null;
  try {
    const payload = JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as { exp?: unknown };
    const exp = num(payload.exp);
    return exp === null ? null : exp * 1000;
  } catch {
    return null;
  }
}

export function readCodexAuth(env: NodeJS.ProcessEnv = process.env, home: string = homedir()): CodexAuth {
  const dir = env["CODEX_HOME"] || join(home, ".codex");
  let raw: string;
  try {
    raw = readFileSync(join(dir, "auth.json"), "utf8");
  } catch {
    throw new ProviderError("missing", "Codex sem login");
  }
  let json: { tokens?: { access_token?: unknown; account_id?: unknown } };
  try {
    json = JSON.parse(raw) as typeof json;
  } catch {
    throw new ProviderError("parse", "auth.json ilegível");
  }
  const accessToken = json.tokens?.access_token;
  if (typeof accessToken !== "string" || !accessToken) {
    // API-key mode has no subscription window to show.
    throw new ProviderError("missing", "Codex sem login ChatGPT");
  }
  const accountId = json.tokens?.account_id;
  return {
    accessToken,
    accountId: typeof accountId === "string" ? accountId : null,
    expiresAt: jwtExpiry(accessToken),
  };
}

function windowOf(w: unknown, now: number): { win: UsageWindow; seconds: number | null } | null {
  if (!w || typeof w !== "object") return null;
  const o = w as Record<string, unknown>;
  const used = num(o["used_percent"]);
  if (used === null) return null;
  const resetAt = parseTime(o["reset_at"]);
  const after = num(o["reset_after_seconds"]);
  const resetsAt = resetAt ?? (after !== null ? now + after * 1000 : null);
  return { win: { usedPct: clampPct(used), resetsAt }, seconds: num(o["limit_window_seconds"]) };
}

const FIVE_H = 5 * 3600;
const WEEK = 7 * 24 * 3600;

export function parseCodexUsage(json: unknown, now: number): UsageSnapshot {
  if (!json || typeof json !== "object") throw new ProviderError("parse", "resposta inesperada");
  const o = json as Record<string, unknown>;
  const rl = (o["rate_limit"] ?? {}) as Record<string, unknown>;

  let fiveHour: UsageWindow | null = null;
  let weekly: UsageWindow | null = null;
  for (const key of ["primary_window", "secondary_window"]) {
    const w = windowOf(rl[key], now);
    if (!w) continue;
    // Classify by length: the plan may drop the 5h window or reorder them.
    const isWeek = w.seconds !== null ? w.seconds >= WEEK / 2 : key === "secondary_window";
    if (isWeek) weekly ??= w.win;
    else if (w.seconds === null || w.seconds <= FIVE_H * 2) fiveHour ??= w.win;
  }
  if (!fiveHour && !weekly) throw new ProviderError("parse", "sem janelas de uso");

  const info: InfoRow[] = [];
  if (rl["limit_reached"] === true) info.push({ label: "Limite", value: "atingido" });
  if (typeof o["plan_type"] === "string") info.push({ label: "Plano", value: titleCase(o["plan_type"]) });

  const credits = o["credits"] as Record<string, unknown> | null | undefined;
  if (credits && typeof credits === "object") {
    const value = credits["unlimited"] === true ? "∞" : String(credits["balance"] ?? "0");
    info.push({ label: "Créditos", value });
  }
  if (fiveHour?.resetsAt) info.push({ label: "Reset 5h", value: { at: fiveHour.resetsAt, style: "clock" } });

  return { fiveHour, weekly, info: info.slice(0, 3), fetchedAt: now };
}

export interface CodexDeps {
  fetch?: typeof fetch;
  now?: () => number;
  readAuth?: () => CodexAuth;
}

export async function fetchCodex(deps: CodexDeps = {}): Promise<UsageSnapshot> {
  const doFetch = deps.fetch ?? fetch;
  const now = (deps.now ?? Date.now)();
  const auth = (deps.readAuth ?? readCodexAuth)();

  // The Codex app/CLI renews auth.json itself; we only read it.
  if (auth.expiresAt !== null && auth.expiresAt <= now + 15_000) {
    throw new ProviderError("auth", "login expirado — abra o Codex", 30_000);
  }

  const headers: Record<string, string> = {
    Authorization: `Bearer ${auth.accessToken}`,
    "User-Agent": "streamdeck-ai-usage/1.0",
  };
  if (auth.accountId) headers["ChatGPT-Account-Id"] = auth.accountId;

  let res: Response;
  try {
    res = await doFetch(CODEX_USAGE_URL, { headers, signal: AbortSignal.timeout(15_000) });
  } catch (e) {
    throw new ProviderError("network", e instanceof Error ? e.message : "falha de rede");
  }

  if (res.status === 401 || res.status === 403) throw new ProviderError("auth", `HTTP ${res.status}`);
  if (res.status === 429) {
    const header = Number(res.headers.get("retry-after"));
    const retry = Number.isFinite(header) && header > 0 ? header * 1000 : 5 * 60_000;
    throw new ProviderError("rate", "HTTP 429", Math.max(retry, 60_000));
  }
  if (!res.ok) throw new ProviderError("network", `HTTP ${res.status}`);

  let json: unknown;
  try {
    json = await res.json();
  } catch {
    throw new ProviderError("parse", "JSON inválido");
  }
  return parseCodexUsage(json, now);
}
