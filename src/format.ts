export type Severity = "ok" | "warn" | "high";

export function severity(pct: number): Severity {
  if (pct >= 85) return "high";
  if (pct >= 60) return "warn";
  return "ok";
}

/** "42min", "1h54", "5d 2h". Empty when the moment is already past. */
export function formatCountdown(at: number, now: number): string {
  const ms = at - now;
  if (ms <= 0) return "";
  const totalMin = Math.ceil(ms / 60_000);
  if (totalMin < 60) return `${totalMin}min`;
  const totalH = Math.floor(totalMin / 60);
  const min = totalMin % 60;
  if (totalH < 24) return `${totalH}h${String(min).padStart(2, "0")}`;
  const d = Math.floor(totalH / 24);
  const h = totalH % 24;
  return `${d}d ${h}h`;
}

const clockFmt = new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit", hour12: false });
const dayFmt = new Intl.DateTimeFormat("pt-BR", { weekday: "short" });

export function formatClock(at: number): string {
  return clockFmt.format(new Date(at));
}

/** "qua 14:03" */
export function formatDay(at: number): string {
  const day = dayFmt.format(new Date(at)).replace(".", "");
  return `${day} ${formatClock(at)}`;
}

export function titleCase(s: string): string {
  return s
    .split(/[\s_-]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(" ");
}

export function escapeXml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
