import assert from "node:assert/strict";
import test from "node:test";
import xterm from "@xterm/headless";
import { Text, TuiAltScreen, TuiMainScreen } from "@earendil-works/pi-tui";
import { panelSize } from "../src/layout.ts";
import { fixture, modelEntry } from "./helpers.mjs";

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
