import assert from "node:assert/strict";
import { test } from "node:test";

import { formatCountdown, severity } from "../src/format.ts";
import { ProviderError, type UsageSnapshot } from "../src/providers/types.ts";
import { arcPath, renderKey, ringColor, THEME } from "../src/render.ts";
import { nextDelay, UsageStore, type CacheIO } from "../src/store.ts";
import { availablePages, buildFace, nextPage, type ProviderState } from "../src/view.ts";

const NOW = Date.parse("2026-12-10T19:15:00Z");
const MIN = 60_000;

const snap = (over: Partial<UsageSnapshot> = {}): UsageSnapshot => ({
  fiveHour: { usedPct: 42, resetsAt: NOW + 114 * MIN },
  weekly: { usedPct: 5, resetsAt: NOW + 6 * 24 * 60 * MIN },
  info: [{ label: "Plano", value: "Max 5x" }],
  fetchedAt: NOW,
  ...over,
});
const live = (s: UsageSnapshot = snap()): ProviderState => ({ snapshot: s, error: null, loading: false });

test("countdown formats", () => {
  assert.equal(formatCountdown(NOW + 30_000, NOW), "1min");
  assert.equal(formatCountdown(NOW + 42 * MIN, NOW), "42min");
  assert.equal(formatCountdown(NOW + 114 * MIN, NOW), "1h54");
  assert.equal(formatCountdown(NOW + 125 * MIN, NOW), "2h05");
  assert.equal(formatCountdown(NOW + (5 * 24 + 21) * 60 * MIN, NOW), "5d 21h");
  assert.equal(formatCountdown(NOW - 1, NOW), "");
});

test("severity thresholds", () => {
  assert.equal(severity(59.9), "ok");
  assert.equal(severity(60), "warn");
  assert.equal(severity(84.9), "warn");
  assert.equal(severity(85), "high");
  assert.equal(ringColor(100), THEME.high);
});

test("pages: skip windows the provider does not have", () => {
  assert.deepEqual(availablePages(snap()), ["five", "week", "info"]);
  assert.deepEqual(availablePages(snap({ fiveHour: null })), ["week", "info"]);
  assert.deepEqual(availablePages(snap({ info: [] })), ["five", "week"]);
  assert.equal(nextPage("info", snap()), "five");
  assert.equal(nextPage("five", snap()), "week");
});

test("face: 5h page shows percent, tag and countdown", () => {
  const f = buildFace("claude", live(), "five", NOW);
  assert.deepEqual(f, { kind: "gauge", provider: "claude", status: "live", pct: 42, tag: "5H", sub: "1h54" });
});

test("face: week page", () => {
  const f = buildFace("claude", live(), "week", NOW);
  assert.equal(f.kind === "gauge" && f.tag, "SEM");
  assert.equal(f.kind === "gauge" && f.sub, "6d 0h");
});

test("face: requested page the provider lacks falls back to the first available", () => {
  const f = buildFace("agy", live(snap({ fiveHour: null })), "five", NOW);
  assert.equal(f.kind === "gauge" && f.tag, "SEM");
});

test("face: error with cached data goes stale and names the failure", () => {
  const st: ProviderState = { snapshot: snap(), error: { kind: "auth", message: "x", at: NOW }, loading: false };
  const f = buildFace("claude", st, "five", NOW);
  assert.equal(f.status, "stale");
  assert.equal(f.note, "Login");
});

test("face: data older than 10 minutes is stale without an error", () => {
  const f = buildFace("claude", live(snap({ fetchedAt: NOW - 11 * MIN })), "five", NOW);
  assert.equal(f.status, "stale");
  assert.equal(f.note, undefined);
});

test("face: a window that reset since the last fetch is not shown as live", () => {
  const f = buildFace("claude", live(snap({ fiveHour: { usedPct: 90, resetsAt: NOW - 1 } })), "five", NOW);
  assert.equal(f.status, "stale");
  assert.equal(f.kind === "gauge" && f.sub, "");
});

test("face: no data yet is loading, no data plus error is error", () => {
  assert.equal(buildFace("codex", { snapshot: null, error: null, loading: true }, "five", NOW).status, "loading");
  const e = buildFace("codex", { snapshot: null, error: { kind: "missing", message: "x", at: NOW }, loading: false }, "five", NOW);
  assert.equal(e.status, "error");
  assert.equal(e.note, "Sem login");
});

test("face: busy flag only while refreshing with data", () => {
  const f = buildFace("claude", { ...live(), loading: true }, "five", NOW);
  assert.equal(f.busy, true);
});

test("info face resolves time rows", () => {
  const s = snap({ info: [{ label: "Reset 5h", value: { at: Date.parse("2026-12-10T22:30:00Z"), style: "clock" } }] });
  const f = buildFace("agy", live(s), "info", NOW);
  assert.equal(f.kind, "info");
  assert.match(f.kind === "info" ? (f.rows[0]?.value ?? "") : "", /^\d{2}:\d{2}$/);
});

