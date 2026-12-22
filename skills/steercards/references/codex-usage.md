# Reporting external Codex usage

Use `usage report` when another agent or a script ran Codex for a card and the turn has no interactive collector. Run it from the project root on the machine with the original Codex sessions. For interactive Codex work, use [bind, work and flush](card-work.md) throughout the turn, especially when switching cards.

## Capture and report a run

For a thread dedicated to one card and work name, prefer the project launcher’s `codex-exec`. Substitute your installed launcher.

```sh
node -- .steercards/cli/grok-bot.mjs codex-exec SC-1549 --workspace 44 --work QA -- "Run the regression tests"
```

Put `--work`, `--workspace`, `--title`, `--profile`, `--client` and `--json-out FILE` before `--`. Without the separator, the first unrecognized option or positional starts the Codex arguments. A leading `exec` is optional. The wrapper adds `--json` and saves stdout in a new private file (0600, temporary directory by default). It prints a JSON summary with `jsonOut` and `exitCode` on stdout. Read the file privately for the actual output. Codex stderr, the path and reporting diagnostics go to stderr.

Once a thread starts, the wrapper reports all turns even if Codex fails. It preserves the Codex exit status and prints a retry command on reporting failure. For a separate `codex exec --json` capture or retry, run:

```sh
node -- .steercards/cli/grok-bot.mjs usage report SC-1549 --workspace 44 \
  --exec-json codex-output.jsonl --title "Regression tests" --work QA --json
```

Keep the capture private. It can contain prompts, tool results and other project data. The script reads the thread ID from `thread.started`. It calculates counts from local rollout records under `$CODEX_HOME/sessions` (default `~/.codex/sessions`). The summary in `turn.completed.usage` is ignored.

To preview a specific turn, use the numeric database ID. Replace the example ID and supply the two UUIDs.

```sh
node -- .steercards/cli/grok-bot.mjs usage report 1234 \
  --thread "$THREAD_ID" --turn "$TURN_ID" --work QA --dry-run --json
```

Review the title, attribution and counts, then repeat without `--dry-run` to submit.

## Arguments

```text
usage report CARD_KEY_OR_ID [--workspace ID]
  [--thread THREAD_ID] [--exec-json FILE]
  [--turn TURN_ID | --all-turns]
  [--title TITLE] [--work NAME] [--profile PROFILE_UUID]
  [--client CLIENT] [--dry-run] [--json]
```

- Supply a positive numeric card ID or a key such as `SC-1549`. The launcher resolves keys with `card KEY`. Add `--workspace ID` (positive safe integer) to scope that lookup. Numeric IDs skip lookup. If lookup is ambiguous, use the verified numeric ID. The number in a key can differ from that ID.
- Supply at least one thread source. All IDs must agree. The command ignores the caller's `CODEX_THREAD_ID`.
- `--exec-json` defaults to `--all-turns`. Use `--turn UUID` on mixed threads. With `--thread` alone, multiple turns require an explicit choice. Only report all turns if **every** eligible turn belongs to this card and work name. Reports follow rollout order. Missing start or completion events do not exclude usage.
- Choose a non-sensitive title (1–160 characters). The default is the session index title or `Codex`. The server stores the initial title. Choose one work name (1–64 characters after whitespace normalization, default `카드 작업`). To use different names, report turns separately.
- The launcher supplies the project's default profile through its request header. Use `--profile` with a lowercase UUID to override it for this report only. Saved credentials and profile settings stay unchanged.
- `--dry-run` shows planned payloads without launching the CLI, uploading or writing usage state. It requires a numeric ID because resolving a key calls the CLI. A live report sends card, thread and turn IDs, title, work breakdown, counts, partial flag, revision and any profile override. Raw rollout records and prompts stay local.
- `--json` prints one JSON result with per-turn outcomes. Warnings go to stderr. Any failure sets a nonzero exit status. Check each turn after a batch failure.

## Choose a launcher

The project CLI infers the client from its launcher filename unless you pass `--client`. The standalone `scripts/codex-usage.mjs report` in the installed skill accepts the same report options. The command looks only in the current project's `.steercards/cli/`. It prefers a unique launcher matching the skill directory, then the sole installed launcher. Use `--client` to select explicitly when several qualify. If none exists, run [project setup](setup.md).

| Skill directory | Client and launcher |
| --- | --- |
| `.agents/skills/steercards` | `codex.mjs` or `generic.mjs` |
| `.claude/skills/steercards` | `claude-code.mjs` or `grok-bot.mjs` |
| `.cursor/skills/steercards` | `cursor.mjs` |
| Extracted desktop skill | `claude-desktop.mjs` when installed with CLI support |

Use the filename without `.mjs`, for example `--client grok-bot`. Both `codex-app` and `codex-cli` select `codex`.

## Accounting and recovery

Successful project CLI reports (including automatic reports) save a timestamp, thread ID and turn count in `.steercards/usage/reported/<cardId>.json`. Without a marker newer than six hours, non-Codex launchers print a reminder to stderr after `clear_agent_status`, `submit_card` or `finish_agent_run`, including in Code Mode. The write stands. Ignore the notice if you did not run Codex. Successful standalone `scripts/codex-usage.mjs report` runs record the same marker. Dry runs do not.

Each turn sends one cumulative `report_codex_card_usage` snapshot. Each distinct response ID advances the revision once. Missing IDs advance the revision with unknown counts. Missing dimensions remain null until observed, confirmed zeros stay zero and incomplete totals carry `partial: true`. If there are no usage records, check the thread, turn and Codex home. Retry after an incomplete final line has been written.

Keep rollouts append-only. After a timeout or partial failure, retry with the same card, profile and work name. Identical snapshots and stale revisions both return `applied: false`, a successful no-op. Appended responses increase the revision and replace earlier cumulative totals. Truncation can produce a stale revision. For `CODEX_USAGE_CONFLICT`, check earlier card allocations and work names before retrying. Never force a higher revision. If a local interactive binding exists, use the original collector's `flush` command.

[Agent run usage](claims-runs.md) uses `report_agent_run_usage` with run IDs, event IDs and independent revisions. Keep that accounting separate.
