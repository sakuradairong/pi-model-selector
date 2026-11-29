import assert from "node:assert/strict";
import test from "node:test";
import { computeLayout, panelSize, visibleWindow } from "../src/layout.ts";

test("layout budgets the list from terminal height rather than a fixed row count", () => {
  const short = computeLayout(44, 12);
  assert.equal(short.height, 10);
  assert.equal(short.listRows, 3);
  assert.equal(short.canInteract, true);

  const regular = computeLayout(80, 24);
  assert.equal(regular.height, 18);
  assert.equal(regular.listRows, 11);

  for (const index of [0, 10, 19]) {
    const range = visibleWindow(20, index, short.listRows);
    assert.ok(range.start <= index && index < range.end);
    assert.equal(range.end - range.start, 3);
  }
  assert.deepEqual(visibleWindow(20, 19, 3), { start: 17, end: 20 });
});

test("narrow, short and ultrawide panels retain their exact viewport budgets", () => {
  for (const columns of [20, 25, 32, 40, 44, 59, 60, 80, 96, 240, 1000]) {
    for (const rows of [6, 7, 8, 9, 10, 11, 12, 100]) {
      const size = panelSize(columns, rows);
      assert.ok(size.width <= Math.min(96, columns));
      assert.ok(size.height <= Math.min(18, rows));
      const layout = computeLayout(size.width, rows, true);
      assert.equal(layout.height, size.height);
      assert.equal(layout.canInteract, columns >= 44 && rows >= 8);
      if (layout.canInteract) assert.ok(layout.listRows >= 1);
    }
  }
});

test("visible windows include each selected row and never invent out-of-range rows", () => {
  for (let total = 0; total <= 50; total++) {
    for (let rows = 0; rows <= 18; rows++) {
      for (let selected = 0; selected < Math.max(1, total); selected++) {
        const range = visibleWindow(total, selected, rows);
        assert.ok(range.start >= 0 && range.end <= total);
        assert.equal(range.end - range.start, Math.min(total, rows));
        if (total && rows) assert.ok(range.start <= selected && selected < range.end);
      }
    }
  }
});

test("details yield to the list and unusable viewports cannot interact", () => {
  assert.equal(computeLayout(80, 24, true).detailsRows, 2);
  assert.equal(computeLayout(80, 12, true).detailsRows, 0);
  assert.equal(computeLayout(43, 24).canInteract, false);
  assert.equal(computeLayout(80, 7).canInteract, false);
  for (let rows = 1; rows <= 40; rows++) {
    for (const width of [1, 2, 30, 43, 44, 60, 80, 120]) {
      const layout = computeLayout(width, rows, true);
      assert.ok(layout.height <= rows);
      assert.ok(layout.listRows >= 0);
      if (layout.canInteract) {
        assert.equal(7 + layout.detailsRows + layout.listRows, layout.height);
        assert.ok(layout.listRows >= 1);
      }
    }
  }
  assert.deepEqual(visibleWindow(0, 0, 3), { start: 0, end: 0 });
});
