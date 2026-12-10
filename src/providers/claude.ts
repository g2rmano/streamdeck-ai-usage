import { readFileSync } from "node:fs";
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

// Same private endpoint Claude Code's /usage reads. Undocumented: it can change.
export const CLAUDE_USAGE_URL = "https://api.anthropic.com/api/oauth/usage";

export interface ClaudeCreds {
  accessToken: string;
  expiresAt: number | null;
  subscriptionType: string | null;
  rateLimitTier: string | null;
}

export function readClaudeCreds(
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
): ClaudeCreds {
  const dir = env["CLAUDE_CONFIG_DIR"] || join(home, ".claude");
  let raw: string;
  try {
    raw = readFileSync(join(dir, ".credentials.json"), "utf8");
  } catch {
    throw new ProviderError("missing", "Claude Code sem login");
  }
  let oauth: Record<string, unknown> | undefined;
  try {
    oauth = (JSON.parse(raw) as { claudeAiOauth?: Record<string, unknown> }).claudeAiOauth;
  } catch {
    throw new ProviderError("parse", "credenciais ilegíveis");
  }
  const accessToken = oauth?.["accessToken"];
  if (typeof accessToken !== "string" || !accessToken) {
    throw new ProviderError("missing", "Claude Code sem login");
  }
  return {
    accessToken,
    expiresAt: num(oauth?.["expiresAt"]),
    subscriptionType: typeof oauth?.["subscriptionType"] === "string" ? oauth["subscriptionType"] : null,
    rateLimitTier: typeof oauth?.["rateLimitTier"] === "string" ? oauth["rateLimitTier"] : null,
  };
}

export function claudePlanLabel(creds: Pick<ClaudeCreds, "subscriptionType" | "rateLimitTier">): string {
  const mult = /max_(\d+x)/i.exec(creds.rateLimitTier ?? "")?.[1];
  const sub = creds.subscriptionType;
  if (!sub) return "—";
  const name = sub.charAt(0).toUpperCase() + sub.slice(1).toLowerCase();
  return mult ? `${name} ${mult}` : name;
}

function windowOf(w: unknown): UsageWindow | null {
  if (!w || typeof w !== "object") return null;
  const o = w as Record<string, unknown>;
  const used = num(o["utilization_precise"]) ?? num(o["utilization"]);
  if (used === null) return null;
  return { usedPct: clampPct(used), resetsAt: parseTime(o["resets_at"]) };
}

function money(minor: number, decimals: number, currency: string): string {
  const value = minor / 10 ** decimals;
  try {
    return new Intl.NumberFormat("pt-BR", {
      style: "currency",
      currency,
      maximumFractionDigits: value % 1 === 0 ? 0 : 2,
    })
      .format(value)
      .replace(/ /g, " ");
  } catch {
    return `${value}`;
  }
}

interface ScopedLimit {
  name: string;
  pct: number;
}

function scopedLimits(json: Record<string, unknown>): ScopedLimit[] {
  const limits = json["limits"];
  if (!Array.isArray(limits)) return [];
  const out: ScopedLimit[] = [];
  for (const l of limits) {
    if (!l || typeof l !== "object") continue;
    const o = l as Record<string, unknown>;
    if (o["kind"] !== "weekly_scoped") continue;
    const model = (o["scope"] as { model?: { display_name?: unknown } } | null)?.model;
    const name = typeof model?.display_name === "string" ? model.display_name : null;
    const pct = num(o["percent_precise"]) ?? num(o["percent"]);
    if (name && pct !== null) out.push({ name, pct: clampPct(pct) });
  }
  return out.sort((a, b) => b.pct - a.pct);
}

export function parseClaudeUsage(
  json: unknown,
  creds: Pick<ClaudeCreds, "subscriptionType" | "rateLimitTier">,
  now: number,
): UsageSnapshot {
  if (!json || typeof json !== "object") throw new ProviderError("parse", "resposta inesperada");
  const o = json as Record<string, unknown>;
  const fiveHour = windowOf(o["five_hour"]);
  const weekly = windowOf(o["seven_day"]);
  if (!fiveHour && !weekly) throw new ProviderError("parse", "sem janelas de uso");

  const info: InfoRow[] = [{ label: "Plano", value: claudePlanLabel(creds) }];

  const top = scopedLimits(o)[0];
  if (top) info.push({ label: `${top.name} sem`, value: `${Math.round(top.pct)}%` });

  const extra = o["extra_usage"] as Record<string, unknown> | null | undefined;
  if (extra && typeof extra === "object") {
    const decimals = num(extra["decimal_places"]) ?? 2;
    const currency = typeof extra["currency"] === "string" ? extra["currency"] : "USD";
    const limit = num(extra["monthly_limit"]);
    const used = num(extra["used_credits"]) ?? 0;
    if (extra["is_enabled"] === true && limit !== null) {
      info.push({ label: `Extra · ${money(limit, decimals, currency)}`, value: money(used, decimals, currency) });
    } else {
      info.push({ label: "Extra", value: "off" });
    }
  }

  return { fiveHour, weekly, info: info.slice(0, 3), fetchedAt: now };
}

export interface ClaudeDeps {
  fetch?: typeof fetch;
  now?: () => number;
  readCreds?: () => ClaudeCreds;
}

export async function fetchClaude(deps: ClaudeDeps = {}): Promise<UsageSnapshot> {
  const doFetch = deps.fetch ?? fetch;
  const now = (deps.now ?? Date.now)();
  const creds = (deps.readCreds ?? readClaudeCreds)();

  // Claude Code refreshes this file itself; we never rotate its refresh token.
  if (creds.expiresAt !== null && creds.expiresAt <= now + 15_000) {
    throw new ProviderError("auth", "token expirado — abra o Claude Code", 30_000);
  }

  let res: Response;
  try {
    res = await doFetch(CLAUDE_USAGE_URL, {
      headers: {
        Authorization: `Bearer ${creds.accessToken}`,
        "anthropic-beta": "oauth-2025-04-20",
        "Content-Type": "application/json",
        "User-Agent": "streamdeck-ai-usage/1.0",
      },
      signal: AbortSignal.timeout(15_000),
    });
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
  return parseClaudeUsage(json, creds, now);
}
