export type ProviderId = "claude" | "codex" | "agy";

export interface UsageWindow {
  /** 0..100, how much of the window is already used. */
  usedPct: number;
  /** Epoch ms when the window resets, if the provider says so. */
  resetsAt: number | null;
}

export type InfoValue = string | { at: number; style: "clock" | "day" };

export interface InfoRow {
  label: string;
  value: InfoValue;
}

export interface UsageSnapshot {
  fiveHour: UsageWindow | null;
  weekly: UsageWindow | null;
  /** Extra rows for the info page (3 shown at most). */
  info: InfoRow[];
  /** Epoch ms of the successful fetch. */
  fetchedAt: number;
}

export type FailureKind = "missing" | "auth" | "rate" | "network" | "parse";

export class ProviderError extends Error {
  kind: FailureKind;
  /** When set, the store retries after exactly this many ms. */
  retryInMs: number | undefined;

  constructor(kind: FailureKind, message: string, retryInMs?: number) {
    super(message);
    this.name = "ProviderError";
    this.kind = kind;
    this.retryInMs = retryInMs;
  }
}

export interface ProviderDef {
  id: ProviderId;
  intervalMs: number;
  fetch: () => Promise<UsageSnapshot>;
}

export function clampPct(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.min(100, Math.max(0, n));
}

export function parseTime(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) {
    // Seconds vs milliseconds: anything below year ~2286 in seconds is < 1e11.
    return v < 1e11 ? v * 1000 : v;
  }
  if (typeof v === "string" && v) {
    const t = Date.parse(v);
    return Number.isNaN(t) ? null : t;
  }
  return null;
}

export function num(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  return null;
}
