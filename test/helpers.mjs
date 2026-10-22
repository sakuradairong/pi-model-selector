import { KeybindingsManager, TUI_KEYBINDINGS } from "@earendil-works/pi-tui";
import { SelectorController } from "../src/selector.ts";
import { SelectorView } from "../src/view.ts";

export function modelEntry(index = 0, overrides = {}) {
  const id = `gpt-model-${String(index).padStart(2, "0")}`;
  return {
    key: `openai/${id}`,
    provider: "openai",
    providerName: "OpenAI",
    id,
    name: id,
    reasoning: true,
    contextWindow: 400000,
    cost: { input: 1.25, output: 10 },
    ...overrides,
  };
}

export const plainTheme = {
  fg: (_token, text) => text,
  bg: (_token, text) => text,
  bold: (text) => text,
  inverse: (text) => text,
};

export async function fixture(options = {}) {
  const models = options.models ?? Array.from({ length: 20 }, (_, i) => modelEntry(i));
  const viewport = { columns: options.columns ?? 80, rows: options.rows ?? 24 };
  const selected = [];
  const notifications = [];
  let closed = 0;
  let view;
  const controller = new SelectorController({
    load: options.load ?? (async () => ({
      models,
      currentKey: options.currentKey ?? models[0]?.key,
    })),
    activate: async (key) => {
      selected.push(key);
      return options.activate ? options.activate(key) : true;
    },
    notify: (...notice) => notifications.push(notice),
  }, {
    change() { view?.invalidate(); },
    close() { closed += 1; },
  });
  const keybindings = new KeybindingsManager(TUI_KEYBINDINGS, options.bindings);
  view = new SelectorView({
    getState: () => controller.state,
    dispatch: (action) => controller.dispatch(action),
    confirm: () => { void controller.confirm(); },
    cancel: (clearQuery) => controller.cancel(clearQuery),
    dispose: () => controller.dispose(),
    viewport: () => viewport,
    requestRender() {},
    theme: options.theme ?? plainTheme,
    keybindings,
  });
  view.focused = true;
  if (options.autoLoad !== false) await controller.load();
  view.render(viewport.columns);
  return {
    controller, view, models, viewport, selected, notifications, keybindings,
    closed: () => closed,
  };
}
