import { stripVTControlCharacters } from "node:util";

/** Untrusted catalog/error text is data, never terminal instructions. */
export function cleanTerminalText(text: string): string {
  return stripVTControlCharacters(text).replace(/[\u0000-\u001f\u007f-\u009f]/g, " ");
}
