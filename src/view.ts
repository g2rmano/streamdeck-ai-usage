import { formatClock, formatCountdown, formatDay } from "./format.ts";
import type { Face } from "./render.ts";
import type {
  FailureKind,
  InfoRow,
  ProviderId,
  UsageSnapshot,
  UsageWindow,
} from "./providers/types.ts";

export type Page = "five" | "week" | "info";

export interface ProviderState {
  snapshot: UsageSnapshot | null;
  error: { kind: FailureKind; message: string; at: number } | null;
  loading: boolean;
}

/** Older than this and the numbers are shown dimmed, even without an error. */
export const STALE_AFTER_MS = 10 * 60_000;

export const ERROR_LABEL: Record<FailureKind, string> = {
  missing: "Sem login",
  auth: "Login",
  rate: "Aguarde",
  network: "Offline",
  parse: "Erro",
};

export function availablePages(snapshot: UsageSnapshot | null): Page[] {
  if (!snapshot) return ["five"];
  const pages: Page[] = [];
  if (snapshot.fiveHour) pages.push("five");
  if (snapshot.weekly) pages.push("week");
  if (snapshot.info.length > 0) pages.push("info");
  return pages.length > 0 ? pages : ["five"];
}

export function nextPage(current: Page, snapshot: UsageSnapshot | null): Page {
  const pages = availablePages(snapshot);
  const i = pages.indexOf(current);
  return pages[(i + 1) % pages.length] ?? "five";
}

function resolveRow(row: InfoRow): { label: string; value: string } {
  const v = row.value;
  if (typeof v === "string") return { label: row.label, value: v };
  return { label: row.label, value: v.style === "clock" ? formatClock(v.at) : formatDay(v.at) };
}

function windowSub(win: UsageWindow, now: number): string {
  return win.resetsAt ? formatCountdown(win.resetsAt, now) : "";
}

export function buildFace(provider: ProviderId, st: ProviderState, requested: Page, now: number): Face {
  const snap = st.snapshot;

  if (!snap) {
    if (st.error) {
      return { kind: "gauge", provider, status: "error", pct: null, tag: "", sub: "", note: ERROR_LABEL[st.error.kind] };
    }
    return { kind: "gauge", provider, status: "loading", pct: null, tag: "", sub: "" };
  }

  const stale = st.error !== null || now - snap.fetchedAt > STALE_AFTER_MS;
  const status = stale ? "stale" : "live";
  const note = st.error ? ERROR_LABEL[st.error.kind] : undefined;
  const busy = st.loading;

  const pages = availablePages(snap);
  const page = pages.includes(requested) ? requested : (pages[0] ?? "five");

  if (page === "info") {
    return {
      kind: "info",
      provider,
      status,
      rows: snap.info.map(resolveRow),
      ...(note ? { note } : {}),
      ...(busy ? { busy } : {}),
    };
  }

  const win = page === "week" ? snap.weekly : snap.fiveHour;
  const tag = page === "week" ? "SEM" : "5H";
  if (!win) {
    return { kind: "gauge", provider, status: "error", pct: null, tag, sub: "", note: "—" };
  }
  // A window that already reset since we last looked is not "used" anymore.
  const expired = win.resetsAt !== null && win.resetsAt <= now;
  return {
    kind: "gauge",
    provider,
    status: expired ? "stale" : status,
    pct: win.usedPct,
    tag,
    sub: windowSub(win, now),
    ...(note ? { note } : {}),
    ...(busy ? { busy } : {}),
  };
}
