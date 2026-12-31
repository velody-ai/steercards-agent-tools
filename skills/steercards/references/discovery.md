# Discovery, scope and recovery

Search by outcome with `tools "query" --limit 3 --compact` for names only. Omit `--compact` for descriptions. Use `describe NAME --compact` for live inputs, omitting the flag for output schemas. Call exact names. Check for new tools before assuming a feature is missing.

## Find the target cheaply

- Known key → `get_card` or `get_card_by_number`. Many tools derive parent IDs from `cardId` or accept `card` (key or workspace number) and optional `workspaceId`. `card:42` differs from `cardId:42`. Use returned URLs and canonical keys even for aliases.
- Unknown scope → `list_workspaces`, `list_projects(workspaceId)`, `list_boards(projectId)`. Skip known levels. Names can repeat. No global workspace switch exists.
- Titles and bodies → `search_cards` with a small limit and supported filters. For multiple expressions, line evidence or scoped investigation see [exploration](exploration.md). Stop when titles, relevance and links suffice. Disclose partial coverage.
- Active board participants → `list_participant_cards` by exact kind/ID. For properties, layout and grouping use `get_board` (omits full bodies). For workspace limits use `get_workspace_plan`.

For [card context](context.md), use `card SC-42 --workspace 1 --compact` to skip duplicate rendered Markdown. To narrow the request, add `--include body,comments` (also supports `relations`, `pullRequests`, `humanChecks`, `reports`) or `--budget 4096` (2048–32000 UTF-8 bytes). Check truncation and omissions before relying on results. Keep required instructions and evidence.

## Authorization

Key owner role, membership, workspace restrictions, read-only setting and profile scope all apply. `agentProfileId` or `X-Agent-Profile-Id` selects a profile without expanding access. Read-only keys hide writes. Visible tools can still require a human (e.g. notification reassignment). Report denials without bypassing them.

## Recovery

- 401 → Check key presence, expiry and revocation privately.
- 403 → Check role, workspace, profile and read-only restrictions.
- 404 → Check identity and parent scope. Inaccessible resources can appear absent.
- 409 → Read current state and reconcile. Never automatically replace expected revisions or confirmation names.
- 429 → Respect `Retry-After`. Reduce polling and repeated discovery.
- Lost write response or 5xx → Check whether it committed before retrying, especially creates and comments. Even `AGENT_AUDIT_UNAVAILABLE` can follow success.

Retry request/event IDs only with the same complete payload and original revision/version. For changed decisions after conflicts, use new IDs as the schema requires.

Pass exact `nextCursor`, `nextBefore` or `nextAfterId` values to the matching input. Discard when target or filters change.

Stateless HTTP MCP at `/api/mcp` uses Bearer auth and one JSON-RPC message per request. The SDK negotiates protocol. Never forge browser Origin headers or change signed storage hosts. Feeds use their own polling contracts without requiring subscriptions.