test("render: valid svg, text escaped, ring grows with percent", () => {
  const svg = renderKey({ kind: "gauge", provider: "claude", status: "live", pct: 42, tag: "5H", sub: "1h<54" });
  assert.match(svg, /^<svg [^>]*width="144"/);
  assert.ok(svg.includes("1h&lt;54"));
  assert.ok(svg.includes(">42<"));
  assert.notEqual(arcPath(100), arcPath(200));
  assert.match(arcPath(270), /^M [\d.]+ [\d.]+ A 58 58 0 1 1 [\d.]+ [\d.]+$/);
  assert.match(arcPath(90), / 0 0 1 /);
});

test("render: 0% draws only the track, 100% still draws a ring", () => {
  const zero = renderKey({ kind: "gauge", provider: "agy", status: "live", pct: 0, tag: "5H", sub: "" });
  const full = renderKey({ kind: "gauge", provider: "agy", status: "live", pct: 100, tag: "5H", sub: "" });
  assert.equal((zero.match(/<path /g) ?? []).length, 1);
  assert.equal((full.match(/<path /g) ?? []).length, 2);
  assert.ok(full.includes(THEME.high));
});

test("render: error face has no ring fill and shows the note", () => {
  const svg = renderKey({ kind: "gauge", provider: "codex", status: "error", pct: null, tag: "", sub: "", note: "Sem login" });
  assert.equal((svg.match(/<path /g) ?? []).length, 1);
  assert.ok(svg.includes("Sem login"));
});

test("backoff: honors retryInMs, doubles otherwise, caps at 15 min", () => {
  assert.equal(nextDelay(120_000, 1, new ProviderError("rate", "x", 240_000)), 240_000);
  assert.equal(nextDelay(120_000, 1, new ProviderError("auth", "x", 30_000)), 30_000);
  assert.equal(nextDelay(120_000, 1, new ProviderError("network", "x")), 240_000);
  assert.equal(nextDelay(120_000, 2, new ProviderError("network", "x")), 480_000);
  assert.equal(nextDelay(120_000, 9, new ProviderError("network", "x")), 15 * MIN);
  assert.equal(nextDelay(120_000, 1, new ProviderError("rate", "x", 60 * MIN)), 15 * MIN);
});

function memCache(initial: Record<string, UsageSnapshot> = {}): CacheIO & { saved: unknown[] } {
  const saved: unknown[] = [];
  return { saved, load: () => initial, save: (d) => void saved.push(d) };
}

test("store: success stores and caches, failure keeps last snapshot", async () => {
  let n = 0;
  const cache = memCache();
  const store = new UsageStore(
    [
      {
        id: "claude",
        intervalMs: 1_000_000,
        fetch: () => {
          n += 1;
          return n === 1 ? Promise.resolve(snap()) : Promise.reject(new ProviderError("rate", "429", 120_000));
        },
      },
    ],
    { now: () => NOW, cache },
  );
  await store.refresh("claude", true);
  assert.equal(store.getState("claude").snapshot?.fiveHour?.usedPct, 42);
  assert.equal(cache.saved.length, 1);

  await store.refresh("claude", true);
  const st = store.getState("claude");
  assert.equal(st.snapshot?.fiveHour?.usedPct, 42);
  assert.equal(st.error?.kind, "rate");
  store.dispose();
});

test("store: manual refresh respects the 10 s gap, concurrent calls share one fetch", async () => {
  let calls = 0;
  const store = new UsageStore(
    [{ id: "codex", intervalMs: 1_000_000, fetch: () => (calls++, Promise.resolve(snap())) }],
    { now: () => NOW, cache: memCache() },
  );
  const a = store.refresh("codex", true);
  const b = store.refresh("codex", true);
  await Promise.all([a, b]);
  assert.equal(calls, 1);
  await store.refresh("codex"); // same instant: inside the gap
  assert.equal(calls, 1);
  store.dispose();
});

test("store: loads a recent cached snapshot, drops one older than a day", () => {
  const fresh = snap({ fetchedAt: NOW - 5 * MIN });
  const old = snap({ fetchedAt: NOW - 25 * 60 * MIN });
  const store = new UsageStore(
    [
      { id: "claude", intervalMs: 1, fetch: () => Promise.resolve(snap()) },
      { id: "codex", intervalMs: 1, fetch: () => Promise.resolve(snap()) },
    ],
    { now: () => NOW, cache: memCache({ claude: fresh, codex: old }) },
  );
  assert.equal(store.getState("claude").snapshot?.fetchedAt, fresh.fetchedAt);
  assert.equal(store.getState("codex").snapshot, null);
  store.dispose();
});

test("store: release stops the poll timer, acquire with fresh data does not refetch", async () => {
  let calls = 0;
  const store = new UsageStore(
    [{ id: "agy", intervalMs: 1_000_000, fetch: () => (calls++, Promise.resolve(snap())) }],
    { now: () => NOW, cache: memCache({ agy: snap({ fetchedAt: NOW - MIN }) }) },
  );
  store.acquire("agy"); // age 1 min < interval/2 → schedules, no fetch
  assert.equal(calls, 0);
  store.release("agy");
  store.dispose();
});
