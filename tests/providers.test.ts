import assert from "node:assert/strict";
import { test } from "node:test";

import { agyCandidates, fetchAgy, findAgy, parseAgyUsage } from "../src/providers/agy.ts";
import { claudePlanLabel, fetchClaude, parseClaudeUsage } from "../src/providers/claude.ts";
import { fetchCodex, parseCodexUsage } from "../src/providers/codex.ts";
import { ProviderError } from "../src/providers/types.ts";
import { AGY_PAYLOAD, CLAUDE_PAYLOAD, CODEX_PAYLOAD } from "./fixtures.ts";

const NOW = Date.parse("2026-12-10T19:15:00Z");
const creds = { subscriptionType: "max", rateLimitTier: "default_claude_max_5x" };

function jsonResponse(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" }, ...init });
}

test("claude: parses 5h and weekly windows with precise percent", () => {
  const s = parseClaudeUsage(CLAUDE_PAYLOAD, creds, NOW);
  assert.equal(s.fiveHour?.usedPct, 42);
  assert.equal(s.weekly?.usedPct, 4.1);
  assert.equal(s.fiveHour?.resetsAt, Date.parse("2026-12-10T23:20:00.326211+00:00"));
  assert.equal(s.fetchedAt, NOW);
});

test("claude: info rows are plan, scoped model, extra", () => {
  const s = parseClaudeUsage(CLAUDE_PAYLOAD, creds, NOW);
  assert.deepEqual(s.info, [
    { label: "Plano", value: "Max 5x" },
    { label: "Fable sem", value: "0%" },
    { label: "Extra", value: "off" },
  ]);
});

test("claude: enabled extra usage shows limit and spent", () => {
  const payload = {
    ...CLAUDE_PAYLOAD,
    extra_usage: { is_enabled: true, monthly_limit: 20000, used_credits: 1250, currency: "BRL", decimal_places: 2 },
  };
  const extra = parseClaudeUsage(payload, creds, NOW).info.at(-1);
  assert.match(String(extra?.label), /^Extra · R\$\s?200$/);
  assert.match(String(extra?.value), /^R\$\s?12,50$/);
});

test("claude: plan label", () => {
  assert.equal(claudePlanLabel({ subscriptionType: "pro", rateLimitTier: "default_claude_pro" }), "Pro");
  assert.equal(claudePlanLabel(creds), "Max 5x");
});

test("claude: rejects payloads without any window", () => {
  assert.throws(() => parseClaudeUsage({ five_hour: null, seven_day: null }, creds, NOW), ProviderError);
});

test("claude: expired token never hits the network", async () => {
  let called = false;
  await assert.rejects(
    fetchClaude({
      now: () => NOW,
      readCreds: () => ({ accessToken: "t", expiresAt: NOW - 1, ...creds }),
      fetch: (() => {
        called = true;
        return Promise.resolve(jsonResponse({}));
      }) as typeof fetch,
    }),
    (e: unknown) => e instanceof ProviderError && e.kind === "auth" && e.retryInMs === 30_000,
  );
  assert.equal(called, false);
});

test("claude: maps 401, 429 (retry-after) and 500", async () => {
  const mk = (res: Response) =>
    fetchClaude({
      now: () => NOW,
      readCreds: () => ({ accessToken: "t", expiresAt: NOW + 3_600_000, ...creds }),
      fetch: (() => Promise.resolve(res)) as typeof fetch,
    });
  await assert.rejects(mk(new Response("", { status: 401 })), (e: unknown) => (e as ProviderError).kind === "auth");
  await assert.rejects(
    mk(new Response("", { status: 429, headers: { "retry-after": "240" } })),
    (e: unknown) => (e as ProviderError).kind === "rate" && (e as ProviderError).retryInMs === 240_000,
  );
  await assert.rejects(mk(new Response("", { status: 500 })), (e: unknown) => (e as ProviderError).kind === "network");
});

test("claude: sends bearer token and beta header", async () => {
  let seen: RequestInit | undefined;
  const s = await fetchClaude({
    now: () => NOW,
    readCreds: () => ({ accessToken: "tok", expiresAt: NOW + 3_600_000, ...creds }),
    fetch: ((_url: string, init: RequestInit) => {
      seen = init;
      return Promise.resolve(jsonResponse(CLAUDE_PAYLOAD));
    }) as typeof fetch,
  });
  const h = seen?.headers as Record<string, string>;
  assert.equal(h["Authorization"], "Bearer tok");
  assert.equal(h["anthropic-beta"], "oauth-2025-04-20");
  assert.equal(s.fiveHour?.usedPct, 42);
});

