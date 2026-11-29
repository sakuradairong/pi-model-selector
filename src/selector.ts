import type { Api, Model } from "@earendil-works/pi-ai";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  createSelectorState,
  getSelectedModel,
  reduceSelectorState,
  type SelectorAction,
  type SelectorModel,
  type SelectorState,
} from "./core.ts";
import { panelSize } from "./layout.ts";
import { SelectorView } from "./view.ts";
import { cleanTerminalText } from "./text.ts";

export interface SelectorSnapshot {
  models: readonly SelectorModel[];
  currentKey?: string;
  notice?: string;
}

/** Only the external host is substituted by tests, not the selector's own modules. */
export interface SelectorHost {
  load(): Promise<SelectorSnapshot>;
  activate(key: string): Promise<boolean>;
  notify?(message: string, level: "info" | "warning" | "error"): void;
}

export interface SelectorCallbacks {
  change(state: SelectorState): void;
  close(): void;
}

export class SelectorController {
  private value = createSelectorState();
  private readonly host: SelectorHost;
  private readonly callbacks: SelectorCallbacks;
  private disposed = false;
  private operation = 0;

  constructor(host: SelectorHost, callbacks: SelectorCallbacks) {
    this.host = host;
    this.callbacks = callbacks;
  }

  get state(): SelectorState {
    return this.value;
  }

  dispatch(action: SelectorAction): void {
    if (this.disposed) return;
    this.value = reduceSelectorState(this.value, action);
    this.callbacks.change(this.value);
  }

  async load(): Promise<void> {
    if (this.disposed || this.value.phase.kind === "switching") return;
    const operation = ++this.operation;
    this.dispatch({ type: "loading" });
    try {
      const snapshot = await this.host.load();
      if (this.disposed || operation !== this.operation) return;
      this.dispatch({ type: "loaded", ...snapshot });
    } catch (error) {
      if (this.disposed || operation !== this.operation) return;
      this.dispatch({ type: "failed", source: "load", message: errorMessage(error) });
    }
  }

  async confirm(): Promise<void> {
    if (this.disposed || this.value.phase.kind === "switching" ||
      this.value.phase.kind === "loading") return;
    if (this.value.phase.kind === "error" && this.value.phase.source === "load") {
      await this.load();
      return;
    }
    const model = getSelectedModel(this.value);
    if (!model) return;

    const operation = ++this.operation;
    this.dispatch({ type: "switching", key: model.key });
    try {
      const success = await this.host.activate(model.key);
      if (this.disposed || operation !== this.operation) return;
      if (success) {
        this.notify(`Model selected: ${model.key}`, "info");
        this.finish();
      } else {
        this.failActivation(`Failed to select ${model.key}; check provider authentication`, "warning");
      }
    } catch (error) {
      if (this.disposed || operation !== this.operation) return;
      this.failActivation(`Failed to select ${model.key}: ${errorMessage(error)}`, "error");
    }
  }

  cancel(clearQuery = true): void {
    if (this.disposed || this.value.phase.kind === "switching") return;
    if (clearQuery && this.value.query.length > 0) {
      this.dispatch({ type: "query", value: "" });
    } else {
      this.finish();
    }
  }

  dispose(): void {
    this.disposed = true;
    this.operation += 1;
  }

  private failActivation(message: string, level: "warning" | "error"): void {
    this.dispatch({ type: "failed", source: "activate", message });
    this.notify(message, level);
  }

  private notify(message: string, level: "info" | "warning" | "error"): void {
    try {
      this.host.notify?.(message, level);
    } catch {
      // Advisory UI failure must not change the outcome of setModel or reject
      // the fire-and-forget confirm handler. Errors remain visible in state.
    }
  }

  private finish(): void {
    if (this.disposed) return;
    this.dispose();
    this.callbacks.close();
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The only place that knows about the Pi registry and model activation API. */
export async function openModelSelector(
  ctx: ExtensionContext,
  pi: ExtensionAPI,
): Promise<void> {
  if (ctx.mode !== "tui") {
    if (ctx.hasUI) {
      ctx.ui.notify("Model selector UI is only available in interactive TUI mode", "warning");
    }
    return;
  }

  const catalog = new Map<string, Model<Api>>();
  let activation: Promise<boolean> | undefined;
  const host: SelectorHost = {
    async load() {
      // Await the async refresh before reading the synchronous compatibility facade.
      await ctx.modelRegistry.refresh();
      const available = ctx.modelRegistry.getAvailable();
      const entries = available.map((model): SelectorModel => ({
        key: `${model.provider}/${model.id}`,
        provider: model.provider,
        providerName: ctx.modelRegistry.getProviderDisplayName(model.provider),
        id: model.id,
        name: model.name || model.id,
        reasoning: model.reasoning ?? false,
        contextWindow: model.contextWindow,
        cost: model.cost ? { input: model.cost.input, output: model.cost.output } : undefined,
      }));
      catalog.clear();
      available.forEach((model) => { catalog.set(`${model.provider}/${model.id}`, model); });
      return {
        models: entries,
        currentKey: ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : undefined,
        notice: ctx.modelRegistry.getError(),
      };
    },
    async activate(key) {
      const model = catalog.get(key);
      if (!model) throw new Error("Model is no longer in the available catalog");
      activation = pi.setModel(model);
      return activation;
    },
    notify: (message, level) => ctx.ui.notify(cleanTerminalText(message), level),
  };

  let controller: SelectorController | undefined;
  let viewport = () => ({
    columns: process.stdout.columns || 80,
    rows: process.stdout.rows || 24,
  });
  try {
    await ctx.ui.custom<void>((tui, theme, keybindings, done) => {
      viewport = () => tui.terminal;
      let view: SelectorView;
      const current = new SelectorController(host, {
        change() {
          view?.invalidate();
          tui.requestRender();
        },
        close: () => done(),
      });
      controller = current;
      view = new SelectorView({
        getState: () => current.state,
        dispatch: (action) => current.dispatch(action),
        confirm: () => { void current.confirm(); },
        cancel: (clearQuery) => current.cancel(clearQuery),
        dispose: () => current.dispose(),
        viewport: () => tui.terminal,
        requestRender: () => tui.requestRender(),
        theme,
        keybindings,
      });
      void current.load();
      return view;
    }, {
      overlay: true,
      overlayOptions: () => {
        // Dynamic options are re-evaluated by Pi during resize.
        const terminal = viewport();
        const size = panelSize(terminal.columns, terminal.rows);
        return {
          width: size.width,
          maxHeight: size.height,
          anchor: "center",
        };
      },
    });
  } finally {
    controller?.dispose();
    // Removing the overlay cannot cancel setModel. Keep the caller's reentry
    // guard held until that host operation settles, with no late UI callbacks.
    await activation?.catch(() => {});
  }
}
