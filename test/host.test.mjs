import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { setImmediate as nextTurn } from "node:timers/promises";
import { discoverAndLoadExtensions } from "@earendil-works/pi-coding-agent";
import { Key, KeybindingsManager, TUI_KEYBINDINGS } from "@earendil-works/pi-tui";
import { plainTheme } from "./helpers.mjs";

const agentDir = await mkdtemp(join(tmpdir(), "selector-host-test-"));
const loaded = await discoverAndLoadExtensions(
  [resolve("src/index.ts")], process.cwd(), agentDir,
);
test.after(async () => { await rm(agentDir, { recursive: true, force: true }); });
assert.deepEqual(loaded.errors, []);
assert.equal(loaded.extensions.length, 1);
const extension = loaded.extensions[0];
const model = {
  provider: "compat-test", id: "test-chat", name: "Test Chat",
  api: "openai-completions", baseUrl: "http://127.0.0.1:1",
  reasoning: true, input: ["text"], contextWindow: 128000, maxTokens: 8192,
  cost: { input: 0.00001, output: 2, cacheRead: 0, cacheWrite: 0 },
};

function context(options = {}) {
  const calls = [];
  const terminal = { columns: 80, rows: 24 };
  const ctx = {
    mode: options.mode ?? "tui",
    hasUI: options.hasUI ?? true,
    model,
    modelRegistry: {
      refresh: async () => { calls.push(["refresh"]); await options.refresh?.(); },
      getAvailable: () => { calls.push(["getAvailable"]); return options.models ?? [model]; },
      getProviderDisplayName: () => "Compat Provider",
      getError: () => options.registryError,
    },
    ui: {
      theme: plainTheme,
      notify: (...args) => calls.push(["notify", ...args]),
      setStatus: (...args) => calls.push(["status", ...args]),
      custom: async (factory, overlayOptions) => {
        calls.push(["custom", overlayOptions]);
        let done;
        const completion = new Promise((resolve) => { done = resolve; });
        const component = await factory(
          { terminal, requestRender() {} },
          plainTheme,
          new KeybindingsManager(TUI_KEYBINDINGS),
          () => { calls.push(["done"]); done(); },
        );
        try {
          await options.interact(component, terminal, overlayOptions);
          await completion;
        } finally {
          component.dispose?.();
        }
      },
    },
  };
  return { ctx, calls };
}

test("official loader keeps all aliases, shortcut and TUI-only session status", async () => {
  assert.deepEqual([...extension.commands.keys()].sort(),
    ["model-selector", "ms", "select-model", "wow-model"]);
  assert.equal(extension.shortcuts.has(Key.ctrlShift("m")), true);
  for (const mode of ["tui", "rpc", "sdk"]) {
    const { ctx, calls } = context({ mode });
    for (const handler of extension.handlers.get("session_start")) {
      await handler({ type: "session_start" }, ctx);
    }
    assert.equal(calls.length, mode === "tui" ? 1 : 0);
  }
});

test("non-TUI commands never open a terminal dialog or read the registry", async () => {
  for (const [mode, hasUI] of [["rpc", true], ["sdk", false]]) {
    const { ctx, calls } = context({ mode, hasUI });
    await extension.commands.get("ms").handler("", ctx);
    assert.equal(calls.some(([kind]) => kind === "custom" || kind === "refresh"), false);
    assert.equal(calls.length, hasUI ? 1 : 0);
  }
});

test("the dialog opens before refresh completes and cancelling does not wait for it", async () => {
  let release;
  const pending = new Promise((resolve) => { release = resolve; });
  const { ctx, calls } = context({
    refresh: () => pending,
    interact(component, terminal, options) {
      assert.equal(options.overlay, true);
      assert.match(component.render(76).join("\n"), /Loading/);
      const normal = options.overlayOptions();
      assert.equal(normal.width, 76);
      assert.equal(normal.maxHeight, 18);
      terminal.rows = 12;
      assert.equal(options.overlayOptions().maxHeight, 10);
      component.handleInput("\x1b");
    },
  });
  const operation = extension.commands.get("ms").handler("", ctx);
  try {
    assert.equal(calls[0]?.[0], "custom", "UI must open before any awaited refresh");
    await operation;
    assert.equal(calls.filter(([kind]) => kind === "done").length, 1);
  } finally {
    release();
    await operation.catch(() => {});
    await nextTurn();
  }
});

test("all aliases and the shortcut render the refreshed catalog and cancel cleanly", async () => {
  const handlers = [
    ...[...extension.commands.values()].map((command) => (ctx) => command.handler("", ctx)),
    (ctx) => extension.shortcuts.get(Key.ctrlShift("m")).handler(ctx),
  ];
  for (const handler of handlers) {
    const { ctx, calls } = context({
      async interact(component) {
        await nextTurn();
        const text = component.render(76).join("\n");
        assert.match(text, /Test Chat/);
        component.handleInput("\x1bOQ");
        assert.match(component.render(76).join("\n"), /\$0\.00001/);
        component.handleInput("\x1b");
      },
    });
    await handler(ctx);
    assert.deepEqual(calls.slice(0, 3).map(([kind]) => kind),
      ["custom", "refresh", "getAvailable"]);
    assert.equal(calls.filter(([kind]) => kind === "done").length, 1);
  }
});

test("an empty catalog opens an informative cancellable dialog and never activates", async () => {
  let activations = 0;
  loaded.runtime.setModel = async () => { activations += 1; return true; };
  const { ctx } = context({
    models: [],
    async interact(component) {
      await nextTurn();
      assert.match(component.render(76).join("\n"), /No available models/);
      component.handleInput("\r");
      await nextTurn();
      assert.equal(activations, 0);
      component.handleInput("\x1b");
    },
  });
  await extension.commands.get("ms").handler("", ctx);
});

