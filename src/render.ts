import { escapeXml, severity } from "./format.ts";
import type { ProviderId } from "./providers/types.ts";

export const THEME = {
  bg: "#0E1014",
  track: "#323946",
  text: "#F4F6F8",
  dim: "#A3ACBA",
  stale: "#8A93A3",
  ok: "#3DDC97",
  warn: "#FFC34D",
  high: "#FF6B6B",
} as const;

export const PROVIDERS: Record<ProviderId, { label: string; accent: string }> = {
  claude: { label: "CLAUDE", accent: "#F0956F" },
  codex: { label: "GPT", accent: "#6FD6B4" },
  agy: { label: "AGY", accent: "#8FB8FF" },
};

export type FaceStatus = "live" | "stale" | "loading" | "error";

export interface GaugeFace {
  kind: "gauge";
  provider: ProviderId;
  status: FaceStatus;
  /** null → no reading (loading / error). */
  pct: number | null;
  /** "5H" | "SEM" */
  tag: string;
  /** Countdown text, may be empty. */
  sub: string;
  /** Short failure label shown instead of the countdown. */
  note?: string;
  /** A refresh is in flight. */
  busy?: boolean;
}

export interface InfoFace {
  kind: "info";
  provider: ProviderId;
  status: FaceStatus;
  rows: Array<{ label: string; value: string }>;
  note?: string;
  busy?: boolean;
}

export type Face = GaugeFace | InfoFace;

const SIZE = 144;
const FONT = `font-family="Segoe UI, Helvetica Neue, Arial, sans-serif"`;
const CX = 72;
const CY = 66;
const R = 58;
const STROKE = 10;
const START_DEG = 135;
const SWEEP_DEG = 270;

function point(deg: number): { x: number; y: number } {
  const rad = (deg * Math.PI) / 180;
  return { x: CX + R * Math.cos(rad), y: CY + R * Math.sin(rad) };
}

/** Keeps text inside the key: ~15 chars fit at 14 px, ~12 at 21 px. */
function clip(s: string, max: number): string {
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

function f(n: number): string {
  return n.toFixed(2).replace(/\.?0+$/, "");
}

export function arcPath(sweep: number): string {
  const a = point(START_DEG);
  const b = point(START_DEG + sweep);
  const large = sweep > 180 ? 1 : 0;
  return `M ${f(a.x)} ${f(a.y)} A ${R} ${R} 0 ${large} 1 ${f(b.x)} ${f(b.y)}`;
}

export function ringColor(pct: number): string {
  const s = severity(pct);
  return s === "high" ? THEME.high : s === "warn" ? THEME.warn : THEME.ok;
}

function gauge(face: GaugeFace): string {
  const { accent, label } = PROVIDERS[face.provider];
  const stale = face.status === "stale";
  const hasValue = face.pct !== null && (face.status === "live" || stale);
  const pct = hasValue ? Math.min(100, Math.max(0, face.pct as number)) : 0;

  const parts: string[] = [];
  parts.push(
    `<path d="${arcPath(SWEEP_DEG)}" fill="none" stroke="${THEME.track}" stroke-width="${STROKE}" stroke-linecap="round"/>`,
  );
  if (hasValue && pct > 0) {
    // Never draw less than a dot, so 1% is still visible.
    const sweep = Math.max(3, (SWEEP_DEG * pct) / 100);
    const opacity = stale ? ` opacity="0.45"` : "";
    parts.push(
      `<path d="${arcPath(sweep)}" fill="none" stroke="${ringColor(pct)}" stroke-width="${STROKE}" stroke-linecap="round"${opacity}/>`,
    );
  }

  parts.push(
    `<text x="${CX}" y="46" text-anchor="middle" ${FONT} font-size="18" font-weight="700" fill="${accent}">${escapeXml(label)}</text>`,
  );

  if (hasValue) {
    const fill = stale ? THEME.stale : THEME.text;
    parts.push(
      `<text x="${CX}" y="89" text-anchor="middle" ${FONT} font-size="44" font-weight="700" fill="${fill}">${Math.round(pct)}<tspan font-size="22" font-weight="600" fill="${THEME.dim}">%</tspan></text>`,
    );
  } else {
    const glyph = face.status === "loading" ? "…" : "—";
    parts.push(
      `<text x="${CX}" y="89" text-anchor="middle" ${FONT} font-size="44" font-weight="700" fill="${THEME.stale}">${glyph}</text>`,
    );
  }

  if (face.note) {
    parts.push(
      `<text x="${CX}" y="134" text-anchor="middle" ${FONT} font-size="20" font-weight="700" fill="${THEME.warn}">${escapeXml(face.note)}</text>`,
    );
  } else if (face.status !== "loading") {
    const sub = face.sub ? ` · ${escapeXml(face.sub)}` : "";
    parts.push(
      `<text x="${CX}" y="134" text-anchor="middle" ${FONT} font-size="19" font-weight="600" fill="${THEME.dim}"><tspan font-weight="700" fill="${THEME.text}">${escapeXml(face.tag)}</tspan>${sub}</text>`,
    );
  }
  return parts.join("");
}

function info(face: InfoFace): string {
  const { accent, label } = PROVIDERS[face.provider];
  const parts: string[] = [];
  parts.push(
    `<text x="${CX}" y="21" text-anchor="middle" ${FONT} font-size="17" font-weight="700" fill="${accent}">${escapeXml(label)}</text>`,
  );

  const rows = face.rows.slice(0, 3);
  if (rows.length === 0) {
    parts.push(
      `<text x="${CX}" y="92" text-anchor="middle" ${FONT} font-size="30" font-weight="700" fill="${THEME.stale}">—</text>`,
    );
  }
  const valueFill = face.status === "stale" ? THEME.stale : THEME.text;
  rows.forEach((row, i) => {
    const y0 = 28 + i * 37;
    parts.push(
      `<text x="12" y="${y0 + 14}" ${FONT} font-size="14" font-weight="600" fill="${THEME.dim}">${escapeXml(clip(row.label, 15))}</text>`,
      `<text x="12" y="${y0 + 33}" ${FONT} font-size="21" font-weight="700" fill="${valueFill}">${escapeXml(clip(row.value, 12))}</text>`,
    );
  });
  if (face.note) {
    parts.push(
      `<circle cx="130" cy="16" r="5" fill="${THEME.warn}"/>`,
    );
  }
  return parts.join("");
}

export function renderKey(face: Face): string {
  const body = face.kind === "gauge" ? gauge(face) : info(face);
  const busy = face.busy ? `<circle cx="132" cy="12" r="4" fill="${PROVIDERS[face.provider].accent}"/>` : "";
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}">` +
    `<rect width="${SIZE}" height="${SIZE}" fill="${THEME.bg}"/>` +
    body +
    busy +
    `</svg>`
  );
}

export function toDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf8,${encodeURIComponent(svg)}`;
}
