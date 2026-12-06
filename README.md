# @sohanemon/pi-extensions

Personal Pi extensions for fuzzy prompt workflows and a stable, keyboard-driven TUI.

## Install

```bash
pi install npm:@sohanemon/pi-extensions
```

This package currently lives in the [dotfiles repository](https://github.com/sohanemon/dotfiles/tree/main/config/ai/pi/extensions/oneman). Restart Pi or run `/reload` after installing.

## Extensions

| Extension | Trigger / behavior |
|---|---|
| `file-picker` | `@` searches files under the current working directory and inserts a path. |
| `skill-picker` | `$` suggests loaded skills; a completed skill reference invokes it. |
| `prompt-picker` | `:` suggests prompt templates and expands a selected template. |
| `symbol-picker` | `#` searches source declarations and inserts a symbol name. |
| `home-file-picker` | `~` searches files under your home directory and inserts a `~/...` path. |
| `git-picker` | A standalone `%` opens a menu to insert a changed file path, branch name, or recent commit. |
| `autocomplete-above-input` | Places native autocomplete suggestions above the editor while keeping the input visible. |
| `omarchy-awake` | Prevents Omarchy idle actions during agent work and restores the prior state afterward. |

All declared extensions load together. The Omarchy extension safely does nothing when `omarchy-toggle-idle` is unavailable.

## Requirements and compatibility

- Pi interactive TUI; developed against Pi `1.8.0`.
- `rg` (ripgrep) for file and symbol search.
- `fzf` for fuzzy matching.
- `omarchy-toggle-idle` only for the Omarchy awake extension.

The autocomplete layout extension subclasses Pi's `CustomEditor` and reads internal autocomplete fields because Pi does not currently expose a public layout API for positioning its native completion rows. Pi internal changes may require an update; disable or remove this extension if it breaks after a Pi upgrade.

## Development

```bash
bun install
bun run check
```

## License

MIT. See [LICENSE](./LICENSE).