test("codex: classifies windows by length and converts reset seconds", () => {
  const s = parseCodexUsage(CODEX_PAYLOAD, NOW);
  assert.equal(s.fiveHour?.usedPct, 9);
  assert.equal(s.weekly?.usedPct, 17);
  assert.equal(s.fiveHour?.resetsAt, 1796945082 * 1000);
  assert.deepEqual(s.info.slice(0, 2), [
    { label: "Plano", value: "Plus" },
    { label: "Créditos", value: "0" },
  ]);
});

test("codex: a plan without the 5h window still shows weekly", () => {
  const payload = {
    plan_type: "pro",
    rate_limit: { primary_window: { used_percent: 30, limit_window_seconds: 604800, reset_at: 1797513789 } },
  };
  const s = parseCodexUsage(payload, NOW);
  assert.equal(s.fiveHour, null);
  assert.equal(s.weekly?.usedPct, 30);
});

test("codex: limit reached leads the info rows", () => {
  const payload = { ...CODEX_PAYLOAD, rate_limit: { ...CODEX_PAYLOAD.rate_limit, limit_reached: true } };
  assert.deepEqual(parseCodexUsage(payload, NOW).info[0], { label: "Limite", value: "atingido" });
});

test("codex: sends account id header and maps 401", async () => {
  let seen: RequestInit | undefined;
  await fetchCodex({
    now: () => NOW,
    readAuth: () => ({ accessToken: "tok", accountId: "acc", expiresAt: NOW + 1_000_000 }),
    fetch: ((_u: string, init: RequestInit) => {
      seen = init;
      return Promise.resolve(jsonResponse(CODEX_PAYLOAD));
    }) as typeof fetch,
  });
  assert.equal((seen?.headers as Record<string, string>)["ChatGPT-Account-Id"], "acc");

  await assert.rejects(
    fetchCodex({
      now: () => NOW,
      readAuth: () => ({ accessToken: "tok", accountId: null, expiresAt: null }),
      fetch: (() => Promise.resolve(new Response("", { status: 401 }))) as typeof fetch,
    }),
    (e: unknown) => (e as ProviderError).kind === "auth",
  );
});

test("agy: Gemini group drives the key, remaining becomes used", () => {
  const s = parseAgyUsage(AGY_PAYLOAD, NOW);
  assert.ok(Math.abs((s.fiveHour?.usedPct ?? 0) - 12.786537) < 0.001);
  assert.ok(Math.abs((s.weekly?.usedPct ?? 0) - 50.596046) < 0.001);
  assert.equal(s.fiveHour?.resetsAt, Date.parse("2026-12-10T22:30:15Z"));
});

test("agy: other groups and the reset time fill the info page", () => {
  const s = parseAgyUsage(AGY_PAYLOAD, NOW);
  assert.deepEqual(s.info.slice(0, 2), [
    { label: "Claude+GPT 5h", value: "0%" },
    { label: "Claude+GPT sem", value: "0%" },
  ]);
  assert.equal(s.info.length, 3);
});

test("agy: weekly-only starter quota has no 5h window", () => {
  const payload = {
    status: "SUCCESS",
    command: { data: { groups: [{ name: "Gemini Models", buckets: [{ window: "weekly", remaining_fraction: 0.8 }] }] } },
  };
  const s = parseAgyUsage(payload, NOW);
  assert.equal(s.fiveHour, null);
  assert.ok(Math.abs((s.weekly?.usedPct ?? 0) - 20) < 1e-9);
});

test("agy: tolerates log noise around the JSON and failed status", async () => {
  const noisy = `warming up\n${JSON.stringify(AGY_PAYLOAD)}\n`;
  const s = await fetchAgy({ now: () => NOW, run: () => Promise.resolve(noisy) });
  assert.ok(s.fiveHour);
  await assert.rejects(
    fetchAgy({ now: () => NOW, run: () => Promise.resolve(JSON.stringify({ status: "ERROR" })) }),
    (e: unknown) => (e as ProviderError).kind === "auth",
  );
  await assert.rejects(
    fetchAgy({ now: () => NOW, run: () => Promise.resolve("no json here") }),
    (e: unknown) => (e as ProviderError).kind === "parse",
  );
});

test("agy: finds the binary from the home folder when Stream Deck strips the environment", () => {
  const home = "C:/Users/x";
  const expected = agyCandidates({}, home)[0];
  assert.match(String(expected), /AppData[\\/]Local[\\/]agy[\\/]bin[\\/]agy\.exe$/);
  assert.equal(findAgy({}, home, (p) => p === expected), expected);
  assert.equal(findAgy({}, home, () => false), null);
  assert.equal(agyCandidates({ AGY_PATH: "D:/agy.exe" }, home)[0], "D:/agy.exe");
});
