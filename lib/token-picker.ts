import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { AutocompleteItem, AutocompleteProvider, AutocompleteSuggestions } from "@earendil-works/pi-tui";

export type TokenSuggestionSearch = (
  query: string,
  signal: AbortSignal,
) => Promise<AutocompleteItem[] | undefined>;
type SearchFactory = (ctx: ExtensionContext) => TokenSuggestionSearch;
type TokenPickerOptions = { allowSpaces?: boolean };

const MAX_SUGGESTIONS = 100;
const PICKER_TOKENS = ["@", "$", ":", "#", "~", "%"];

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
  options: TokenPickerOptions = {},
): void {
  pi.on("session_start", (_event, ctx) => {
    ctx.ui.addAutocompleteProvider((current) => ({
      ...createTokenPickerProvider(current, token, createSearch(ctx), options),
      triggerCharacters: [token],
    }));
  });
}

export function createTokenPickerProvider(
  current: AutocompleteProvider,
  token: string,
  search: TokenSuggestionSearch,
  { allowSpaces = false }: TokenPickerOptions = {},
): AutocompleteProvider {
  let completedReference: string | undefined;
  return {
    async getSuggestions(lines, cursorLine, cursorCol, options): Promise<AutocompleteSuggestions | null> {
      const prefix = (lines[cursorLine] ?? "").slice(0, cursorCol);
      const markerIndex = prefix.lastIndexOf(token);
      const previousCharacter = prefix[markerIndex - 1];
      const hasBoundary = markerIndex === 0 || previousCharacter === " " || previousCharacter === "\t";
      const query = hasBoundary ? prefix.slice(markerIndex + token.length) : "";
      if (!hasBoundary) return current.getSuggestions(lines, cursorLine, cursorCol, options);
      const hasWhitespace = query.includes(" ") || query.includes("\t");
      if (hasWhitespace && hasLaterPickerToken(query)) return current.getSuggestions(lines, cursorLine, cursorCol, options);
      const reference = prefix.slice(markerIndex);
      const afterCompletedReference = completedReference && reference.startsWith(completedReference)
        ? reference.slice(completedReference.length)
        : "";
      if (allowSpaces && /^[ \t]/.test(afterCompletedReference)) {
        return { items: [], prefix: `${token}${query.trimEnd()}` };
      }
      if (hasWhitespace && (!allowSpaces || /[ \t]$/.test(query))) {
        return { items: [], prefix: `${token}${query.trimEnd()}` };
      }
      const searchQuery = query.trimEnd();
      const items = await search(searchQuery, options.signal);
      if (options.signal.aborted || items === undefined) {
        return current.getSuggestions(lines, cursorLine, cursorCol, options);
      }
      return { items: items.slice(0, MAX_SUGGESTIONS), prefix: `${token}${searchQuery}` };
    },

    applyCompletion(lines, cursorLine, cursorCol, item, prefix) {
        completedReference = allowSpaces && prefix.startsWith(token) && item.value.startsWith(token)
        ? item.value
        : undefined;
      return current.applyCompletion(lines, cursorLine, cursorCol, item, prefix);
    },

    shouldTriggerFileCompletion(lines, cursorLine, cursorCol) {
      return current.shouldTriggerFileCompletion?.(lines, cursorLine, cursorCol) ?? true;
    },
  };
}
