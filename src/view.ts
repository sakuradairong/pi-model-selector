import type { Theme, ThemeColor } from "@earendil-works/pi-coding-agent";
import {
  Input,
  Key,
  type KeybindingsManager,
  matchesKey,
  sliceByColumn,
  truncateToWidth,
  visibleWidth,
} from "@earendil-works/pi-tui";
import {
  getProviders,
  getVisibleModels,
  type SelectorAction,
  type SelectorModel,
  type SelectorState,
} from "./core.ts";
import { computeLayout, panelSize, visibleWindow, type SelectorLayout } from "./layout.ts";
import { cleanTerminalText as clean } from "./text.ts";

export interface SelectorViewOptions {
  getState(): SelectorState;
  dispatch(action: SelectorAction): void;
  confirm(): void;
  cancel(clearQuery?: boolean): void;
  dispose(): void;
  viewport(): { columns: number; rows: number };
  requestRender(): void;
  theme: Theme;
  keybindings: Pick<KeybindingsManager, "matches" | "getKeys">;
}

/** One view for browsing and filtering. Only input editing is owned by Input. */
export class SelectorView {
  private readonly options: SelectorViewOptions;
  private readonly input: Input;
  private hasFocus = false;
  private pasteActive = false;
  private pasteTail = "";
  private discardPaste = false;
  private renderedWidth?: number;
  private renderedRows?: number;
  private disposed = false;

  constructor(options: SelectorViewOptions) {
    this.options = options;
    this.input = new Input({ prompt: "Search: ", placeholder: "type to filter models" });
  }

  get focused(): boolean {
    return this.hasFocus;
  }

  set focused(value: boolean) {
    this.hasFocus = value;
    this.input.focused = value;
  }

  invalidate(): void {
    this.input.invalidate();
  }

  handleInput(data: string): void {
    if (this.disposed) return;
    const { keybindings, viewport } = this.options;
    const state = this.options.getState();
    const terminal = viewport();
    const width = Math.min(
      panelSize(terminal.columns, terminal.rows).width,
      this.renderedWidth ?? terminal.columns,
    );
    const rows = Math.min(terminal.rows, this.renderedRows ?? terminal.rows);
    const layout = computeLayout(width, rows, state.detailsOpen);
    const frozen = !layout.canInteract || state.phase.kind === "loading" || state.phase.kind === "switching";
    // Drain paste before any modal/viewport guards. Its controls are never
    // commands, even if loading finishes or the terminal resizes between chunks.
    if (this.pasteActive || data.includes("\x1b[200~")) {
      if (this.input.getValue() !== state.query) this.input.setValue(state.query);
      this.input.handleInput(data);
      const pasteData = this.pasteTail + data;
      this.pasteActive = !pasteData.includes("\x1b[201~");
      this.pasteTail = this.pasteActive ? pasteData.slice(-5) : "";
      this.discardPaste ||= frozen;
      if (!this.pasteActive) {
        if (this.discardPaste) this.input.setValue(state.query);
        else this.publishQuery();
        this.discardPaste = false;
      }
      this.options.requestRender();
      return;
    }
    if (state.phase.kind === "switching") return;
    const escape = matchesKey(data, Key.escape);
    const cancel = escape || keybindings.matches(data, "tui.select.cancel");
    if (!layout.canInteract) {
      if (cancel) this.options.cancel(false);
      return;
    }
    if (this.input.getValue() !== state.query) this.input.setValue(state.query);
    if (cancel) {
      this.options.cancel(escape);
      this.options.requestRender();
      return;
    }
    if (state.phase.kind === "loading") return;

    if (keybindings.matches(data, "tui.select.confirm")) {
      this.options.confirm();
    } else if (keybindings.matches(data, "tui.select.up")) {
      this.options.dispatch({ type: "move", offset: -1 });
    } else if (keybindings.matches(data, "tui.select.down")) {
      this.options.dispatch({ type: "move", offset: 1 });
    } else if (keybindings.matches(data, "tui.select.pageUp")) {
      this.options.dispatch({ type: "move", offset: -layout.listRows });
    } else if (keybindings.matches(data, "tui.select.pageDown")) {
      this.options.dispatch({ type: "move", offset: layout.listRows });
    } else if (matchesKey(data, Key.tab) || matchesKey(data, Key.shift("tab"))) {
      this.options.dispatch({
        type: "cycleScope",
        offset: matchesKey(data, Key.tab) ? 1 : -1,
      });
    } else if (matchesKey(data, Key.ctrl("u"))) {
      this.input.setValue("");
      this.options.dispatch({ type: "query", value: "" });
    } else if (matchesKey(data, "f2")) {
      this.options.dispatch({ type: "details" });
    } else {
      this.input.handleInput(data);
      if (this.input.getValue() !== state.query) {
        this.publishQuery();
      }
    }
    this.options.requestRender();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.focused = false;
    this.options.dispose();
  }

