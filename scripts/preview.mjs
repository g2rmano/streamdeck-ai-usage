// Renders key faces to preview/sheet.png so the design can be checked without a device.
// Uses live data when the providers answer; falls back to synthetic faces otherwise.
// Run: npm run preview   (preview/ is git-ignored; delete it when done)
import { mkdirSync, writeFileSync } from "node:fs";
import { Resvg } from "@resvg/resvg-js";

import { fetchAgy } from "../src/providers/agy.ts";
import { fetchClaude } from "../src/providers/claude.ts";
import { fetchCodex } from "../src/providers/codex.ts";
import { renderKey } from "../src/render.ts";
import { buildFace } from "../src/view.ts";

const fetchers = { claude: fetchClaude, codex: fetchCodex, agy: fetchAgy };
const now = Date.now();
const rows = [];

for (const [id, fn] of Object.entries(fetchers)) {
  let state;
  try {
    state = { snapshot: await fn(), error: null, loading: false };
  } catch (e) {
    console.log(`${id}: ${e.kind ?? "erro"} ${e.message}`);
    state = { snapshot: null, error: { kind: e.kind ?? "network", message: String(e.message), at: now }, loading: false };
  }
  rows.push({ label: `${id} live`, faces: ["five", "week", "info"].map((p) => buildFace(id, state, p, now)) });
}

const sample = (provider, pct, extra = {}) => ({ kind: "gauge", provider, status: "live", pct, tag: "5H", sub: "1h54", ...extra });
rows.push({
  label: "edge cases",
  faces: [
    sample("claude", 0, { sub: "" }),
    sample("claude", 5),
    sample("codex", 59),
    sample("codex", 60),
    sample("agy", 84),
    sample("agy", 85),
    sample("claude", 100, { sub: "4h59" }),
    sample("claude", 100, { tag: "SEM", sub: "5d 21h" }),
  ],
});
rows.push({
  label: "states",
  faces: [
    { kind: "gauge", provider: "claude", status: "loading", pct: null, tag: "", sub: "" },
    { kind: "gauge", provider: "codex", status: "error", pct: null, tag: "", sub: "", note: "Sem login" },
    sample("claude", 42, { status: "stale", note: "Login" }),
    sample("agy", 13, { status: "stale", sub: "" }),
    sample("codex", 9, { busy: true }),
    { kind: "info", provider: "claude", status: "live", rows: [
      { label: "Plano", value: "Max 5x" },
      { label: "Claude Opus 5.5 sem", value: "100%" },
      { label: "Extra · R$ 200", value: "R$ 120,50" },
    ] },
    { kind: "info", provider: "agy", status: "stale", note: "Offline", rows: [] },
  ],
});

const TILE = 144;
const GAP = 14;
const cols = Math.max(...rows.map((r) => r.faces.length));
const width = GAP + cols * (TILE + GAP);
const height = GAP + rows.length * (TILE + GAP + 18) + 80 * 0;
let body = "";
rows.forEach((row, ri) => {
  const y = GAP + ri * (TILE + GAP + 18);
  body += `<text x="${GAP}" y="${y + 11}" font-family="Segoe UI, Arial" font-size="12" fill="#ddd">${row.label}</text>`;
  row.faces.forEach((face, ci) => {
    const x = GAP + ci * (TILE + GAP);
    const inner = renderKey(face).replace(/^<svg[^>]*>/, "").replace(/<\/svg>$/, "");
    body += `<svg x="${x}" y="${y + 18}" width="${TILE}" height="${TILE}" viewBox="0 0 144 144">${inner}</svg>`;
  });
});

// Second sheet: the same tiles at the real 72 px key size, to check legibility.
const half = rows
  .map((row, ri) =>
    row.faces
      .map((face, ci) => {
        const inner = renderKey(face).replace(/^<svg[^>]*>/, "").replace(/<\/svg>$/, "");
        return `<svg x="${8 + ci * 80}" y="${8 + ri * 80}" width="72" height="72" viewBox="0 0 144 144">${inner}</svg>`;
      })
      .join(""),
  )
  .join("");

mkdirSync("preview", { recursive: true });
const sheet = (w, h, inner) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="#4a4f59"/>${inner}</svg>`;
writeFileSync("preview/sheet.png", new Resvg(sheet(width, height, body)).render().asPng());
writeFileSync("preview/sheet-72.png", new Resvg(sheet(8 + cols * 80, 8 + rows.length * 80, half), { fitTo: { mode: "zoom", value: 2 } }).render().asPng());
console.log("preview/sheet.png ok");
