# Stream Deck AI Usage

Three keys on your Stream Deck showing how much of your **5-hour** and **weekly** limits you have used on:

- **Claude** (Claude Code / claude.ai subscription)
- **ChatGPT** (Codex, ChatGPT plan)
- **Antigravity** (`agy` CLI, Gemini quota)

| Key | What it shows |
| --- | --- |
| Normal | Ring with % used in the 5h window + time until reset |
| Tap | Weekly window, then an info page (plan, credits, other quota groups), then back |
| Hold (0.7 s) | Refresh now |
| Idle 12 s | Returns to the 5h view |

Ring color: green below 60%, amber from 60%, red from 85%. When a login expires or the network drops, the key dims and says `Login` / `Offline` instead of showing stale numbers as live.

## Requirements

- Windows 10+, Stream Deck software 7.1+
- Node.js 20+ (build only; Stream Deck runs the plugin with its own Node 24)
- Logged in to the tools you want to track: Claude Code (`~/.claude/.credentials.json`), Codex (`~/.codex/auth.json`, ChatGPT login), Antigravity CLI (`agy`)

## Install

```powershell
git clone https://github.com/g2rmano/streamdeck-ai-usage
cd streamdeck-ai-usage
npm install
npm run verify      # typecheck + tests + build
npm run assets      # icons
npm run link        # links the plugin into Stream Deck
```

Restart the Stream Deck app once, then drag **AI Usage → Claude / ChatGPT (Codex) / Antigravity** onto three keys.

After code changes: `npm run build && npm run restart`.

## How it gets the numbers

| Provider | Source |
| --- | --- |
| Claude | `GET https://api.anthropic.com/api/oauth/usage` with the Claude Code OAuth token |
| ChatGPT | `GET https://chatgpt.com/backend-api/wham/usage` with the Codex ChatGPT token |
| Antigravity | `agy -p /usage --output-format json` (no model call, no tokens used) |

All three are **undocumented, private endpoints** the vendors' own tools use. They can change or break without notice. The plugin only **reads** your local login files and never refreshes or rotates tokens: when a token expires, use the vendor app once and the key recovers. Nothing is sent anywhere except to those vendors' own hosts. Polling is every 2–3 minutes with backoff on errors and `429`.

Not affiliated with Anthropic, OpenAI, Google or Elgato.

## Notes

- If Stream Deck runs under a packaged (MSIX) app's environment, `agy.exe` may live in that package's private store; the plugin looks there too. Set `AGY_PATH` to override.
- `CLAUDE_CONFIG_DIR` and `CODEX_HOME` are honored.
- Plugin logs: `com.gege.ai-usage.sdPlugin/logs/`.

## Development

```powershell
npm run typecheck
npm test
npm run preview     # renders key faces to preview/sheet.png
```

Layout: `src/providers/*` (one fetcher + parser per service), `src/store.ts` (polling, backoff, disk cache), `src/view.ts` (page logic), `src/render.ts` (SVG key faces), `src/actions/` (Stream Deck actions).

## Prior art

[saeedkolivand/claude-usage-streamdeck-plugin](https://github.com/saeedkolivand/claude-usage-streamdeck-plugin) (Claude only), [steipete/CodexBar](https://github.com/steipete/CodexBar) (macOS menu bar).

## License

[MIT](LICENSE)
