import assert from "node:assert/strict";
import { stripVTControlCharacters } from "node:util";
import test from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import { CURSOR_MARKER, visibleWidth } from "@earendil-works/pi-tui";
import { fixture, modelEntry } from "./helpers.mjs";

test("the compact list fits its budget and propagates focus to the real input", async () => {
  const { view } = await fixture();
  const lines = view.render(80);
  const text = stripVTControlCharacters(lines.join("\n"));
  assert.equal(lines.length, 18);
  assert.ok(lines.every((line) => visibleWidth(line) <= 80));
  assert.match(text, /Provider: All/);
  assert.match(text, /›●R.*gpt-model-00/);
  assert.match(text, /Enter.*Select/);
  assert.match(text, /Esc.*Back/);
  assert.ok(lines.some((line) => line.includes(CURSOR_MARKER)));

  view.focused = false;
  assert.ok(view.render(80).every((line) => !line.includes(CURSOR_MARKER)));
});

test("typing filters the same list and confirmation activates the visible result", async () => {
  const { view, selected, closed } = await fixture();
  view.handleInput("gpt-model-19");
  const text = stripVTControlCharacters(view.render(80).join("\n"));
  assert.match(text, /›·R.*gpt-model-19/);
  assert.doesNotMatch(text, /gpt-model-00/);
  view.handleInput("\r");
  await nextTurn();
  assert.deepEqual(selected, ["openai/gpt-model-19"]);
  assert.equal(closed(), 1);
});

test("provider scope remains visible, preserves the query and cycles through All", async () => {
  const models = [
    modelEntry(0, { key: "left/gpt-left", provider: "left", providerName: "Enterprise Provider West" }),
    modelEntry(1, { key: "middle/gpt-middle", provider: "middle", providerName: "Middle Active Provider" }),
    modelEntry(2, { key: "right/gpt-right", provider: "right", providerName: "Enterprise Provider East" }),
  ];
  const { view, controller } = await fixture({ models, columns: 44 });
  view.handleInput("gpt");
  view.handleInput("\t");
  const scope = controller.state.scope;
  assert.notEqual(scope, null);
  assert.equal(controller.state.query, "gpt");
  assert.match(view.render(44)[2], /Provider:/);
  assert.doesNotMatch(view.render(44)[2], /more/);
  view.handleInput("\x1b[Z");
  assert.equal(controller.state.scope, null);
});

test("Escape clears before closing, Ctrl+U clears the full edited query, Ctrl+C closes", async () => {
  const { view, controller, closed } = await fixture();
  view.handleInput("hello");
  view.handleInput("\x1b");
  assert.equal(controller.state.query, "");
  assert.equal(closed(), 0);
  view.handleInput("query");
  view.handleInput("\x1b[D");
  view.handleInput("\x15");
  assert.equal(controller.state.query, "");
  view.handleInput("other");
  view.handleInput("\x03");
  assert.equal(closed(), 1);

  const second = await fixture();
  second.view.handleInput("\x1b");
  assert.equal(second.closed(), 1);
});

test("a tiny or newly shrunk viewport cannot change or confirm invisible models", async () => {
  for (const [columns, rows] of [[30, 24], [80, 7]]) {
    const f = await fixture();
    f.viewport.columns = columns;
    f.viewport.rows = rows;
    const key = f.controller.state.selectedKey;
    for (const input of ["\x1b[B", "\t", "gpt", "\r"]) f.view.handleInput(input);
    assert.equal(f.controller.state.selectedKey, key);
    assert.equal(f.controller.state.query, "");
    assert.deepEqual(f.selected, []);
    const lines = f.view.render(columns);
    assert.ok(lines.length <= rows);
    assert.match(lines.join("\n"), /Resize/);
    f.view.handleInput("\x1b");
    assert.equal(f.closed(), 1);
  }
});