  private publishQuery(): void {
    const value = clean(this.input.getValue());
    if (value !== this.input.getValue()) this.input.setValue(value);
    this.options.dispatch({ type: "query", value });
  }

  render(width: number): string[] {
    this.renderedWidth = width;
    this.renderedRows = this.options.viewport().rows;
    const state = this.options.getState();
    const layout = computeLayout(width, this.renderedRows, state.detailsOpen);
    if (!layout.canInteract) return this.renderFallback(layout, state);

    const { theme } = this.options;
    const inner = layout.width - 2;
    const models = getVisibleModels(state);
    const selectedIndex = models.findIndex((model) => model.key === state.selectedKey);
    const selected = models[selectedIndex];
    const range = visibleWindow(models.length, selectedIndex, layout.listRows);
    const scope = state.scope === null
      ? "All"
      : getProviders(state).find((provider) => provider.id === state.scope)?.name ?? state.scope;
    const position = `${range.start > 0 ? "↑ " : ""}${selectedIndex + 1}/${models.length}${range.end < models.length ? " ↓" : ""}`;

    if (this.input.getValue() !== state.query) this.input.setValue(state.query);
    this.input.focused = this.hasFocus && state.phase.kind !== "switching";

    const lines = [
      this.border("┌", ` Model Selector ${"─".repeat(Math.max(0, inner - 16))}`, "┐", layout.width),
      this.frame(this.input.render(inner)[0] ?? "", inner),
      this.frame(twoColumn(`Provider: ${scope} [Tab]`, position, inner), inner),
      this.border("├", "─".repeat(inner), "┤", layout.width),
    ];

    let emptyMessage = "";
    if (state.phase.kind === "loading") emptyMessage = "Loading available models…";
    else if (state.phase.kind === "error" && state.phase.source === "load") {
      emptyMessage = "Unable to refresh model registry";
    } else if (models.length === 0) {
      emptyMessage = "No models match this filter.";
      if (state.models.length === 0) emptyMessage = "No available models. Configure /login.";
    }

    for (let row = 0; row < layout.listRows; row++) {
      const model = models[range.start + row];
      let content = "";
      if (emptyMessage) content = row === 0 ? theme.fg("muted", emptyMessage) : "";
      else if (model) content = this.modelRow(model, state, layout, inner);
      lines.push(this.frame(content, inner));
    }

    if (layout.detailsRows > 0) {
      const price = selected ? priceDetails(selected) : "";
      const capability = selected
        ? `Context ${formatContext(selected.contextWindow)} · Reasoning: ${selected.reasoning ? "yes" : "no"}`
        : "";
      lines.push(this.frame(theme.fg("muted", middle(price, inner)), inner));
      lines.push(this.frame(theme.fg("muted", middle(capability, inner)), inner));
    }
    lines.push(this.frame(this.statusLine(state, selected, layout), inner));
    lines.push(this.frame(theme.fg("muted", this.helpLine(state, inner)), inner));
    lines.push(this.border("└", "─".repeat(inner), "┘", layout.width));
    return lines;
  }

  private modelRow(
    model: SelectorModel,
    state: SelectorState,
    layout: SelectorLayout,
    width: number,
  ): string {
    const { theme } = this.options;
    const selected = model.key === state.selectedKey;
    const active = model.key === state.currentKey;
    const marker = `${selected ? "›" : " "}${active ? "●" : "·"}${model.reasoning ? "R" : "·"}`;
    const meta = layout.metaWidth >= 24
      ? `${priceSummary(model)} · ${formatContext(model.contextWindow)}`
      : `${formatContext(model.contextWindow)} ctx`;
    const metaWidth = layout.metaWidth;
    const nameWidth = width - 4 - (metaWidth > 0 ? metaWidth + 1 : 0);
    const tagWidth = state.scope === null ? Math.min(12, Math.floor(nameWidth * 0.25)) : 0;
    const tag = tagWidth > 0 ? `${middle(model.providerName, tagWidth)} ` : "";
    const name = middle(model.name, Math.max(1, nameWidth - visibleWidth(tag)));
    let color: ThemeColor = "text";
    if (selected) color = "accent";
    else if (active) color = "success";
    const nameCell = `${theme.fg("muted", tag)}${theme.fg(color, name)}`;
    let content = `${theme.fg(color, marker)} ${pad(nameCell, nameWidth)}`;
    if (metaWidth > 0) content += ` ${theme.fg("dim", pad(middle(meta, metaWidth), metaWidth, true))}`;
    return selected ? theme.bg("selectedBg", pad(content, width)) : content;
  }

