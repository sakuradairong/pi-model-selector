import assert from "node:assert/strict";
import test from "node:test";
import {
  createSelectorState,
  getSelectedModel,
  getVisibleModels,
  reduceSelectorState,
} from "../src/core.ts";

export function entry(provider, id, options = {}) {
  return {
    key: `${provider}/${id}`,
    provider,
    providerName: provider === "openai" ? "OpenAI" : "Anthropic",
    id,
    name: id,
    reasoning: false,
    contextWindow: 128000,
    cost: { input: 1, output: 2 },
    ...options,
  };
}

test("opening the unified list locates the active model across all providers", () => {
  const state = reduceSelectorState(createSelectorState(), {
    type: "loaded",
    models: [
      entry("openai", "z-model"),
      entry("anthropic", "claude"),
      entry("openai", "a-model"),
    ],
    currentKey: "openai/z-model",
  });

  assert.equal(state.scope, null);
  assert.deepEqual(getVisibleModels(state).map((model) => model.key), [
    "anthropic/claude",
    "openai/a-model",
    "openai/z-model",
  ]);
  assert.equal(getSelectedModel(state)?.key, "openai/z-model");
  assert.equal(state.phase.kind, "ready");
});

test("query and provider scope intersect without retaining a hidden selection", () => {
  let state = reduceSelectorState(createSelectorState(), {
    type: "loaded",
    models: [
      entry("openai", "gpt-alpha"),
      entry("openai", "gpt-beta"),
      entry("anthropic", "claude"),
    ],
    currentKey: "openai/gpt-beta",
  });

  state = reduceSelectorState(state, { type: "query", value: "CLAUDE" });
  assert.deepEqual(getVisibleModels(state).map((model) => model.key), ["anthropic/claude"]);
  assert.equal(getSelectedModel(state)?.key, "anthropic/claude");

  state = reduceSelectorState(state, { type: "scope", value: "openai" });
  assert.deepEqual(getVisibleModels(state), []);
  assert.equal(getSelectedModel(state), undefined);

  state = reduceSelectorState(state, { type: "query", value: "gpt" });
  assert.equal(getSelectedModel(state)?.key, "openai/gpt-alpha");
  state = reduceSelectorState(state, { type: "query", value: "   " });
  assert.equal(getVisibleModels(state).length, 2);

  state = reduceSelectorState(state, { type: "scope", value: null });
  assert.equal(getVisibleModels(state).length, 3);
  state = reduceSelectorState(state, { type: "query", value: "OPENAI/GPT-BETA" });
  assert.equal(getSelectedModel(state)?.key, "openai/gpt-beta");
});

test("navigation wraps results and provider cycling preserves the query", () => {
  let state = reduceSelectorState(createSelectorState(), {
    type: "loaded",
    models: [
      entry("openai", "gpt-alpha"),
      entry("openai", "gpt-beta"),
      entry("anthropic", "claude"),
    ],
    currentKey: "anthropic/claude",
  });
  state = reduceSelectorState(state, { type: "move", offset: -1 });
  assert.equal(getSelectedModel(state)?.key, "openai/gpt-beta");
  state = reduceSelectorState(state, { type: "move", offset: 1 });
  assert.equal(getSelectedModel(state)?.key, "anthropic/claude");
  state = reduceSelectorState(state, { type: "move", offset: 7 });
  assert.equal(getSelectedModel(state)?.key, "openai/gpt-alpha");

  state = reduceSelectorState(state, { type: "query", value: "gpt" });
  state = reduceSelectorState(state, { type: "cycleScope", offset: 1 });
  assert.equal(state.scope, "anthropic");
  assert.equal(getSelectedModel(state), undefined);
  state = reduceSelectorState(state, { type: "cycleScope", offset: 1 });
  assert.equal(state.scope, "openai");
  assert.equal(state.query, "gpt");
  assert.equal(getSelectedModel(state)?.key, "openai/gpt-alpha");
  state = reduceSelectorState(state, { type: "cycleScope", offset: 1 });
  assert.equal(state.scope, null);
  state = reduceSelectorState(state, { type: "cycleScope", offset: -1 });
  assert.equal(state.scope, "openai");
});

test("switching freezes the target until failure restores editable selection", () => {
  let state = reduceSelectorState(createSelectorState(), {
    type: "loaded",
    models: [entry("openai", "alpha"), entry("openai", "beta")],
  });
  state = reduceSelectorState(state, { type: "switching", key: "openai/alpha" });
  assert.equal(state.phase.kind, "switching");
  for (const action of [
    { type: "query", value: "beta" },
    { type: "move", offset: 1 },
    { type: "cycleScope", offset: 1 },
  ]) {
    state = reduceSelectorState(state, action);
    assert.equal(getSelectedModel(state)?.key, "openai/alpha");
    assert.equal(state.phase.kind, "switching");
  }
  state = reduceSelectorState(state, {
    type: "failed", source: "activate", message: "auth refused",
  });
  assert.equal(state.phase.kind, "error");
  state = reduceSelectorState(state, { type: "move", offset: 1 });
  assert.equal(getSelectedModel(state)?.key, "openai/beta");
  assert.equal(state.phase.kind, "ready");
});

test("catalog refresh deduplicates keys and recovers a removed provider scope", () => {
  let state = reduceSelectorState(createSelectorState(), {
    type: "loaded",
    models: [entry("openai", "alpha"), entry("anthropic", "claude")],
  });
  state = reduceSelectorState(state, { type: "scope", value: "anthropic" });
  state = reduceSelectorState(state, {
    type: "loaded",
    models: [entry("openai", "beta"), entry("openai", "beta", { name: "Updated" })],
  });
  assert.equal(state.scope, null);
  assert.equal(getVisibleModels(state).length, 1);
  assert.equal(getSelectedModel(state)?.name, "Updated");
});