test("page navigation follows the actual short viewport and retains selection after resize", async () => {
  const { view, controller, viewport } = await fixture({ rows: 12 });
  view.handleInput("\x1b[6~");
  assert.equal(controller.state.selectedKey, "openai/gpt-model-03");
  view.handleInput("\x1b[A");
  assert.equal(controller.state.selectedKey, "openai/gpt-model-02");
  viewport.rows = 24;
  assert.match(view.render(80).join("\n"), /›·R.*gpt-model-02/);
  view.handleInput("\x1b[5~");
  assert.equal(controller.state.selectedKey, "openai/gpt-model-11");
});

test("expanding a short terminal only enables selection after the list is drawn", async () => {
  const { view, viewport, selected, controller } = await fixture({ rows: 7 });
  viewport.rows = 24;
  view.handleInput("\x1b[B");
  view.handleInput("\r");
  assert.equal(controller.state.selectedKey, "openai/gpt-model-00");
  assert.deepEqual(selected, []);
  view.render(80);
  view.handleInput("\r");
  assert.deepEqual(selected, ["openai/gpt-model-00"]);
});

test("custom selection keybindings drive navigation and appear in help", async () => {
  const { view, selected, controller } = await fixture({
    bindings: {
      "tui.select.down": "ctrl+n",
      "tui.select.up": "ctrl+p",
      "tui.select.confirm": "ctrl+y",
      "tui.select.cancel": "ctrl+q",
    },
  });
  view.handleInput("\x0e");
  assert.equal(controller.state.selectedKey, "openai/gpt-model-01");
  view.handleInput("\r");
  assert.deepEqual(selected, [], "unbound Enter must not submit through Input");
  const help = view.render(80).at(-2);
  assert.match(help, /\^y Select/);
  assert.match(help, /\^q Back/);
  view.handleInput("\x19");
  await nextTurn();
  assert.deepEqual(selected, ["openai/gpt-model-01"]);
});

test("native Input handles Kitty printable keys and whole Unicode grapheme deletion", async () => {
  const { view, controller } = await fixture();
  view.handleInput("\x1b[97u");
  assert.equal(controller.state.query, "a");
  view.handleInput("\x1b[127u");
  assert.equal(controller.state.query, "");
  for (const text of ["中文", "e\u0301", "👨‍👩‍👧‍👦"]) {
    view.handleInput(text);
    assert.equal(controller.state.query, text);
    view.handleInput("\x7f");
    assert.equal(controller.state.query, text === "中文" ? "中" : "");
    view.handleInput("\x15");
  }
  view.handleInput("\x1b[97;6u");
  assert.equal(controller.state.query, "");
});

test("native bracketed paste is safe across chunks and never submits pasted newlines", async () => {
  for (const chunks of [
    ["\x1b[200~gpt-model-19\r\n\x1b[201~"],
    ["\x1b[200~gpt-", "model-", "19\r", "\n\x1b[201~"],
    ["\x1b[200~gpt-model-19", "\x1b[20", "1~"],
  ]) {
    const { view, controller, selected } = await fixture();
    for (const chunk of chunks) view.handleInput(chunk);
    assert.equal(controller.state.query, "gpt-model-19");
    assert.deepEqual(selected, []);
    assert.match(view.render(80).join("\n"), /›·R.*gpt-model-19/);
    view.handleInput("\r");
    await nextTurn();
    assert.deepEqual(selected, ["openai/gpt-model-19"]);
  }
});

test("a paste spanning a load or resize cannot trigger selector commands", async () => {
  const f = await fixture({ autoLoad: false });
  f.view.handleInput("\x1b[200~");
  await f.controller.load();
  f.view.handleInput("\r");
  f.view.handleInput("\x1b[201~");
  assert.deepEqual(f.selected, []);

  f.view.handleInput("\x1b[200~gpt-");
  f.viewport.rows = 7;
  f.view.handleInput("\x1b");
  f.view.handleInput("\x1b[201~");
  assert.equal(f.closed(), 0);
  assert.equal(f.controller.state.query, "");
  f.viewport.rows = 24;
  f.view.render(80);
  f.view.handleInput("\r");
  assert.deepEqual(f.selected, ["openai/gpt-model-00"]);
});

