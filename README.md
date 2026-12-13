# Steercards Agent Tools

Access Steercards from a project shell with Node.js 22 or later. Use the Agent connection guide in Steercards to create a project installation prompt. It sets up credentials, the CLI and the matching agent skill.

## Install with an existing project key

Store `STEERCARDS_AGENT_KEY` in the project environment or its gitignored `.env`. From the project directory run:

```sh
npx -y -- @steercards/agent-tools@0.9.0 setup --client codex --cwd .
node -- .steercards/cli/codex.mjs doctor --connect
node -- .steercards/cli/codex.mjs call list_workspaces
```

For Claude Code and Cursor select `claude-code` or `cursor` and use the returned `cliPath`. A shell-enabled project session can use the installed CLI immediately. Shell-less chat sessions cannot execute it.

See the [artifact guide](skills/steercards/references/files.md) for private HTML bundles, public links and selection drafts.

## Read and update cards

```sh
node -- .steercards/cli/codex.mjs search "login" --workspace 1
node -- .steercards/cli/codex.mjs card SC-42 --workspace 1
node -- .steercards/cli/codex.mjs tools "card properties"
node -- .steercards/cli/codex.mjs describe set_card_property_value
node -- .steercards/cli/codex.mjs call set_card_property_value --file arguments.json
```

The project launcher selects its saved file key and endpoint before inherited shell settings. Without a file key it uses the environment. Substitute the workspace and card you intend to access. The CLI discovers the complete tool catalog with your key and forwards JSON arguments to the remote service. Commands print JSON and return a nonzero exit status for failures. Workspace search may reach its limit. Use `--board ID` to restrict search on supporting servers, or `explore` for cursor-based continuation.

The project Codex launcher starts tracking on an explicit bind, workflow status change or work badge update. It reads local Codex usage records for the current thread and shares the conversation title, thread and turn IDs, work names and input/output totals with the cards' workspace. Each response counts once. A batch changing several cards together splits shared counts evenly with an explicit label. For separate attribution, bind each card before working on it. Updates are requested on progress and completion as well as once a minute while totals change. Use one workspace and profile per turn.


Use the ordinary CLI for individual reads and writes. Starting with 0.5.0, use `code --board ID` for repeated or dependent operations on one board. Add `--write` for mutations. One program reuses one connection and returns the data you select. See the [Code Mode guide](skills/steercards/references/code-mode.md).

## Upgrade an existing installation

Preview the exact release with `setup --client CLIENT --cwd . --dry-run`, then rerun without the flag. Check `actions` and `nextSteps` for preserved user customizations. The installer reuses the existing project key and removes only verified managed MCP entries. Desktop settings can be shared between projects and require manual review. The previous server and JavaScript exports remain available for existing integrations. New shell-host installations use the CLI. See the [setup guide](skills/steercards/references/setup.md) and [release procedure](docs/releases.md).

## Development

Run `npm ci`, `npm run check`, `npm test` and `npm run test:package`.
