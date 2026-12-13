# Reporting external Codex usage

Use `report` when another agent or a script ran Codex for a card and the turn has no interactive collector. Run it from the project root on the machine with the original Codex sessions. For interactive Codex work, use [bind, work and flush](card-work.md) throughout the turn, especially when switching cards.

## Capture and report a run

For example, in a Claude Code project, capture stdout from a dedicated run and report it after Codex finishes.

```sh
codex exec --json "Run the regression tests" > codex-output.jsonl
node -- .claude/skills/steercards/scripts/codex-usage.mjs report SC-1549 \
  --exec-json codex-output.jsonl --title "Regression tests" --work QA --json
```

Keep the capture private. It can contain prompts, tool results and other project data. The script reads the thread ID from `thread.started`. It calculates counts from local rollout records under `$CODEX_HOME/sessions` (default `~/.codex/sessions`). The summary in `turn.completed.usage` is ignored.

To preview a specific turn, use the numeric database ID. Replace the example ID and supply the two UUIDs.

```sh
node -- .claude/skills/steercards/scripts/codex-usage.mjs report 1234 \
  --thread "$THREAD_ID" --turn "$TURN_ID" --work QA --dry-run --json
```

Review the title, attribution and counts, then repeat without `--dry-run` to submit.

## Arguments

```text
codex-usage.mjs report CARD_ID
  [--thread THREAD_ID] [--exec-json FILE]
  [--turn TURN_ID | --all-turns]
  [--title TITLE] [--work NAME] [--profile PROFILE_UUID]
  [--client CLIENT] [--dry-run] [--json]
```

- Supply a positive numeric card ID or a key such as `SC-1549`. The launcher resolves keys with `card KEY`. If lookup is ambiguous, use the verified numeric ID. The number in a key can differ from that ID.
- Supply at least one thread source. All IDs must agree. The command ignores the caller's `CODEX_THREAD_ID`.
- A single turn with usage is selected automatically. On a resumed thread, use `--turn UUID` for one turn. Use `--all-turns` only if **every** eligible turn belongs to this card and work name. Reports follow rollout order. Missing start or completion events do not exclude usage.
- Choose a non-sensitive title (1–160 characters). The default is the session index title or `Codex`. The server stores the initial title. Choose one work name (1–64 characters after whitespace normalization, default `카드 작업`). To use different names, report turns separately.
- The launcher supplies the project's default profile through its request header. Use `--profile` with a lowercase UUID to override it for this report only. Saved credentials and profile settings stay unchanged.
- `--dry-run` shows planned payloads without launching the CLI, uploading or writing usage state. It requires a numeric ID because resolving a key calls the CLI. A live report sends card, thread and turn IDs, title, work breakdown, counts, partial flag, revision and any profile override. Raw rollout records and prompts stay local.
- `--json` prints one JSON result with per-turn outcomes. Warnings go to stderr. Any failure sets a nonzero exit status. Check each turn after a batch failure.

## Choose a launcher

Use the script under the installed skill's `scripts/` directory. The command looks only in the current project's `.steercards/cli/`. It prefers a unique launcher matching the skill directory, then the sole installed launcher. Use `--client` to select explicitly when several qualify. If none exists, run [project setup](setup.md).

| Skill directory | Client and launcher |
| --- | --- |
| `.agents/skills/steercards` | `codex.mjs` or `generic.mjs` |
| `.claude/skills/steercards` | `claude-code.mjs` or `grok-bot.mjs` |
| `.cursor/skills/steercards` | `cursor.mjs` |
| Extracted desktop skill | `claude-desktop.mjs` when installed with CLI support |

Use the filename without `.mjs`, for example `--client grok-bot`. Both `codex-app` and `codex-cli` select `codex`.

## Accounting and recovery

Each turn sends one cumulative `report_codex_card_usage` snapshot. Each distinct response ID advances the revision once. Missing IDs advance the revision with unknown counts. Missing dimensions remain null until observed, confirmed zeros stay zero and incomplete totals carry `partial: true`. If there are no usage records, check the thread, turn and Codex home. Retry after an incomplete final line has been written.

Keep rollouts append-only. After a timeout or partial failure, retry with the same card, profile and work name. Identical snapshots and stale revisions both return `applied: false`, a successful no-op. Appended responses increase the revision and replace earlier cumulative totals. Truncation can produce a stale revision. For `CODEX_USAGE_CONFLICT`, check earlier card allocations and work names before retrying. Never force a higher revision. If a local interactive binding exists, use the original collector's `flush` command.

[Agent run usage](claims-runs.md) uses `report_agent_run_usage` with run IDs, event IDs and independent revisions. Keep that accounting separate.