test("waiting and failure have explicit feedback without changing dialog height", async () => {
  let finish;
  const activation = new Promise((resolve) => { finish = resolve; });
  const { view, selected, closed, controller } = await fixture({
    activate: () => activation,
  });
  const height = view.render(80).length;
  view.handleInput("\r");
  view.handleInput("\r");
  view.handleInput("\x1b");
  view.handleInput("other");
  const waiting = view.render(80);
  assert.equal(waiting.length, height);
  assert.match(waiting.join("\n"), /Switching:/);
  assert.match(waiting.join("\n"), /cannot cancel/);
  assert.equal(closed(), 0);
  assert.equal(controller.state.query, "");
  assert.deepEqual(selected, ["openai/gpt-model-00"]);
  finish(false);
  await nextTurn();
  const failed = view.render(80);
  assert.equal(failed.length, height);
  assert.match(failed.join("\n"), /Error:/);
  view.handleInput("\x1b");
  assert.equal(closed(), 1);
});

test("details expose price units and keep long version suffixes distinguishable", async () => {
  const models = ["variant-A", "variant-B"].map((suffix, index) => modelEntry(index, {
    key: `openai/${"long-name-".repeat(12)}${suffix}`,
    name: `${"long-name-".repeat(12)}${suffix}`,
  }));
  const { view } = await fixture({ models, columns: 60 });
  assert.match(view.render(60).join("\n"), /variant-A/);
  view.handleInput("\x1b[B");
  assert.match(view.render(60).join("\n"), /variant-B/);
  view.handleInput("\x1bOQ");
  const lines = view.render(60);
  assert.equal(lines.length, 18);
  assert.match(lines.join("\n"), /\/1M tokens/);
  assert.match(lines.join("\n"), /Reasoning: yes/);
});

test("short layouts retain price, context and reasoning in the shared details line", async () => {
  const { view } = await fixture({
    columns: 44, rows: 12,
    load: async () => ({ models: [modelEntry()], notice: "Registry warning" }),
  });
  assert.match(view.render(44).at(-3), /Registry warning/);
  view.handleInput("\x1bOQ");
  const lines = view.render(44);
  assert.equal(lines.length, 10);
  assert.match(lines.join("\n"), /I\/O \$1\.25\/\$10 \/1M.*400K ctx.*R:yes/);
  view.handleInput("\x1bOQ");
  assert.match(view.render(44).at(-3), /Registry warning/);
});

test("normal, search, empty, details and error layouts fit the viewport matrix", async () => {
  for (const columns of [1, 2, 30, 43, 44, 60, 80, 120]) {
    for (const rows of [1, 7, 8, 12, 24, 40]) {
      const f = await fixture({ columns, rows });
      for (const action of [
        undefined,
        { type: "query", value: "gpt" },
        { type: "query", value: "not-a-model" },
        { type: "details" },
        { type: "failed", source: "activate", message: "✖ 认证失败 / auth failed" },
      ]) {
        if (action) f.controller.dispatch(action);
        const lines = f.view.render(columns);
        assert.ok(lines.length <= rows, `${columns}x${rows}: height ${lines.length}`);
        assert.ok(lines.every((line) => visibleWidth(line) <= columns), `${columns}x${rows}: width`);
        if (columns >= 44 && rows >= 8) {
          assert.match(lines.at(-2), /Enter.*Select/);
          assert.match(lines.at(-2), /Esc.*Back/);
        }
      }
    }
  }
});

test("pasted terminal control sequences are text-sanitized before entering selector state", async () => {
  const { view, controller } = await fixture();
  view.handleInput("\x1b[200~gpt\x1b[31m-model\x1b[0m\x07\x1b[201~");
  assert.equal(controller.state.query, "gpt-model");
  assert.doesNotMatch(controller.state.query, /[\x00-\x1f\x7f-\x9f]/);
});
