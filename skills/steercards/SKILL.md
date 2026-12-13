---
name: steercards
description: Find, read and work on Steercards cards and manage workspaces through the project CLI. Use for requested board operations or substantive work tracked in Steercards.
---

# Steercards

Run the CLI in the project shell. Setup returns `cliPath`. The examples use Codex. For Claude Code or Cursor, substitute `claude-code.mjs` or `cursor.mjs`. Node.js 22 or later is required.

| Request | Command |
| --- | --- |
| Find cards | `node -- .steercards/cli/codex.mjs search "login" --workspace 1` |
| Read a card | `node -- .steercards/cli/codex.mjs card SC-42 --workspace 1` |
| Discover workspaces | `node -- .steercards/cli/codex.mjs call list_workspaces` |

Use the user's workspace ID and card key. Search and card reads print JSON. Report source links, scope and incomplete results. Use [exploration](references/exploration.md) for board filters, evidence and cursor continuation.

When asked to **work on** a card, read its context and [card work](references/card-work.md). Check ownership, use `set_agent_status`, keep the card updated and finish with `clear_agent_status`. For claims and fences see [claims and runs](references/claims-runs.md). Use the board for requested operations and substantive implementation. Handle ordinary chat and quick edits directly.

Use ordinary CLI commands by default. For repeated or dependent operations on one board, use [Code Mode](references/code-mode.md). Add `--write` when the requested sequence includes changes.

For any other operation, use the same launcher with `tools "query"`, `describe NAME`, then `call NAME --stdin` with a JSON object. Check both tool and product errors. After an uncertain write, read the affected state before retrying. Server permissions apply to every command. See [cards](references/cards.md) for properties, relations and bulk `archive_cards`, [files](references/files.md) for private HTML bundles, public links and selection drafts, and [collaboration](references/collaboration.md) for comments and handoffs.

For a Codex turn explicitly assigned to a card (including planning, implementation, review and their continuations), immediately run `node .agents/skills/steercards/scripts/codex-usage.mjs bind CARD_ID "short conversation title" "work name"` after resolving the card. Name the actual work in the user's language, e.g. “요구사항 정리”, “서버 구현” or “QA”. These are examples, not fixed categories. Reuse the same short, non-sensitive name for the same work on that card, including across turns. Keep one card per turn. Before switching to a different task within that turn, run `node .agents/skills/steercards/scripts/codex-usage.mjs work CARD_ID "new work name"`. This records a local boundary for subsequent responses without an MCP call. Avoid splitting individual tool calls into tasks. A reference to another card does not change the target. The project CLI signals the watcher after card changes. When changing the card through another local tool, run `node .agents/skills/steercards/scripts/codex-usage.mjs flush` with that change. The watcher reads only this thread, reports counts on changes at most once a minute and flushes at turn completion. If reporting is unavailable, surface the limitation and continue the requested work.

For installation and key recovery use [setup](references/setup.md). Keep keys in the project environment and omit them from commands, output and commits.
