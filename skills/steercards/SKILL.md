---
name: steercards
description: Find, read and work on Steercards cards and manage workspaces through the project CLI. Use for requested board operations or substantive work tracked in Steercards, including deciding whether and how to split a card ("split this card", "break this down", "이 카드 쪼개줘").
---

# Steercards

Use `/steercard-connect-bot <handle>` in Claude Code or `$steercard-connect-bot <handle>` in Codex. You can also ask “Steercards에 <handle> 봇 실시간 연결해줘.” or “Connect the <handle> bot to Steercards with Live Link.” Install the optional skill with `npx -y -- @steercards/agent-tools skill install --client codex --skill steercard-connect-bot` (use `--client claude-code` for Claude Code).

For [Live Link](references/live-link.md), use `connect <handle> --once` with the existing `.env` `STEERCARDS_AGENT_KEY`. Never create or replace a key to connect a bot. Reserve six-digit pairing for a first-time machine without a key.

Run the CLI in the project shell. Setup returns `cliPath`. The examples use Codex. For Claude Code or Cursor, substitute `claude-code.mjs` or `cursor.mjs`. Node.js 22 or later is required.

Grok Bot은 `.steercards/cli/grok-bot.mjs`, Others (기타)는 `.steercards/cli/generic.mjs`를 사용하세요. 아래 예시의 경로를 설치 결과의 `cliPath`로 바꾸세요. [설치 안내](references/setup.md)에서 스킬 위치와 연결 확인 방법을 볼 수 있습니다.

| Request | Command |
| --- | --- |
| Find cards | `node -- .steercards/cli/codex.mjs search "login" --workspace 1` |
| Read a card | `node -- .steercards/cli/codex.mjs card SC-42 --workspace 1` |
| Discover workspaces | `node -- .steercards/cli/codex.mjs call list_workspaces` |

Check the default identity with `profile show` and verify read access with `doctor --connect`. When requested, use `profile set @handle --workspace ID` or `profile clear`. See [profiles](references/profiles.md) for per-call overrides.

Use the user's workspace ID and card key. Search and card reads print JSON. Report source links, scope and incomplete results. Use [exploration](references/exploration.md) for board filters, evidence and cursor continuation.

When asked to **work on** a card, read its context and [card work](references/card-work.md). Check ownership, use `set_agent_status`, keep the card updated and finish with `clear_agent_status`. For claims and fences see [claims and runs](references/claims-runs.md). Use the board for requested operations and substantive implementation. Handle ordinary chat and quick edits directly.

When asked to **split, break down or decompose** a card (or a failed run suggests it), read [split card](references/split-card.md) first. Decide whether to split at all; keeping the card whole is often right. A direct request to split a card is the approval: create the children and report. A split you start yourself needs approval first.

**Interactive Codex usage during card work.** At the start of every assigned turn and before switching to another card, run `node .agents/skills/steercards/scripts/codex-usage.mjs bind CARD_ID "short conversation title" "work name"` with the resolved numeric ID. Multiple cards in one workspace can share a turn. Keep the same profile. Use a short non-sensitive name in the user's language, e.g. “서버 구현” or “QA”. To change work on the current card use `node .agents/skills/steercards/scripts/codex-usage.mjs work CARD_ID "new work name"`. Keep repeated work names consistent. Looking up a card does not switch tasks.

The Codex project CLI automatically starts or switches tracking after a confirmed status transition or work badge update. It requests a refresh on progress, comments, checklist edits, handoff and completion. For writes outside the CLI, bind first and run `node .agents/skills/steercards/scripts/codex-usage.mjs flush` after the change. Report tracking failures and continue the requested work.

**External Codex runs.** Use the project launcher’s `codex-exec CARD_KEY --workspace ID --work NAME -- "Run tests"` for a dedicated thread. For a separate capture or retry, use `usage report CARD_KEY --workspace ID --exec-json FILE --work NAME --json` before clearing status. This includes all turns by default. Skip turns already tracked interactively. See [Codex usage](references/codex-usage.md) for turn selection and retries.

Use ordinary CLI commands by default. For repeated or dependent operations on one board, use [Code Mode](references/code-mode.md). Add `--write` when the requested sequence includes changes.

For any other operation, use the same launcher with `tools "query"`, `describe NAME`, then `call NAME --stdin` with a JSON object. Check both tool and product errors. After an uncertain write, read the affected state before retrying. Server permissions apply to every command. See [cards](references/cards.md) for properties, relations and bulk `archive_cards`, [files](references/files.md) for private HTML bundles, public links and selection drafts, and [collaboration](references/collaboration.md) for comments and handoffs.

For installation and key recovery use [setup](references/setup.md). Keep keys in the project environment and omit them from commands, output and commits.
