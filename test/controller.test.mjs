import assert from "node:assert/strict";
import test from "node:test";
import { SelectorController } from "../src/selector.ts";

const model = {
  key: "openai/test-model",
  provider: "openai",
  providerName: "OpenAI",
  id: "test-model",
  name: "Test model",
  reasoning: true,
  contextWindow: 128000,
};

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

test("a loaded selection activates once and closes only after host success", async () => {
  const activation = deferred();
  const selected = [];
  const notices = [];
  let closed = 0;
  const controller = new SelectorController({
    load: async () => ({ models: [model], currentKey: model.key }),
    activate: async (key) => { selected.push(key); return activation.promise; },
    notify: (...notice) => notices.push(notice),
  }, {
    change() {},
    close() { closed += 1; },
  });

  await controller.load();
  assert.equal(controller.state.selectedKey, model.key);
  const operation = controller.confirm();
  assert.equal(controller.state.phase.kind, "switching");
  assert.equal(closed, 0);
  await controller.confirm();
  controller.cancel();
  assert.deepEqual(selected, [model.key]);
  assert.equal(closed, 0, "cannot claim cancellation of an uncancellable host operation");
  activation.resolve(true);
  await operation;
  assert.equal(closed, 1);
  assert.match(notices[0][0], /Model selected: openai\/test-model/);
});

test("false and thrown activations retain the dialog and permit retry", async () => {
  for (const failure of [false, new Error("expired credential")]) {
    let attempts = 0;
    let closed = 0;
    const controller = new SelectorController({
      load: async () => ({ models: [model] }),
      activate: async () => {
        attempts += 1;
        if (attempts > 1) return true;
        if (failure instanceof Error) throw failure;
        return failure;
      },
    }, { change() {}, close() { closed += 1; } });
    await controller.load();
    await controller.confirm();
    assert.equal(controller.state.phase.kind, "error");
    assert.equal(controller.state.selectedKey, model.key);
    assert.equal(closed, 0);
    await controller.confirm();
    assert.equal(closed, 1);
    assert.equal(attempts, 2);
  }
});

test("a failed load is retried by confirmation without activating a stale model", async () => {
  let loads = 0;
  let activations = 0;
  const controller = new SelectorController({
    load: async () => {
      loads += 1;
      if (loads === 1) throw new Error("registry unavailable");
      return { models: [model] };
    },
    activate: async () => { activations += 1; return true; },
  }, { change() {}, close() {} });
  await controller.load();
  assert.deepEqual(controller.state.phase, {
    kind: "error", source: "load", message: "registry unavailable",
  });
  await controller.confirm();
  assert.equal(controller.state.phase.kind, "ready");
  assert.equal(activations, 0);
  controller.dispatch({ type: "query", value: "not-a-model" });
  await controller.confirm();
  assert.equal(activations, 0);
});

test("closing during load and disposing during activation ignore late UI effects", async () => {
  const snapshot = deferred();
  let updates = 0;
  let closed = 0;
  const loading = new SelectorController({
    load: () => snapshot.promise,
    activate: async () => true,
  }, {
    change() { updates += 1; },
    close() { closed += 1; },
  });
  const load = loading.load();
  loading.cancel();
  const updatesAtClose = updates;
  snapshot.resolve({ models: [model] });
  await load;
  assert.equal(closed, 1);
  assert.equal(updates, updatesAtClose);

  const activation = deferred();
  const notices = [];
  const switching = new SelectorController({
    load: async () => ({ models: [model] }),
    activate: () => activation.promise,
    notify: (...args) => notices.push(args),
  }, {
    change() { updates += 1; },
    close() { closed += 1; },
  });
  await switching.load();
  const operation = switching.confirm();
  switching.dispose();
  const updatesAtDispose = updates;
  activation.reject(new Error("late failure"));
  await operation;
  assert.equal(updates, updatesAtDispose);
  assert.deepEqual(notices, []);
  assert.equal(closed, 1);
});

test("only the newest overlapping load may publish a catalog", async () => {
  const old = deferred();
  let loads = 0;
  const controller = new SelectorController({
    load: () => ++loads === 1 ? old.promise : Promise.resolve({ models: [model] }),
    activate: async () => true,
  }, { change() {}, close() {} });
  const first = controller.load();
  await controller.load();
  old.resolve({ models: [] });
  await first;
  assert.equal(controller.state.selectedKey, model.key);
});

test("notification failures neither reverse a successful switch nor reject a failed one", async () => {
  for (const outcome of [true, false, new Error("activation failed")]) {
    let closed = 0;
    const controller = new SelectorController({
      load: async () => ({ models: [model] }),
      activate: async () => {
        if (outcome instanceof Error) throw outcome;
        return outcome;
      },
      notify() { throw new Error("notification sink unavailable"); },
    }, { change() {}, close() { closed += 1; } });
    await controller.load();
    await assert.doesNotReject(controller.confirm());
    assert.equal(closed, outcome === true ? 1 : 0);
    if (outcome !== true) {
      assert.equal(controller.state.phase.kind, "error");
      assert.doesNotMatch(controller.state.phase.message, /notification sink/);
      controller.cancel(false);
      assert.equal(closed, 1);
    }
  }
});
