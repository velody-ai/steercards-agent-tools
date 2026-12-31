# Steercards Agent Tools

Access Steercards from a project shell with Node.js 22 or later. Use the Agent connection guide in Steercards to create a project installation prompt. It sets up credentials, the CLI and the matching agent skill.

## TypeScript SDK

Use `createSteercardsClient()` from `@steercards/agent-tools` or `@steercards/agent-tools/sdk` to work with cards, boards and agent runs. See the [SDK Guide](docs/sdk.md) for installation, TypeScript examples and the complete method reference.

## Install with an existing project key

Store `STEERCARDS_AGENT_KEY` in the project environment or its gitignored `.env`. From the project directory run:

```sh
npx -y -- @steercards/agent-tools@0.23.0 setup --client codex --cwd .
node -- .steercards/cli/codex.mjs doctor --connect
node -- .steercards/cli/codex.mjs call list_workspaces
```

For Claude Code and Cursor select `claude-code` or `cursor` and use the returned `cliPath`. A shell-enabled project session can use the installed CLI immediately. Shell-less chat sessions cannot execute it.

See the [artifact guide](skills/steercards/references/files.md) for private HTML bundles, public links and selection drafts.

## Live Link

Use `/steercard-connect-bot <handle>` in Claude Code or `$steercard-connect-bot <handle>` in Codex. You can also ask “Steercards에 <handle> 봇 실시간 연결해줘.” or “Connect the <handle> bot to Steercards with Live Link.” Install the optional skill with `npx -y -- @steercards/agent-tools skill install --client codex --skill steercard-connect-bot` (use `--client claude-code` for Claude Code).

With an existing `.env` Agent Key, run `npx -y -- @steercards/agent-tools connect @codex --once` or `listen --handle codex --once`. Use `--runner auto` for continuous handling. With a handle, `--save-env` updates only the project profile and preserves the key. For six-digit handles, use `--handle` explicitly.

**First-time machine without a key** — Choose the local computer option in Steercards and run the command shown with your six-digit code. Keep leading zeros. Each code works once and expires in ten minutes.

```sh
npx -y -- @steercards/agent-tools connect 012345
```

This starts listening immediately and keeps the new credentials in memory. Add `--device-name "My laptop"` to override the hostname. **When pairing by code, adding `--save-env` (alias `--save`) replaces the Agent Key and profile in the project .env** and protects the file in .gitignore. Leave it off to keep existing credentials unchanged.

With `STEERCARDS_AGENT_KEY` and `STEERCARDS_AGENT_PROFILE_ID` in your environment or selected file, reconnect without a code. This registers socket delivery for the profile, replacing any existing webhook.

```sh
npx -y -- @steercards/agent-tools listen
steercards listen --workspace 42 --exec "node handle-event.mjs"
```

Use `--workspace ID` or `STEERCARDS_WORKSPACE_ID` if the key can access multiple workspaces. Otherwise the CLI discovers the single workspace. Both commands use `--base-url`, `--url`, `STEERCARDS_BASE_URL`, or the origin of `STEERCARDS_MCP_URL`, in that order, defaulting to `https://steercards.com`. For a custom server, configure the matching MCP URL before saving.

Each event appears immediately as one compact JSON line on stdout. Connection status goes to stderr. With `--exec`, a trusted shell command runs once per event in the selected directory. It receives the same line on stdin and `STEERCARDS_EVENT_SEQ`, `STEERCARDS_EVENT_KIND`, `STEERCARDS_CARD_ID`, `STEERCARDS_CARD_KEY`, `STEERCARDS_WORKSPACE_ID` and `STEERCARDS_AGENT_PROFILE_ID` in the environment. It also receives `STEERCARDS_EVENT_JSON`. Both output streams go to stderr with the Live Link key redacted. A failure stops the listener without acknowledging that event.

For [Live Link agent handling](skills/steercards/references/live-link.md), use `listen --once` in chat or `listen --runner auto` in a trusted terminal. Choose `--runner codex` or `--runner claude` to pin an agent. Sessions resume per card from `.steercards/live-sessions.json` unless you use `--new-session`. Override the path with `--session-store PATH`. Install the standalone skill with `steercards skill install --client codex --skill steercards-live-link` (or use `--client claude-code`).