test("a registry exception stays inside the dialog and Enter retries", async () => {
  let attempts = 0;
  const { ctx } = context({
    refresh: async () => {
      attempts += 1;
      if (attempts === 1) throw new Error("temporary registry failure");
    },
    async interact(component) {
      await nextTurn();
      assert.match(component.render(76).join("\n"), /Error:/);
      assert.match(component.render(76).join("\n"), /Enter Retry/);
      component.handleInput("\r");
      await nextTurn();
      assert.match(component.render(76).join("\n"), /Test Chat/);
      assert.equal(attempts, 2);
      component.handleInput("\x1b");
    },
  });
  await extension.commands.get("ms").handler("", ctx);
});

test("host activation success, false and exceptions have the expected lifecycle", async () => {
  for (const outcome of [true, false, new Error("expired token")]) {
    const selected = [];
    loaded.runtime.setModel = async (value) => {
      selected.push(value);
      if (outcome instanceof Error) throw outcome;
      return outcome;
    };
    const { ctx, calls } = context({
      async interact(component) {
        await nextTurn();
        component.handleInput("\r");
        await nextTurn();
        assert.deepEqual(selected, [model]);
        if (outcome !== true) {
          assert.match(component.render(76).join("\n"), /Error:/);
          component.handleInput("\x1b");
        }
      },
    });
    await extension.commands.get("ms").handler("", ctx);
    assert.equal(calls.filter(([kind]) => kind === "done").length, 1);
    assert.equal(calls.some(([kind]) => kind === "notify"), true);
  }
});

test("reentrant commands do not stack dialogs and a later invocation is allowed", async () => {
  let dialogs = 0;
  const { ctx } = context({
    async interact(component) {
      dialogs += 1;
      await extension.commands.get("wow-model").handler("", ctx);
      component.handleInput("\x1b");
    },
  });
  await extension.commands.get("ms").handler("", ctx);
  assert.equal(dialogs, 1);
  await extension.commands.get("select-model").handler("", ctx);
  assert.equal(dialogs, 2);
});

test("registry configuration warnings are visible without hiding the available models", async () => {
  const { ctx } = context({
    registryError: "Some model configuration was ignored",
    async interact(component) {
      await nextTurn();
      const text = component.render(76).join("\n");
      assert.match(text, /Test Chat/);
      assert.match(text, /configuration was ignored/);
      component.handleInput("\x1b");
    },
  });
  await extension.commands.get("ms").handler("", ctx);
});

test("model identities and host errors cannot inject terminal controls through notifications", async () => {
  const hostile = { ...model, id: "model\x1b[2J\x1b]0;forged-title\x07\r\nend" };
  for (const outcome of [true, false, new Error("failed\x1b[2J\x07\r\nend")]) {
    loaded.runtime.setModel = async (value) => {
      assert.equal(value, hostile, "activation must retain the original identity");
      if (outcome instanceof Error) throw outcome;
      return outcome;
    };
    const { ctx, calls } = context({
      models: [hostile],
      async interact(component) {
        await nextTurn();
        component.handleInput("\r");
        await nextTurn();
        if (outcome !== true) component.handleInput("\x1b");
      },
    });
    await extension.commands.get("ms").handler("", ctx);
    const notices = calls.filter(([kind]) => kind === "notify");
    assert.equal(notices.length, 1);
    assert.doesNotMatch(notices[0][1], /[\x00-\x1f\x7f-\x9f]/);
  }
});

test("opening errors are safe terminal text and release the reentry guard", async () => {
  const { ctx, calls } = context({ interact(component) { component.handleInput("\x1b"); } });
  const custom = ctx.ui.custom;
  ctx.ui.custom = async () => { throw new Error("open\x1b[2J\x07\nfailed"); };
  await extension.commands.get("ms").handler("", ctx);
  assert.doesNotMatch(calls.find(([kind]) => kind === "notify")[1], /[\x00-\x1f\x7f-\x9f]/);
  ctx.ui.custom = custom;
  await extension.commands.get("ms").handler("", ctx);
  assert.equal(calls.filter(([kind]) => kind === "done").length, 1);
});

test("host disposal during activation keeps the reentry guard until setModel settles", async () => {
  for (const outcome of [true, false, new Error("late activation failure")]) {
    let settle;
    const activation = new Promise((resolve, reject) => {
      settle = () => outcome instanceof Error ? reject(outcome) : resolve(outcome);
    });
    loaded.runtime.setModel = () => activation;
    const { ctx, calls } = context({ interact(component) { component.handleInput("\x1b"); } });
    const custom = ctx.ui.custom;
    let first;
    ctx.ui.custom = async (factory) => {
      first = factory({ terminal: { columns: 80, rows: 24 }, requestRender() {} },
        plainTheme, new KeybindingsManager(TUI_KEYBINDINGS), () => {});
      await nextTurn();
      first.handleInput("\r");
      assert.match(first.render(76).join("\n"), /Switching:/);
      first.dispose(); // Host can remove a component without the selector's done().
    };
    const opening = extension.commands.get("ms").handler("", ctx);
    try {
      await nextTurn();
      await nextTurn();
      ctx.ui.custom = custom;
      await extension.shortcuts.get(Key.ctrlShift("m")).handler(ctx);
      assert.equal(calls.filter(([kind]) => kind === "custom").length, 0,
        "an uncancellable model switch must not overlap a new dialog");
    } finally {
      settle();
      await opening;
    }
    assert.equal(calls.filter(([kind]) => kind === "notify").length, 0, "no late UI effects");
    await extension.commands.get("ms").handler("", ctx);
    assert.equal(calls.filter(([kind]) => kind === "custom").length, 1);
  }
});
