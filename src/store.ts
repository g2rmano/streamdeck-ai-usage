import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

import { ProviderError, type ProviderDef, type ProviderId, type UsageSnapshot } from "./providers/types.ts";
import type { ProviderState } from "./view.ts";

const MAX_BACKOFF_MS = 15 * 60_000;
const MIN_FORCE_GAP_MS = 10_000;
const CACHE_MAX_AGE_MS = 24 * 3600_000;

/** Delay before the next poll after a failure (`failures` is the count so far, ≥ 1). */
export function nextDelay(intervalMs: number, failures: number, err: unknown): number {
  if (err instanceof ProviderError && err.retryInMs !== undefined) {
    return Math.min(MAX_BACKOFF_MS, Math.max(5_000, err.retryInMs));
  }
  return Math.min(MAX_BACKOFF_MS, intervalMs * 2 ** Math.max(0, failures));
}

export interface CacheIO {
  load(): Partial<Record<ProviderId, UsageSnapshot>>;
  save(data: Partial<Record<ProviderId, UsageSnapshot>>): void;
}

export function fileCache(path = join(homedir(), ".streamdeck-ai-usage", "cache.json")): CacheIO {
  return {
    load() {
      try {
        return JSON.parse(readFileSync(path, "utf8")) as Partial<Record<ProviderId, UsageSnapshot>>;
      } catch {
        return {};
      }
    },
    save(data) {
      try {
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, JSON.stringify(data));
      } catch {
        // Cache is a convenience; never let it break polling.
      }
    },
  };
}

export interface StoreOptions {
  now?: () => number;
  cache?: CacheIO;
  log?: (msg: string) => void;
}

type Listener = (id: ProviderId) => void;

interface Runtime {
  def: ProviderDef;
  state: ProviderState;
  holders: number;
  timer: ReturnType<typeof setTimeout> | null;
  inflight: Promise<void> | null;
  failures: number;
  lastStart: number;
}

export class UsageStore {
  private readonly rt = new Map<ProviderId, Runtime>();
  private readonly listeners = new Set<Listener>();
  private readonly now: () => number;
  private readonly cache: CacheIO;
  private readonly log: (msg: string) => void;

  constructor(defs: ProviderDef[], opts: StoreOptions = {}) {
    this.now = opts.now ?? Date.now;
    this.cache = opts.cache ?? fileCache();
    this.log = opts.log ?? (() => {});
    const cached = this.cache.load();
    for (const def of defs) {
      const snap = cached[def.id];
      const fresh = snap && this.now() - snap.fetchedAt < CACHE_MAX_AGE_MS ? snap : null;
      this.rt.set(def.id, {
        def,
        state: { snapshot: fresh, error: null, loading: false },
        holders: 0,
        timer: null,
        inflight: null,
        failures: 0,
        lastStart: 0,
      });
    }
  }

  getState(id: ProviderId): ProviderState {
    return this.mustGet(id).state;
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** A key for this provider became visible: start polling if it is the first. */
  acquire(id: ProviderId): void {
    const r = this.mustGet(id);
    r.holders += 1;
    if (r.holders !== 1) return;
    // Flipping profile pages hides and shows keys; don't hammer the API each time.
    const age = r.state.snapshot ? this.now() - r.state.snapshot.fetchedAt : Infinity;
    if (r.state.error === null && age < r.def.intervalMs / 2) this.schedule(r, r.def.intervalMs - age);
    else void this.refresh(id, true);
  }

  release(id: ProviderId): void {
    const r = this.mustGet(id);
    r.holders = Math.max(0, r.holders - 1);
    if (r.holders === 0 && r.timer) {
      clearTimeout(r.timer);
      r.timer = null;
    }
  }

  /** Fetch now. `force` skips the minimum gap (used on first show), manual presses keep it. */
  refresh(id: ProviderId, force = false): Promise<void> {
    const r = this.mustGet(id);
    if (r.inflight) return r.inflight;
    if (!force && this.now() - r.lastStart < MIN_FORCE_GAP_MS) return Promise.resolve();
    if (r.timer) {
      clearTimeout(r.timer);
      r.timer = null;
    }
    r.lastStart = this.now();
    r.state = { ...r.state, loading: true };
    this.emit(id);
    r.inflight = this.run(r).finally(() => {
      r.inflight = null;
    });
    return r.inflight;
  }

  dispose(): void {
    for (const r of this.rt.values()) {
      if (r.timer) clearTimeout(r.timer);
      r.timer = null;
    }
    this.listeners.clear();
  }

  private async run(r: Runtime): Promise<void> {
    const id = r.def.id;
    let delay = r.def.intervalMs;
    try {
      const snapshot = await r.def.fetch();
      r.failures = 0;
      r.state = { snapshot, error: null, loading: false };
      this.persist();
      this.log(`${id}: ok`);
    } catch (e) {
      r.failures += 1;
      const err = e instanceof ProviderError ? e : new ProviderError("network", e instanceof Error ? e.message : String(e));
      r.state = {
        snapshot: r.state.snapshot,
        error: { kind: err.kind, message: err.message, at: this.now() },
        loading: false,
      };
      delay = nextDelay(r.def.intervalMs, r.failures, err);
      this.log(`${id}: ${err.kind} ${err.message} (retry ${Math.round(delay / 1000)}s)`);
    }
    this.emit(id);
    if (r.holders > 0) this.schedule(r, delay);
  }

  private schedule(r: Runtime, delay: number): void {
    if (r.timer) clearTimeout(r.timer);
    r.timer = setTimeout(() => {
      r.timer = null;
      void this.refresh(r.def.id, true);
    }, delay);
    r.timer.unref?.();
  }

  private persist(): void {
    const out: Partial<Record<ProviderId, UsageSnapshot>> = {};
    for (const [id, r] of this.rt) if (r.state.snapshot) out[id] = r.state.snapshot;
    this.cache.save(out);
  }

  private emit(id: ProviderId): void {
    for (const fn of this.listeners) fn(id);
  }

  private mustGet(id: ProviderId): Runtime {
    const r = this.rt.get(id);
    if (!r) throw new Error(`unknown provider ${id}`);
    return r;
  }
}
