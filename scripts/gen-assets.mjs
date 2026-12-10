// Generates the static icons the manifest points at. Run: npm run assets
import { mkdirSync, writeFileSync } from "node:fs";
import { Resvg } from "@resvg/resvg-js";

import { PROVIDERS, renderKey, THEME } from "../src/render.ts";

const root = "com.gege.ai-usage.sdPlugin/imgs";
mkdirSync(`${root}/actions`, { recursive: true });

function png(svg, width) {
  return new Resvg(svg, { fitTo: { mode: "width", value: width } }).render().asPng();
}

// Plugin icon: three gauges, one per provider, on the key background.
const pluginSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">
<rect width="256" height="256" rx="48" fill="${THEME.bg}"/>
${[
  ["claude", 52, 0.78],
  ["codex", 84, 0.52],
  ["agy", 116, 0.3],
]
  .map(([id, r, frac]) => {
    const cx = 128;
    const cy = 138;
    const pt = (deg) => [cx + r * Math.cos((deg * Math.PI) / 180), cy + r * Math.sin((deg * Math.PI) / 180)];
    const arc = (sweep) => {
      const [x1, y1] = pt(135);
      const [x2, y2] = pt(135 + sweep);
      return `M ${x1.toFixed(1)} ${y1.toFixed(1)} A ${r} ${r} 0 ${sweep > 180 ? 1 : 0} 1 ${x2.toFixed(1)} ${y2.toFixed(1)}`;
    };
    return `<path d="${arc(270)}" fill="none" stroke="${THEME.track}" stroke-width="16" stroke-linecap="round"/>
<path d="${arc(270 * frac)}" fill="none" stroke="${PROVIDERS[id].accent}" stroke-width="16" stroke-linecap="round"/>`;
  })
  .join("\n")}
</svg>`;
writeFileSync(`${root}/plugin-icon.png`, png(pluginSvg, 256));
writeFileSync(`${root}/plugin-icon@2x.png`, png(pluginSvg, 512));

// Category + action icons: monochrome white stroke, transparent background (Stream Deck tints them).
function mono(inner) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="#fff" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`;
}
const gaugeIcon = (letter) => {
  const cx = 10;
  const cy = 10;
  const r = 7.5;
  const pt = (d) => [cx + r * Math.cos((d * Math.PI) / 180), cy + r * Math.sin((d * Math.PI) / 180)];
  const [x1, y1] = pt(135);
  const [x2, y2] = pt(405);
  return mono(
    `<path d="M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 1 1 ${x2.toFixed(2)} ${y2.toFixed(2)}"/>` +
      (letter
        ? `<text x="10" y="13.2" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="8.5" font-weight="700" fill="#fff" stroke="none">${letter}</text>`
        : `<path d="M10 10 L13.5 6.5"/>`),
  );
};
writeFileSync(`${root}/category-icon.svg`, gaugeIcon(""));
const letters = { claude: "C", codex: "G", agy: "A" };
for (const id of Object.keys(letters)) {
  mkdirSync(`${root}/actions/${id}`, { recursive: true });
  writeFileSync(`${root}/actions/${id}/icon.svg`, gaugeIcon(letters[id]));
  // Default key image (what the action list and a not-yet-loaded key show).
  writeFileSync(
    `${root}/actions/${id}/key.svg`,
    renderKey({ kind: "gauge", provider: id, status: "live", pct: 42, tag: "5H", sub: "1h54" }),
  );
}
console.log("assets ok");