  private statusLine(
    state: SelectorState,
    model: SelectorModel | undefined,
    layout: SelectorLayout,
  ): string {
    const { theme } = this.options;
    const width = layout.width - 2;
    if (state.phase.kind === "loading") return theme.fg("muted", "Loading model registry…");
    if (state.phase.kind === "switching") {
      return theme.fg("accent", middle(`Switching: ${state.phase.key}`, width));
    }
    if (state.phase.kind === "error") {
      return theme.fg("error", middle(`Error: ${state.phase.message}`, width));
    }
    if (state.notice) return theme.fg("warning", middle(state.notice, width));
    if (!model) return theme.fg("muted", "No model selected");
    if (state.detailsOpen && layout.detailsRows === 0) {
      const details = `I/O ${priceSummary(model)} /1M · ${formatContext(model.contextWindow)} ctx` +
        ` · R:${model.reasoning ? "yes" : "no"}`;
      return theme.fg("muted", middle(details, width));
    }
    return theme.fg("muted", middle(model.key, width));
  }

  private helpLine(state: SelectorState, width: number): string {
    if (state.phase.kind === "switching") return "Waiting for host (cannot cancel)";
    const bindings = this.options.keybindings;
    const confirm = keyLabel(bindings.getKeys("tui.select.confirm")[0]);
    const cancelKeys = bindings.getKeys("tui.select.cancel");
    const cancel = keyLabel(cancelKeys.find((key) => key === "escape") ?? cancelKeys[0]);
    const action = state.phase.kind === "error" && state.phase.source === "load" ? "Retry" : "Select";
    const parts = [`${confirm} ${action}`, `${cancel} Back`];
    // Escape is always available, even when the configured cancel chord cannot
    // fit alongside confirmation in a narrow footer.
    if (visibleWidth(parts.join(" · ")) > width) parts[1] = "Esc Back";
    for (const extra of [
      `${keyLabel(bindings.getKeys("tui.select.up")[0])}${keyLabel(bindings.getKeys("tui.select.down")[0])} Move`,
      "Tab Scope",
      "F2 Info",
      "^U Clear",
    ]) {
      if (visibleWidth([...parts, extra].join(" · ")) <= width) parts.push(extra);
    }
    return truncateToWidth(parts.join(" · "), width, "");
  }

  private renderFallback(layout: SelectorLayout, state: SelectorState): string[] {
    const waiting = state.phase.kind === "switching";
    const lines = waiting
      ? ["Switching…", "Waiting for host (cannot cancel)"]
      : ["Model Selector", "Resize: need 44 cols / 8 rows", "Esc Close"];
    return lines.slice(0, layout.height).map((line) =>
      this.options.theme.fg("warning", truncateToWidth(line, layout.width, "")),
    );
  }

  private frame(content: string, width: number): string {
    const { theme } = this.options;
    return `${theme.fg("borderMuted", "│")}${pad(truncateToWidth(content, width, ""), width)}${theme.fg("borderMuted", "│")}`;
  }

  private border(left: string, content: string, right: string, width: number): string {
    return this.options.theme.fg("borderMuted", truncateToWidth(`${left}${content}${right}`, width, ""));
  }
}

/** Keep both the identity prefix and distinguishing model/version suffix. */
function middle(text: string, width: number): string {
  const value = clean(text);
  if (visibleWidth(value) <= width) return value;
  if (width <= 1) return width > 0 ? "…" : "";
  const first = Math.ceil((width - 1) / 2);
  const last = width - first - 1;
  return `${sliceByColumn(value, 0, first, true)}…${sliceByColumn(value, visibleWidth(value) - last, last, true)}`;
}

function pad(text: string, width: number, right = false): string {
  const spaces = " ".repeat(Math.max(0, width - visibleWidth(text)));
  return right ? spaces + text : text + spaces;
}

function twoColumn(left: string, right: string, width: number): string {
  const rightWidth = visibleWidth(right);
  const leftWidth = Math.max(0, width - rightWidth - 1);
  return `${pad(middle(left, leftWidth), leftWidth)} ${right}`;
}

function keyLabel(key: string | undefined): string {
  if (!key) return "—";
  const names: Record<string, string> = {
    enter: "Enter", escape: "Esc", up: "↑", down: "↓", pageUp: "PgUp", pageDown: "PgDn",
  };
  return names[key] ?? key.replaceAll("ctrl+", "^").replaceAll("alt+", "A-")
    .replaceAll("shift+", "S-").replaceAll("super+", "Super-");
}

function formatContext(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) return "?";
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}K`;
  return String(tokens);
}

function formatPrice(value: number): string {
  if (!Number.isFinite(value) || value < 0) return "n/a";
  if (value === 0) return "free";
  return `$${Number(value.toPrecision(6))}`;
}

function priceSummary(model: SelectorModel): string {
  if (!model.cost) return "price unknown";
  if (model.cost.input === 0 && model.cost.output === 0) return "free";
  return `${formatPrice(model.cost.input)}/${formatPrice(model.cost.output)}`;
}

function priceDetails(model: SelectorModel): string {
  if (!model.cost) return "Price unknown";
  return `In ${formatPrice(model.cost.input)} · Out ${formatPrice(model.cost.output)} /1M tokens`;
}
