# Steercards Agent Tools

Access Steercards from a project shell with Node.js 22 or later. Use the Agent connection guide in Steercards to create a project installation prompt. It sets up credentials, the CLI and the matching agent skill.

## Install with an existing project key

Store `STEERCARDS_AGENT_KEY` in the project environment or its gitignored `.env`. From the project directory run:

```sh
npx -y -- @steercards/agent-tools@0.12.0 setup --client codex --cwd .
node -- .steercards/cli/codex.mjs doctor --connect
node -- .steercards/cli/codex.mjs call list_workspaces
```

For Claude Code and Cursor select `claude-code` or `cursor` and use the returned `cliPath`. A shell-enabled project session can use the installed CLI immediately. Shell-less chat sessions cannot execute it.

See the [artifact guide](skills/steercards/references/files.md) for private HTML bundles, public links and selection drafts.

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
| Grok Bot | `grok-bot` | `.claude/skills/steercards` | `node -- .steercards/cli/grok-bot.mjs doctor --connect` |
| Others (기타) | `generic` | `.agents/skills/steercards` | `node -- .steercards/cli/generic.mjs doctor --connect` |

Grok Bot은 기존에 읽을 수 있는 Claude Code 스킬 경로를 사용합니다. 범용 설치는 여러 에이전트가 공유할 수 있는 경로를 사용합니다. 스킬을 자동으로 찾지 못하면 해당 디렉터리의 `SKILL.md`를 직접 읽으세요.

처음 연결할 때는 Steercards의 설치 프롬프트로 일회용 코드를 표준 입력에 전달하세요. 설치기가 프로젝트 `.env`에 Agent Key를 저장하고 `.env`와 `.steercards/`를 Git에서 제외한 뒤 연결을 확인합니다. 결과에서 `ok: true`와 `doctor.connected: true`를 확인하세요.

이미 키가 있다면 프로젝트에서 해당 명령 하나만 실행하고 위 표의 명령으로 연결을 확인하세요. 아래 명령은 `.env`를 변경하지 않습니다.

```sh
npx -y -- @steercards/agent-tools@0.12.0 setup --client grok-bot --cwd .
npx -y -- @steercards/agent-tools@0.12.0 setup --client generic --cwd .
```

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

For a separate Codex run, capture `codex exec --json` output privately and report from the project with the original local sessions. This example uses Claude Code.

```sh
node -- .claude/skills/steercards/scripts/codex-usage.mjs report SC-1549 --exec-json codex-output.jsonl --work QA --json
```

Use `--turn UUID` on a resumed thread or `--all-turns` when every turn belongs to the same card. Skip turns already tracked interactively. See [external Codex usage](skills/steercards/references/codex-usage.md) for numeric ID previews, launcher selection and safe retries.

Use the ordinary CLI for individual reads and writes. Starting with 0.5.0, use `code --board ID` for repeated or dependent operations on one board. Add `--write` for mutations. One program reuses one connection and returns the data you select. See the [Code Mode guide](skills/steercards/references/code-mode.md).

## Upgrade an existing installation

Preview the exact release with `setup --client CLIENT --cwd . --dry-run`, then rerun without the flag. Check `actions` and `nextSteps` for preserved user customizations. The installer reuses the existing project key and removes only verified managed MCP entries. Desktop settings can be shared between projects and require manual review. The previous server and JavaScript exports remain available for existing integrations. New shell-host installations use the CLI. See the [setup guide](skills/steercards/references/setup.md) and [release procedure](docs/releases.md).

## Development

Run `npm ci`, `npm run check`, `npm test` and `npm run test:package`.
