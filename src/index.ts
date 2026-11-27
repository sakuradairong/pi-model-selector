import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Key } from "@earendil-works/pi-tui";
import { openModelSelector } from "./selector.ts";
import { cleanTerminalText } from "./text.ts";

/** Registration only. The selector owns its state, rendering and lifecycle. */
export default function modelSelectorExtension(pi: ExtensionAPI): void {
  // A shortcut can fire while another invocation is still loading. Never stack
  // selectors or race two setModel operations from this extension.
  let opening = false;
  const open = async (ctx: Parameters<typeof openModelSelector>[0]): Promise<void> => {
    if (opening) return;
    opening = true;
    try {
      await openModelSelector(ctx, pi);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      ctx.ui.notify(`Unable to open model selector: ${cleanTerminalText(reason)}`, "error");
    } finally {
      opening = false;
    }
  };

  for (const name of ["ms", "wow-model", "select-model", "model-selector"]) {
    pi.registerCommand(name, {
      description: "Open interactive model selector",
      handler: async (_args, ctx) => { await open(ctx); },
    });
  }
  pi.registerShortcut(Key.ctrlShift("m"), {
    description: "Open model selector",
    handler: open,
  });
  pi.on("session_start", async (_event, ctx) => {
    if (ctx.mode === "tui") {
      ctx.ui.setStatus("pi-model-selector", ctx.ui.theme.fg("accent", "ms:/ms"));
    }
  });
}
