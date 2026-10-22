/** Pure selector state. No terminal or Pi runtime dependencies. */
export interface SelectorModel {
  key: string;
  provider: string;
  providerName: string;
  id: string;
  name: string;
  reasoning: boolean;
  contextWindow: number;
  cost?: { input: number; output: number };
}

export type SelectorPhase =
  | { kind: "loading" }
  | { kind: "ready" }
  | { kind: "switching"; key: string }
  | { kind: "error"; source: "load" | "activate"; message: string };

export interface SelectorState {
  models: readonly SelectorModel[];
  scope: string | null;
  query: string;
  selectedKey: string | undefined;
  currentKey: string | undefined;
  phase: SelectorPhase;
  detailsOpen: boolean;
  notice?: string;
}

export type SelectorAction =
  | {
      type: "loaded";
      models: readonly SelectorModel[];
      currentKey?: string;
      notice?: string;
    }
  | { type: "query"; value: string }
  | { type: "scope"; value: string | null }
  | { type: "move"; offset: number }
  | { type: "cycleScope"; offset: number }
  | { type: "loading" }
  | { type: "switching"; key: string }
  | { type: "failed"; source: "load" | "activate"; message: string }
  | { type: "details" };

export function createSelectorState(): SelectorState {
  return {
    models: [],
    scope: null,
    query: "",
    selectedKey: undefined,
    currentKey: undefined,
    phase: { kind: "loading" },
    detailsOpen: false,
  };
}

export function getVisibleModels(state: SelectorState): readonly SelectorModel[] {
  const query = state.query.trim().toLowerCase();
  return state.models.filter((model) =>
    (state.scope === null || model.provider === state.scope) &&
    (!query || [
      model.providerName,
      model.provider,
      model.name,
      model.id,
      model.key,
    ].some((text) => text.toLowerCase().includes(query))),
  );
}

export function getSelectedModel(state: SelectorState): SelectorModel | undefined {
  return getVisibleModels(state).find((model) => model.key === state.selectedKey);
}

export function getProviders(state: SelectorState): { id: string; name: string }[] {
  return [...new Map(state.models.map((model) =>
    [model.provider, { id: model.provider, name: model.providerName }],
  )).values()];
}

export function reduceSelectorState(
  state: SelectorState,
  action: SelectorAction,
): SelectorState {
  if (action.type === "failed") {
    return { ...state, phase: { kind: "error", source: action.source, message: action.message } };
  }
  if (state.phase.kind === "switching") return state;
  if (action.type === "loading") {
    return { ...state, phase: { kind: "loading" } };
  }
  if (action.type === "switching") {
    if (state.phase.kind === "loading" || getSelectedModel(state)?.key !== action.key) {
      return state;
    }
    return { ...state, phase: { kind: "switching", key: action.key } };
  }
  if (action.type === "details") {
    return { ...state, detailsOpen: !state.detailsOpen };
  }
  if (state.phase.kind === "error" && state.phase.source === "activate") {
    state = { ...state, phase: { kind: "ready" } };
  }
  if (action.type === "move") {
    const visible = getVisibleModels(state);
    const index = visible.findIndex((model) => model.key === state.selectedKey);
    return {
      ...state,
      selectedKey: visible[wrapIndex(index < 0 ? 0 : index, action.offset, visible.length)]?.key,
    };
  }
  if (action.type === "cycleScope") {
    const scopes = [null, ...getProviders(state).map((provider) => provider.id)];
    const index = Math.max(0, scopes.indexOf(state.scope));
    return reconcileSelection({
      ...state,
      scope: scopes[wrapIndex(index, action.offset, scopes.length)] ?? null,
    });
  }
  if (action.type === "query" || action.type === "scope") {
    return reconcileSelection({
      ...state,
      ...(action.type === "query" ? { query: action.value } : { scope: action.value }),
    });
  }

  const models = [...new Map(action.models.map((model) => [model.key, model])).values()]
    .sort((left, right) =>
      left.providerName.localeCompare(right.providerName) ||
      left.provider.localeCompare(right.provider) ||
      left.name.localeCompare(right.name) ||
      left.id.localeCompare(right.id),
    );
  let selectedKey = state.selectedKey;
  if (!models.some((model) => model.key === selectedKey)) {
    selectedKey = action.currentKey;
    if (!models.some((model) => model.key === selectedKey)) selectedKey = models[0]?.key;
  }

  return reconcileSelection({
    ...state,
    models,
    scope: state.scope !== null && !models.some((model) => model.provider === state.scope)
      ? null
      : state.scope,
    selectedKey,
    currentKey: action.currentKey,
    phase: { kind: "ready" },
    notice: action.notice,
  });
}

function wrapIndex(index: number, offset: number, total: number): number {
  if (total <= 0) return 0;
  return ((index + offset) % total + total) % total;
}

function reconcileSelection(state: SelectorState): SelectorState {
  const visible = getVisibleModels(state);
  return {
    ...state,
    selectedKey: visible.some((model) => model.key === state.selectedKey)
      ? state.selectedKey
      : visible[0]?.key,
  };
}
