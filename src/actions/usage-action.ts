import streamDeck, {
  action,
  SingletonAction,
  type KeyAction,
  type KeyDownEvent,
  type KeyUpEvent,
  type WillAppearEvent,
  type WillDisappearEvent,
} from "@elgato/streamdeck";

import type { JsonObject } from "@elgato/utils";

import type { ProviderId } from "../providers/types.ts";
import { renderKey, toDataUrl } from "../render.ts";
import { store } from "../runtime.ts";
import { availablePages, buildFace, nextPage, type Page } from "../view.ts";

/** Hold the key this long to force a refresh instead of flipping the page. */
const LONG_PRESS_MS = 700;
/** Flip back to the 5h page after this long without a press. */
const REVERT_MS = 12_000;
/** Re-render so countdowns tick even when no new data arrives. */
const TICK_MS = 20_000;

interface KeyState {
  page: Page;
  downAt: number;
  revert: ReturnType<typeof setTimeout> | null;
  lastImage: string;
}

abstract class UsageAction extends SingletonAction {
  private readonly keys = new Map<string, KeyState>();

  protected abstract readonly provider: ProviderId;

  constructor() {
    super();
    store.subscribe((id) => {
      if (id === this.provider) this.renderAll();
    });
    setInterval(() => this.renderAll(), TICK_MS);
  }

  override onWillAppear(ev: WillAppearEvent): void {
    if (!ev.action.isKey()) return;
    this.keys.set(ev.action.id, { page: "five", downAt: 0, revert: null, lastImage: "" });
    store.acquire(this.provider);
    this.render(ev.action);
  }

  override onWillDisappear(ev: WillDisappearEvent): void {
    const ks = this.keys.get(ev.action.id);
    if (!ks) return;
    if (ks.revert) clearTimeout(ks.revert);
    this.keys.delete(ev.action.id);
    store.release(this.provider);
  }

  override onKeyDown(ev: KeyDownEvent): void {
    const ks = this.keys.get(ev.action.id);
    if (ks) ks.downAt = Date.now();
  }

  override onKeyUp(ev: KeyUpEvent): void {
    const ks = this.keys.get(ev.action.id);
    if (!ev.action.isKey() || !ks) return;

    const held = Date.now() - ks.downAt;
    const state = store.getState(this.provider);

    // Long press, or nothing to page through yet: refresh.
    if (held >= LONG_PRESS_MS || !state.snapshot) {
      void store.refresh(this.provider);
      void ev.action.showOk();
      return;
    }

    ks.page = nextPage(ks.page, state.snapshot);
    if (ks.revert) clearTimeout(ks.revert);
    ks.revert = ks.page === this.homePage() ? null : setTimeout(() => this.revertToHome(ev.action.id), REVERT_MS);
    this.render(ev.action);
  }

  private homePage(): Page {
    return availablePages(store.getState(this.provider).snapshot)[0] ?? "five";
  }

  private revertToHome(keyId: string): void {
    const ks = this.keys.get(keyId);
    if (!ks) return;
    ks.page = this.homePage();
    ks.revert = null;
    this.renderAll();
  }

  private renderAll(): void {
    for (const a of this.actions) if (a.isKey()) this.render(a);
  }

  private render(a: KeyAction<JsonObject>): void {
    const ks = this.keys.get(a.id);
    if (!ks) return;
    const face = buildFace(this.provider, store.getState(this.provider), ks.page, Date.now());
    const image = toDataUrl(renderKey(face));
    if (image === ks.lastImage) return;
    ks.lastImage = image;
    a.setImage(image).catch((e: unknown) => streamDeck.logger.warn(`setImage: ${String(e)}`));
  }
}

@action({ UUID: "com.gege.ai-usage.claude" })
export class ClaudeAction extends UsageAction {
  protected readonly provider = "claude" as const;
}

@action({ UUID: "com.gege.ai-usage.codex" })
export class CodexAction extends UsageAction {
  protected readonly provider = "codex" as const;
}

@action({ UUID: "com.gege.ai-usage.agy" })
export class AgyAction extends UsageAction {
  protected readonly provider = "agy" as const;
}