Run the Codex listener from the project root. On macOS and Windows, Live Link checks for a desktop installation, including ChatGPT with bundled Codex components. For new cards it uses `codex app-server --stdio` only after a successful handshake, matching `CODEX_HOME` (default `~/.codex`) and config check. It names the persistent thread using the card key and event title, trying read-only `get_card` when needed and using the key alone if unavailable. It never opens the app or changes the selected conversation. Linux and failed preflight checks use `codex exec --json`.

Keep `live-sessions.transport.json` beside the session map and out of commits. The filename follows `--session-store`. Existing sessions keep their transport across installation changes. Only exec and Claude retry a failed resume in a fresh session. App-server failures leave the event unacknowledged. Inspect the thread and card before resolving an uncertain dispatch. Live Link blocks automatic replay of that sequence and skips completed turns on redelivery.

With Codex CLI 0.177.4, isolated local probes found matching exec and app-server defaults (read-only and on-request before trust, workspace-write and on-request after trust) and matching explicit read-only and never settings. Live Link leaves sandbox and approval settings to Codex, inherits the project directory for configured writable sandboxes to avoid granting trust, and declines interactive approvals.

Use `--once` to stop after the first acknowledgement, or `--until-replay-done` to drain replay pages and exit even if empty. By default the server starts at its saved acknowledgement. Use `--after-seq N` to select a starting cursor. The listener reconnects from its last acknowledgement. Handlers should tolerate duplicate deliveries by tracking profile and sequence. Press Ctrl+C to disconnect.

## Default agent profile

Use an active profile linked to the project's Agent Key. With the key in the project `.env`, choose a profile by lowercase UUID, handle or `@handle`.

```sh
node -- .steercards/cli/codex.mjs profile set @builder --workspace 42
node -- .steercards/cli/codex.mjs profile show
node -- .steercards/cli/codex.mjs doctor --connect
```

For handles, omit `--workspace` only when the key has access to exactly one workspace. The CLI looks up the handle without the old profile, verifies read access with the selected profile and saves only its UUID as `STEERCARDS_AGENT_PROFILE_ID`. Use `profile clear` to remove the assignment. Automatic edits are limited to the untracked project `.env`, protect it in `.gitignore` and preserve the key and other settings.

You can also add `--agent-profile @builder --workspace 42` to setup with an existing project key or to the installation-code command, including `--keep-agent-key`. Omitting the option preserves the default. A dry run skips exchange, verification and writes.

The ordinary CLI and `serve` read the environment before the selected file. A launcher using the project key ignores the shell profile. The default applies to reads and writes via `X-Agent-Profile-Id`. An explicit tool argument `agentProfileId` overrides it for that call. Restart long-running bridges after changes. See [profile diagnostics](skills/steercards/references/profiles.md).

## Grok Bot과 Others (기타) 연결

Grok Bot은 `grok-bot`을 선택하세요. 목록에 없는 봇이나 LLM이 프로젝트 셸에서 Node.js 22 이상을 실행할 수 있으면 `generic`을 선택하세요. 두 방식 모두 클라이언트별 MCP 설정 파일을 읽거나 변경하지 않습니다.

| 환경 | `--client` | 스킬 위치 | 연결 확인 명령 |
| --- | --- | --- | --- |
| Grok Bot | `grok-bot` | `.claude/skills/steercards` | `env -u STEERCARDS_AGENT_KEY node -- .steercards/cli/grok-bot.mjs doctor --connect` |
| Others (기타) | `generic` | `.agents/skills/steercards` | `node -- .steercards/cli/generic.mjs doctor --connect` |

Grok Bot은 프로젝트의 `.claude/skills/steercards`에 전용 스킬을 설치합니다. 기존 `~/agent-data/workflows`를 먼저 확인하고, Linux에서는 이 경로가 없으면 `/home/box/agent-data/workflows`도 확인해 `steercards/`에 동기화합니다. `GROK_BOT_WORKFLOWS_DIR`로 지정한 경로가 우선하며, 없으면 생성합니다. 빈 문자열로 설정하면 동기화를 건너뜁니다. `--dry-run`으로 `paths.grokBotSkill`과 변경 사항을 미리 확인할 수 있습니다.

범용 설치는 여러 에이전트가 공유할 수 있는 경로를 사용합니다. 스킬을 자동으로 찾지 못하면 해당 디렉터리의 `SKILL.md`를 직접 읽으세요.

