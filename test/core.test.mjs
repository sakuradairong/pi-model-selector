import assert from "node:assert/strict";
import test from "node:test";
import {
  createSelectorState,
  getSelectedModel,
  getProviders,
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

test("empty catalogs and an unavailable current model never leave a hidden selection", () => {
  let state = reduceSelectorState(createSelectorState(), {
    type: "loaded", models: [], currentKey: "removed/model",
  });
  for (const action of [
    { type: "move", offset: -100 }, { type: "cycleScope", offset: 1 },
    { type: "query", value: "[.*中文" },
  ]) state = reduceSelectorState(state, action);
  assert.deepEqual(getProviders(state), []);
  assert.deepEqual(getVisibleModels(state), []);
  assert.equal(state.selectedKey, undefined);
  state = reduceSelectorState(state, { type: "query", value: "" });
  state = reduceSelectorState(state, {
    type: "loaded", models: [entry("openai", "only")], currentKey: "removed/model",
  });
  assert.equal(state.selectedKey, "openai/only");
  assert.equal(state.currentKey, "removed/model");
  state = reduceSelectorState(state, { type: "cycleScope", offset: -1 });
  assert.equal(state.scope, "openai");
  state = reduceSelectorState(state, { type: "cycleScope", offset: -1 });
  assert.equal(state.scope, null);
});

test("duplicate IDs across providers stay distinct and special searches are literal", () => {
  const models = [
    entry("east", "shared", { providerName: "企业东", name: "中文 A+[x].* 🚀" }),
    entry("west", "shared", { providerName: "企业西", name: "普通模型" }),
  ];
  let state = reduceSelectorState(createSelectorState(), {
    type: "loaded", models, currentKey: "west/shared",
  });
  assert.equal(state.models.length, 2);
  assert.equal(state.selectedKey, "west/shared");
  for (const query of ["中文", "a+[X].*", "[", ".*", "🚀", "企业东", "EAST/SHARED"]) {
    const searched = reduceSelectorState(state, { type: "query", value: query });
    assert.deepEqual(getVisibleModels(searched).map((m) => m.key), ["east/shared"], query);
  }
  state = reduceSelectorState(state, { type: "query", value: "SHARED" });
  assert.equal(getVisibleModels(state).length, 2);
  state = reduceSelectorState(state, { type: "scope", value: "east" });
  assert.equal(state.selectedKey, "east/shared");
  assert.equal(state.currentKey, "west/shared");
  assert.equal(state.query, "SHARED");
  state = reduceSelectorState(state, { type: "query", value: "\\$^?()|" });
  assert.equal(state.selectedKey, undefined);
});

test("catalog sorting is deterministic for equal display names and does not mutate input", () => {
  const models = Object.freeze([
    entry("b", "z", { providerName: "Same", name: "Same" }),
    entry("a", "z", { providerName: "Same", name: "Same" }),
    entry("a", "a", { providerName: "Same", name: "Same" }),
  ]);
  const state = reduceSelectorState(createSelectorState(), { type: "loaded", models });
  assert.deepEqual(state.models.map((m) => m.key), ["a/a", "a/z", "b/z"]);
  assert.deepEqual(models.map((m) => m.key), ["b/z", "a/z", "a/a"]);
});

test("thousands of provider scopes wrap without losing the query or selected identity", () => {
  const models = Array.from({ length: 4096 }, (_, i) => {
    const provider = `provider-${String(i).padStart(4, "0")}`;
    return entry(provider, "shared", { providerName: provider });
  });
  let state = reduceSelectorState(createSelectorState(), {
    type: "loaded", models, currentKey: "provider-4095/shared",
  });
  assert.equal(getProviders(state).length, 4096);
  state = reduceSelectorState(state, { type: "query", value: "SHARED" });
  state = reduceSelectorState(state, { type: "cycleScope", offset: -1 });
  assert.equal(state.scope, "provider-4095");
  assert.equal(state.selectedKey, "provider-4095/shared");
  state = reduceSelectorState(state, { type: "cycleScope", offset: 4098 });
  assert.equal(state.scope, null);
  assert.equal(state.selectedKey, "provider-4095/shared");
  assert.equal(state.query, "SHARED");
  state = reduceSelectorState(state, { type: "move", offset: 1 });
  assert.equal(state.selectedKey, "provider-0000/shared");
});

test("refresh reconciles a removed selection and changed current provider within the query", () => {
  let state = reduceSelectorState(createSelectorState(), {
    type: "loaded", models: [entry("openai", "old"), entry("anthropic", "keep")],
    currentKey: "openai/old",
  });
  state = reduceSelectorState(state, { type: "query", value: "keep" });
  state = reduceSelectorState(state, { type: "loaded",
    models: [entry("anthropic", "keep"), entry("openai", "new")], currentKey: "openai/new" });
  assert.equal(state.selectedKey, "anthropic/keep");
  assert.equal(state.currentKey, "openai/new");
  state = reduceSelectorState(state, { type: "loaded",
    models: [entry("openai", "new")], currentKey: "openai/new" });
  assert.equal(state.selectedKey, undefined);
  state = reduceSelectorState(state, { type: "query", value: "\u3000 \t " });
  assert.equal(state.selectedKey, "openai/new");
});
