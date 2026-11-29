import assert from "node:assert/strict";
import test from "node:test";
import xterm from "@xterm/headless";
import { Text, TuiAltScreen, TuiMainScreen, visibleWidth } from "@earendil-works/pi-tui";
import { panelSize } from "../src/layout.ts";
import { fixture, modelEntry, plainTheme } from "./helpers.mjs";

/** A real ANSI parser behind Pi's Terminal interface. Never touches process stdin. */
class VirtualTerminal {
  constructor(columns, rows) {
    this.vt = new xterm.Terminal({
      cols: columns, rows, scrollback: 1000, allowProposedApi: true,
    });
    this.waiters = new Set();
  }
  start(onInput, onResize) { this.onInput = onInput; this.onResize = onResize; }
  stop() {}
  drainInput() { return Promise.resolve(); }
  write(data) {
    this.vt.write(data, () => {
      for (const waiter of this.waiters) {
        try {
          if (waiter.predicate(this.lines())) waiter.resolve();
        } catch (error) {
          waiter.reject(error);
        }
      }
    });
  }
  get columns() { return this.vt.cols; }
  get rows() { return this.vt.rows; }
  get kittyProtocolActive() { return false; }
  moveBy(lines) {
    if (lines) this.write(`\x1b[${Math.abs(lines)}${lines > 0 ? "B" : "A"}`);
  }
  hideCursor() { this.write("\x1b[?25l"); }
  showCursor() { this.write("\x1b[?25h"); }
  clearLine() { this.write("\x1b[2K"); }
  clearFromCursor() { this.write("\x1b[J"); }
  clearScreen() { this.write("\x1b[2J\x1b[H"); }
  setTitle() {}
  setProgress() {}
  setProgramStatus() {}
  flush() { return new Promise((resolve) => this.vt.write("", resolve)); }
  lines() {
    const buffer = this.vt.buffer.active;
    return Array.from({ length: this.rows }, (_, row) =>
      buffer.getLine(buffer.viewportY + row)?.translateToString(true) ?? "");
  }
  waitFor(predicate) {
    return new Promise((resolve, reject) => {
      const finish = (callback, value) => {
        clearTimeout(timer);
        this.waiters.delete(waiter);
        callback(value);
      };
      const waiter = {
        predicate,
        resolve: () => finish(resolve),
        reject: (error) => finish(reject, error),
      };
      const timer = setTimeout(() => waiter.reject(
        new Error(`No matching ANSI frame:\n${this.lines().join("\n")}`),
      ), 5000);
      this.waiters.add(waiter);
    });
  }
}

test("actual regular and fullscreen overlays retain input, selected row and help", async (t) => {
  for (const [mode, Renderer] of [["regular", TuiMainScreen], ["fullscreen", TuiAltScreen]]) {
    for (const columns of [44, 60, 80, 120]) {
      for (const rows of [8, 12, 24, 40]) {
        await t.test(`${mode} ${columns}x${rows}`, async () => {
          const terminal = new VirtualTerminal(columns, rows);
          const tui = new Renderer(terminal, true);
          const f = await fixture({ columns, rows, currentKey: "openai/gpt-model-19" });
          const size = panelSize(columns, rows);
          try {
            tui.addChild(new Text("Existing conversation", 0, 0));
            tui.showOverlay(f.view, {
              width: size.width, maxHeight: size.height, anchor: "center",
            });
            const frame = terminal.waitFor((lines) =>
              lines.some((line) => /›●R.*gpt-model-19/.test(line)));
            tui.start();
            tui.renderNow(true);
            await frame;
            await terminal.flush();
            const screen = terminal.lines();
            assert.ok(screen.some((line) => line.includes("Model Selector")));
            assert.ok(screen.some((line) => line.includes("Search:")));
            assert.ok(screen.some((line) => line.includes("Provider: All")));
            assert.ok(screen.some((line) => /Enter.*Select.*Esc.*Back/.test(line)));
            const cursorRow = terminal.vt.buffer.active.cursorY;
            assert.match(screen[cursorRow], /Search:/, "IME cursor follows the actual input");
          } finally {
            tui.stop();
            f.view.dispose();
            await terminal.flush();
            terminal.vt.dispose();
          }
        });
      }
    }
  }
});

