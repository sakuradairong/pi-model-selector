# pi-model-selector

A compact, searchable model selector for [Pi](https://pi.dev/). It only lists
models available in your current Pi environment, rather than every provider's
catalog.

## Features

- One model list with an explicit **All providers** or single-provider scope.
- Opens on the current model; preserves selection by `provider/id` when possible.
- Type to filter; cycle providers without losing the query.
- Uses Pi's native input for cursor editing, Unicode, Kitty keys and pasted text.
- Separate selected, active (`●`) and reasoning-capable (`R`) indicators.
- Context size and input/output prices, with on-demand details.
- Adaptive width and height, visible selection, and prioritized Enter/Esc hints.
- Immediate loading/switching feedback, safe retries, and no duplicate submission.
- Does **not** override Pi's built-in `/model`.

## Requirements

- **Pi 1.0 or newer**, in interactive TUI mode.
- **Node.js 22.19.0 or newer**.

Pi 1.0.0 and 1.3.0 are tested explicitly. The pre-1.0 input API is not supported
by this rewrite. RPC, JSON and print modes never open a terminal dialog.

No available models? The selector still opens with a useful message. Configure
the relevant provider through Pi's `/login` or normal configuration, then reopen
it. This extension does not manage authentication or send inference requests.

## Install

### Install as a Pi package

```bash
pi install git:github.com/sakuradairong/pi-model-selector
```

Restart Pi or run `/reload`.

### Try without installing

```bash
pi -e git:github.com/sakuradairong/pi-model-selector
```

### Run a local checkout

```bash
git clone https://github.com/sakuradairong/pi-model-selector.git
cd pi-model-selector
pi -e ./src/index.ts
```

Or install that **whole checkout**:

```bash
pi install /absolute/path/to/pi-model-selector
```

**Migration from the old single-file install:** `src/index.ts` now imports the
other `src/*.ts` modules. Downloading or copying just that file no longer works.
Remove a manually copied `~/.pi/agent/extensions/pi-model-selector.ts` before
installing the package, to avoid duplicate command/shortcut registration.
Older release tags retain their older implementation; this rewrite does not
publish or move a release tag.

## Usage

Open with `/ms`, `/wow-model`, `/select-model`, `/model-selector`, or
**Ctrl+Shift+M**.

The list initially spans **All providers** and locates the active model.
The `Provider:` line always shows the search scope. Tab cycles through All and
each provider that has available models; Shift+Tab cycles backwards.

Search is a case-insensitive substring match against the provider name/display
name, model name, model ID, or `provider/id`. Whitespace-only queries show all
models in the current scope. Changing the query or provider keeps the selected
model if it still matches; otherwise the first result is selected.

> **Interaction change:** the old UI opened on one provider and switched to
> global search when typing. The new UI uses the same list throughout: search
> always respects the visible provider scope, and changing scope retains text.

### Keyboard controls

| Default key | Action |
| --- | --- |
| Printable text | Edit the search query in Pi's input |
| `←` / `→`, `Home` / `End`, `Backspace` / `Delete` | Native input editing |
| `Ctrl+U` | Clear the entire query |
| `Tab` / `Shift+Tab` | Next / previous provider scope, including All |
| `↑` / `↓` | Previous / next result, wrapping at the ends |
| `PageUp` / `PageDown` | Move by the actual visible model-row count |
| `F2` | Toggle selected-model information |
| `Enter` | Select the highlighted model; retry a failed catalog load |
| `Esc` | Clear nonempty query first; close when the query is empty |
| `Ctrl+C` | Close directly |

Navigation, paging, confirmation and cancellation honor Pi's configured
`tui.select.*` keys; the footer reflects the effective bindings when space
permits. Escape's clear-before-close behavior is always available.
Tab/Shift+Tab, Ctrl+U and F2 are local selector controls.
Pasted newlines edit the query rather than confirm a model.
Pastes that overlap loading, switching, or an undersized viewport are discarded;
their control characters never act as selector commands.

### Model information and responsive layout

- `›` marks the highlighted result, `●` the active model, and `R` reasoning
  support. These are separate states.
- Wide layouts show context and `$input/$output` prices per **1 million tokens**.
  Medium layouts retain context; narrow layouts prioritize model identity.
- F2 shows price units, context and reasoning support. In shorter viewports the
  same information shares the status line instead of pushing the list away.
- Unknown prices are labeled unknown/`n/a`; an advertised zero price is `free`. These are model
  catalog prices, not account-specific billing quotes.
- Long model/provider names and IDs use middle ellipsis to keep distinguishing
  suffixes visible.
- The overlay uses at most 96 columns and 18 rows. Smaller terminals reduce
  model rows and secondary columns, rather than cropping the selected row.
- Below 44 available columns or 8 rows, only a resize/close fallback is shown;
  invisible models cannot be moved or confirmed.

### Loading, errors and cancellation

The dialog appears before the registry refresh completes. You can close during
loading; late results do not reopen it. A load failure stays in the dialog and
Enter retries.

While Pi is switching models, the dialog shows a waiting message and freezes
selection, confirmation and cancellation. **Pi's `setModel()` has no cancellation
API**, so closing would falsely imply that the switch had stopped.
Success closes the dialog and notifies you. A false result or exception keeps
the dialog and selection intact, displays the failure, and permits retry or
exit. An empty result list never activates a model.
If the host removes the dialog during a switch, reopening stays blocked until
that uncancellable switch settles. Catalog text and errors are sanitized before
display or notification; model identities passed to Pi remain unchanged.

## Development

```bash
npm ci
npm run check           # strict source typecheck + complete tests
npm run test:compat     # exact Pi 1.0.0 and 1.3.0, isolated installs
```

For one exact Pi release:

```bash
npm run test:compat -- 1.3.0
```

The compatibility script copies only the source, tests and development manifest
to temporary workspaces. It pins the entire Pi companion family, verifies no
mixed versions were installed, runs all checks, and removes successful
workspaces. Failed workspaces are retained for inspection. It never changes
the checkout's dependencies or Pi configuration.

Tests use the official extension loader, an injected host boundary, real Pi
input and regular/fullscreen TUI renderers, and `@xterm/headless` to inspect ANSI
viewport output. They use no live credentials or paid models. GitHub Actions
defines the same Pi matrix for Node 22.19.0 and 24.

### Source map

| File | Responsibility |
| --- | --- |
| `src/index.ts` | Commands, shortcut and TUI session status |
| `src/core.ts` | Catalog, filtering, provider scope and stable selection |
| `src/layout.ts` | Viewport budgets, responsive columns and visible range |
| `src/view.ts` | Input, focus, keyboard routing and rendering |
| `src/selector.ts` | Async controller and Pi host/overlay integration |
| `src/text.ts` | Shared terminal-text sanitization |

See the [rewrite plan](docs/plans/selector-rewrite.md),
[verification record](docs/validation/selector-rewrite.md), and
[pre-rewrite compatibility research](docs/research/pi-1.0-compatibility.md).
The [reliability audit](docs/RELIABILITY_AUDIT.md) records boundary regressions,
fixes, and the terminal-emulation coverage limits.

## License

MIT
