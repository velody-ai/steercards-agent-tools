# CLI installation and recovery

Open the intended project in a shell-enabled session. Follow the Steercards Agent connection prompt for this client and operating system. Send the one-use installation code via stdin. Keep its exact endpoint and use project `.env`. The installer protects existing keys and checks the connection once.

When the installer returns `confirmation-required`, ask its question and wait for the user to select keep or replace. On success use `setup.cliPath` immediately. If a code may have been consumed, inspect whether the key was saved without printing it. Preserve saved credentials, rerun plain setup, and run `doctor --connect`. Check code status before requesting another code. Preserve reused keys.

To choose a default, append `--agent-profile @builder --workspace 42` or `--agent-profile UUID` to setup. Plain setup uses an existing project `.env` key for this option. Code setup uses the saved or kept key, including with `--keep-agent-key`. Without the option, setup preserves the profile and code setup checks it with the resulting key. Dry runs skip verification and writes. If selection fails after redemption, keep the key and use `profile set` followed by `doctor --connect` without replaying the code.

Only the project `.env` supports automatic profile edits. For a custom file, set `STEERCARDS_AGENT_PROFILE_ID` to a lowercase UUID there. The launcher ignores a shell profile when using a project key. Ordinary CLI and stdio `serve` prefer the shell variable. Restart running bridges after changes.

To preview a migration, run the chosen exact npm version with `setup --client CLIENT --cwd . --dry-run`. Setup removes unmodified owned project server entries and reports any manual review in nextSteps. Back up customized skills before merging. Shared desktop or manually configured entries require individual review. Use CLI commands from a host with a project shell. A project launcher checks for optional updates on first use and periodically afterward. Run the suggested exact version only after the user chooses to update.

For [external Codex usage](codex-usage.md), run the installed script from the project root. It prefers a unique launcher matching its skill directory, then the only installed project launcher. Codex and generic share `.agents`, and Claude Code and Grok Bot share `.claude`. Use `report ... --client CLIENT` to choose between them. Interactive tracking prefers `codex.mjs`.

## Grok Bot과 Others (기타)

- Grok Bot은 `--client grok-bot`으로 설치합니다. Grok Bot이 읽을 수 있는 `.claude/skills/steercards`에 스킬을 설치합니다. 프로젝트에서 `node -- .steercards/cli/grok-bot.mjs doctor --connect`로 확인합니다.
- 목록에 없는 셸 환경은 `--client generic`으로 설치합니다. 여러 에이전트가 사용할 수 있는 `.agents/skills/steercards`에 스킬을 설치합니다. 프로젝트에서 `node -- .steercards/cli/generic.mjs doctor --connect`로 확인합니다.

두 환경 모두 클라이언트별 MCP 설정을 건드리지 않습니다. Claude Code 또는 Codex와 스킬 경로를 공유하므로 기존 스킬이 다르면 덮어쓰지 말고 먼저 백업하고 비교하세요. 이전에 다른 클라이언트 ID로 설치했다면 해당 ID로 먼저 같은 버전까지 업데이트한 뒤 새 ID로 설치하세요.