test("ANSI, CJK, combining text and flag emoji preserve exact xterm cell boundaries", async () => {
  // xterm's built-in Unicode 6 table and Pi agree on these fixture widths.
  // ZWJ emoji are tested separately for grapheme integrity, not against this
  // legacy emulator's incompatible single-codepoint width table.
  const attack = "\x1b[2J\x1b]0;forged-title\x07\x1bPpayload\x1b\\\r\n\t\x9b2J";
  const models = [modelEntry(0, {
    key: `企业/${attack}${"模型".repeat(40)}-v9`,
    providerName: `${attack}企业${"提供商".repeat(30)}`,
    name: `${attack}${"中文🇨🇳e\u0301".repeat(30)}-v9`,
  })];
  const theme = { ...plainTheme,
    fg: (_token, value) => `\x1b[36m${value}\x1b[39m`,
    bg: (_token, value) => `\x1b[44m${value}\x1b[49m`,
  };
  for (const [columns, rows] of [[44, 8], [45, 10], [60, 12], [80, 24], [96, 40]]) {
    for (const phase of ["ready", "notice", "error"]) {
      const f = await fixture({ models, columns, rows, theme });
      if (phase === "notice") f.controller.dispatch({ type: "loaded", models,
        currentKey: models[0].key, notice: attack + "警告" });
      if (phase === "error") f.controller.dispatch({ type: "failed", source: "activate", message: attack + "失败" });
      const lines = f.view.render(columns);
      const terminal = new VirtualTerminal(columns, rows);
      const tui = new TuiAltScreen(terminal, true);
      let bells = 0;
      let titles = 0;
      terminal.vt.onBell(() => { bells += 1; });
      terminal.vt.onTitleChange(() => { titles += 1; });
      try {
        // Input output includes Pi-owned cursor metadata (expanded in 1.3).
        // Only the real renderer may turn those component lines into ANSI.
        tui.showOverlay(f.view, { width: columns, maxHeight: lines.length, anchor: "top-left" });
        const frame = terminal.waitFor((screen) => screen[lines.length - 1]?.endsWith("┘"));
        tui.start();
        tui.renderNow(true);
        await frame;
        await terminal.flush();
        assert.equal(bells, 0);
        assert.equal(titles, 0);
        for (let row = 0; row < lines.length; row++) {
          assert.ok(visibleWidth(lines[row]) <= columns);
          const actual = terminal.vt.buffer.active.getLine(row);
          assert.equal(actual.isWrapped, false, `unexpected wrap at row ${row}`);
          assert.match(actual.getCell(columns - 1).getChars(), /^[│┐┤┘]$/,
            `right border shifted at ${columns}x${rows} row ${row}`);
          assert.doesNotMatch(actual.translateToString(), /\ufffd/);
        }
        assert.match(terminal.vt.buffer.active.getLine(4).translateToString(), /›●R.*-v9/);
        assert.match(terminal.lines()[terminal.vt.buffer.active.cursorY], /Search:/);
      } finally {
        tui.stop();
        f.view.dispose();
        await terminal.flush();
        terminal.vt.dispose();
      }
    }
  }
});

test("real overlays fit 20–40 column fallbacks and a 240 column short screen", async (t) => {
  for (const [mode, Renderer] of [["regular", TuiMainScreen], ["fullscreen", TuiAltScreen]]) {
    for (const [columns, rows] of [[20, 6], [30, 8], [40, 10], [240, 10]]) {
      await t.test(`${mode} ${columns}x${rows}`, async () => {
        const terminal = new VirtualTerminal(columns, rows);
        const tui = new Renderer(terminal);
        const f = await fixture({ columns, rows });
        const size = panelSize(columns, rows);
        try {
          tui.showOverlay(f.view, { width: size.width, maxHeight: size.height, anchor: "center" });
          const frame = terminal.waitFor((lines) => lines.some((line) =>
            line.includes(columns < 44 ? "Esc Close" : "Enter Select")));
          tui.start();
          tui.renderNow(true);
          await frame;
          await terminal.flush();
          assert.ok(terminal.lines().every((line) => visibleWidth(line) <= columns));
          if (columns < 44) {
            f.view.handleInput("\r");
            assert.deepEqual(f.selected, []);
          } else {
            assert.ok(terminal.lines().some((line) => /›●R.*gpt-model-00/.test(line)));
          }
        } finally {
          tui.stop();
          f.view.dispose();
          await terminal.flush();
          terminal.vt.dispose();
        }
      });
    }
  }
});

test("actual undersized overlays show only a safe fallback", async (t) => {
  for (const [mode, Renderer] of [["regular", TuiMainScreen], ["fullscreen", TuiAltScreen]]) {
    await t.test(mode, async () => {
      const terminal = new VirtualTerminal(30, 5);
      const tui = new Renderer(terminal);
      const f = await fixture({ columns: 30, rows: 5 });
      try {
        tui.showOverlay(f.view, { width: 30, maxHeight: 5 });
        const frame = terminal.waitFor((lines) => lines.some((line) => line.includes("Resize:")));
        tui.start();
        tui.renderNow(true);
        await frame;
        f.view.handleInput("\x1b[B");
        f.view.handleInput("\r");
        assert.deepEqual(f.selected, []);
        f.view.handleInput("\x1b");
        assert.equal(f.closed(), 1);
      } finally {
        tui.stop();
        f.view.dispose();
        await terminal.flush();
        terminal.vt.dispose();
      }
    });
  }
});

test("real overlays survive shrink with wide text and preserve selection on expansion", async (t) => {
  for (const [mode, Renderer] of [["regular", TuiMainScreen], ["fullscreen", TuiAltScreen]]) {
    await t.test(mode, async () => {
      const terminal = new VirtualTerminal(80, 40);
      const tui = new Renderer(terminal, true);
      const models = [modelEntry(0, {
        name: "中文模型 👨‍👩‍👧‍👦 e\u0301 version-final",
      })];
      const f = await fixture({ models, columns: 80, rows: 40 });
      try {
        tui.showOverlay(f.view, { width: 76, maxHeight: 18 });
        const initial = terminal.waitFor((lines) => lines.some((line) => line.includes("version-final")));
        tui.start();
        tui.renderNow(true);
        await initial;

        f.viewport.columns = 44;
        f.viewport.rows = 12;
        terminal.vt.resize(44, 12);
        const shrunk = terminal.waitFor((lines) =>
          lines.some((line) => line.includes("›●R")) &&
          lines.some((line) => /Enter.*Select.*Esc/.test(line)));
        terminal.onResize();
        tui.renderNow(true);
        await shrunk;
        assert.equal(f.controller.state.selectedKey, models[0].key);

        f.viewport.columns = 80;
        f.viewport.rows = 40;
        terminal.vt.resize(80, 40);
        const expanded = terminal.waitFor((lines) => lines.some((line) =>
          line.includes("version-final") && line.includes("›●R")));
        terminal.onResize();
        tui.renderNow(true);
        await expanded;
      } finally {
        tui.stop();
        f.view.dispose();
        await terminal.flush();
        terminal.vt.dispose();
      }
    });
  }
});
