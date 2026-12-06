import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { AutocompleteItem, AutocompleteProvider, AutocompleteSuggestions } from "@earendil-works/pi-tui";

export type TokenSuggestionSearch = (
  query: string,
  signal: AbortSignal,
) => Promise<AutocompleteItem[] | undefined>;
type SearchFactory = (ctx: ExtensionContext) => TokenSuggestionSearch;

const MAX_SUGGESTIONS = 100;
const PICKER_TOKENS = ["@", "$", ":", "#"];

function hasLaterPickerToken(text: string): boolean {
  return PICKER_TOKENS.some((token) => {
    const index = text.lastIndexOf(token);
    const previousCharacter = text[index - 1];
    return index >= 0 && (index === 0 || previousCharacter === " " || previousCharacter === "\t");
  });
}

export function registerTokenPickerExtension(
  pi: ExtensionAPI,
  token: string,
  createSearch: SearchFactory,
): void {
  pi.on("session_start", (_event, ctx) => {
    ctx.ui.addAutocompleteProvider((current) => ({
      ...createTokenPickerProvider(current, token, createSearch(ctx)),
      triggerCharacters: [token],
    }));
  });
}

export function createTokenPickerProvider(
  current: AutocompleteProvider,
  token: string,
  search: TokenSuggestionSearch,
): AutocompleteProvider {
  return {
    async getSuggestions(lines, cursorLine, cursorCol, options): Promise<AutocompleteSuggestions | null> {
      const prefix = (lines[cursorLine] ?? "").slice(0, cursorCol);
      const markerIndex = prefix.lastIndexOf(token);
      const previousCharacter = prefix[markerIndex - 1];
      const hasBoundary = markerIndex === 0 || previousCharacter === " " || previousCharacter === "\t";
      const query = hasBoundary ? prefix.slice(markerIndex + token.length) : "";
      if (!hasBoundary) return current.getSuggestions(lines, cursorLine, cursorCol, options);
      if (query.includes(" ") || query.includes("\t")) {
        if (hasLaterPickerToken(query)) return current.getSuggestions(lines, cursorLine, cursorCol, options);
        return { items: [], prefix: `${token}${query.trimEnd()}` };
      }
      const items = await search(query, options.signal);
      if (options.signal.aborted || items === undefined) {
        return current.getSuggestions(lines, cursorLine, cursorCol, options);
      }
      return { items: items.slice(0, MAX_SUGGESTIONS), prefix: `${token}${query}` };
    },

    applyCompletion(lines, cursorLine, cursorCol, item, prefix) {
      return current.applyCompletion(lines, cursorLine, cursorCol, item, prefix);
    },

    shouldTriggerFileCompletion(lines, cursorLine, cursorCol) {
      return current.shouldTriggerFileCompletion?.(lines, cursorLine, cursorCol) ?? true;
    },
  };
}
