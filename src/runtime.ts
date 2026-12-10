import streamDeck from "@elgato/streamdeck";

import { fetchAgy } from "./providers/agy.ts";
import { fetchClaude } from "./providers/claude.ts";
import { fetchCodex } from "./providers/codex.ts";
import { UsageStore } from "./store.ts";

// Claude's endpoint rate-limits hard; the 5h window moves slowly, so 3 min is plenty.
export const store = new UsageStore(
  [
    { id: "claude", intervalMs: 180_000, fetch: () => fetchClaude() },
    { id: "codex", intervalMs: 120_000, fetch: () => fetchCodex() },
    { id: "agy", intervalMs: 180_000, fetch: () => fetchAgy() },
  ],
  { log: (msg) => streamDeck.logger.info(msg) },
);