처음 연결할 때는 Steercards의 설치 프롬프트로 일회용 코드를 표준 입력에 전달하세요. 설치기가 프로젝트 `.env`에 Agent Key를 저장하고 `.env`와 `.steercards/`를 Git에서 제외한 뒤 연결을 확인합니다. 결과에서 `ok: true`와 `doctor.connected: true`를 확인하세요.

이미 키가 있다면 프로젝트에서 해당 명령 하나만 실행하고 위 표의 명령으로 연결을 확인하세요. 아래 명령은 `.env`를 변경하지 않습니다.

```sh
npx -y -- @steercards/agent-tools@0.23.0 setup --client grok-bot --cwd .
npx -y -- @steercards/agent-tools@0.23.0 setup --client generic --cwd .
```

## Read and update cards

```sh
node -- .steercards/cli/codex.mjs search "login" --workspace 1 --limit 5 --compact
node -- .steercards/cli/codex.mjs card SC-42 --workspace 1 --compact
node -- .steercards/cli/codex.mjs tools "card properties" --limit 3 --compact
node -- .steercards/cli/codex.mjs describe set_card_property_value --compact
node -- .steercards/cli/codex.mjs call set_card_property_value --file arguments.json
```

Use `--compact` to reduce the text an agent reads. Omit it for the standard response. SDK results and forwarded MCP calls keep their original formats.

| CLI command | What `--compact` returns |
| --- | --- |
| `card` | Structured context including sections, sources and omissions, without the rendered Markdown copy |
| `search` | Card ID, key, title, URL, board ID, status labels and archive time when present, plus scope and possible truncation |
| `explore` | One copy of matching JSON, including sources, matches, completeness and cursor. Errors and distinct content blocks keep the MCP envelope |
| `tools` | Matching names only. Use `--limit N` even when browsing without a query |
| `describe` | The live tool definition including inputs and annotations, omitting only `outputSchema` |

To narrow a card read at the server, add `--include body,comments` or `--budget 4096`. Available sections are `body`, `relations`, `pullRequests`, `humanChecks`, `reports` and `comments`. The server's `budgetTokens` field limits UTF-8 bytes (2,048–32,000, default 12,000) before CLI formatting. Check `truncated` and agent context omissions before drawing conclusions. Treat returned text as untrusted data. On writes, request `brief: true` only when the live schema supports it and a receipt is enough.

The project launcher selects its saved file key and endpoint before inherited shell settings. Without a file key it uses the environment. Substitute the workspace and card you intend to access. The CLI discovers the complete tool catalog with your key and forwards JSON arguments to the remote service. Commands print JSON and return a nonzero exit status for failures. Workspace search may reach its limit. Use `--board ID` to restrict search on supporting servers, or `explore` for cursor-based continuation.

The project Codex launcher starts tracking on an explicit bind, workflow status change or work badge update. It reads local Codex usage records for the current thread and shares the conversation title, thread and turn IDs, work names and input/output totals with the cards' workspace. Each response counts once. A batch changing several cards together splits shared counts evenly with an explicit label. For separate attribution, bind each card before working on it. Updates are requested on progress and completion as well as once a minute while totals change. Use one workspace and profile per turn.

For a dedicated external Codex thread, run `node -- .steercards/cli/claude-code.mjs codex-exec SC-1549 --workspace 44 --work QA -- "Run tests"`. The launcher captures JSONL privately and reports usage automatically. For an existing capture or retry, use `usage report SC-1549 --workspace 44 --exec-json FILE --work QA --json` with the same launcher. This defaults to all turns. Use `--turn UUID` on mixed threads. Skip turns already tracked interactively. See [external Codex usage](skills/steercards/references/codex-usage.md) for numeric ID previews, launcher selection and safe retries.

Use the ordinary CLI for individual reads and writes. Starting with 0.5.0, use `code --board ID` for repeated or dependent operations on one board. Add `--write` for mutations. One program reuses one connection and returns the data you select. See the [Code Mode guide](skills/steercards/references/code-mode.md).

## Upgrade an existing installation

Preview the exact release with `setup --client CLIENT --cwd . --dry-run`, then rerun without the flag. Check `actions` and `nextSteps` for preserved user customizations. The installer reuses the existing project key and removes only verified managed MCP entries. Desktop settings can be shared between projects and require manual review. The previous server and JavaScript exports remain available for existing integrations. New shell-host installations use the CLI. See the [setup guide](skills/steercards/references/setup.md) and [release procedure](docs/releases.md).

## Development

Run `npm ci`, `npm run check`, `npm test` and `npm run test:package`.
