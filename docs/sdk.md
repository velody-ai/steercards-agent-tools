# Steercards TypeScript SDK

The SDK runs as an ES module on Node.js 22 or later. It ships with the Steercards CLI, so you can connect with your Agent Key without any extra setup.

## Installation

```sh
npm install @steercards/agent-tools
# or
bun add @steercards/agent-tools
```

## Quick Start

Set `STEERCARDS_AGENT_KEY` in your project's environment or in a `.env` file excluded from Git.

**This example creates and modifies a real card.** Use a test board grouped by a status property. Replace the sample IDs with the ID of that board and the ID of the destination status option.

To find the IDs and inspect the board's properties, call these methods in order.

1. `client.workspaces.list()`
2. `client.projects.list({ workspaceId })`
3. `client.boards.list({ projectId })`
4. `client.boards.get({ boardId })`

```ts
import { createSteercardsClient } from '@steercards/agent-tools/sdk';

const client = createSteercardsClient();
try {
  const boardId = 42; // Replace with your test board ID.
  const toOptionId = 12; // Replace with the destination status option ID.
  const { board } = await client.boards.get({ boardId });
  const status = board.properties.find(p => p.id === board.groupingPropertyId);
  if (status?.type !== 'status' || !status.options.some(o => o.id === toOptionId)) {
    throw new Error('Check the board grouping and status option.');
  }

  const { card } = await client.cards.create({
    boardId, title: 'SDK test', description: '- [ ] Check the connection',
    expectedGroupingPropertyId: status.id,
  });
  const cardId = card.id;
  await client.cards.update({ cardId, title: 'SDK connection test' });
  const { card: current } = await client.cards.get({ cardId });
  const task = await client.cards.setTask({
    cardId, taskIndex: 0, checked: true,
    expectedContentRevision: current.contentRevision,
  });
  const fromOptionId = current.propertyValues[String(status.id)];
  if (typeof fromOptionId !== 'number') throw new Error('Check the current status.');
  await client.cards.move({
    cardId, propertyId: status.id, fromOptionId, toOptionId, beforeCardId: null,
  });
  await client.comments.add({ cardId, body: `Completed items: ${task.checklistProgress.completed}` });
  console.log(current.key, current.url);
} finally {
  await client.close();
}
```

- `cardId` is the card's internal ID. To look up a card by its display key, use `cards.get({ card: 'SC-42', workspaceId })` or `cards.getByNumber({ key: 'SC-42', workspaceId })`. A numeric `card` value refers to the card number within the workspace.
- Pass exactly one of `taskIndex` (a zero-based index) or `taskText` (the exact checklist item text) to `setTask`. By default, it returns `key`, `contentRevision`, and `checklistProgress`. Pass `brief: false` to get the full card. For `update`, `move`, and `comments.add`, pass `brief: true` for a shorter response.
- `beforeCardId: null` places the card at the end of the destination column. Transition rules or approval requirements can block a move. Each method sends a separate request, so earlier changes remain in effect if a later request fails.
- When an agent takes on work, follow the [card workflow guide](../skills/steercards/references/card-work.md). The client does not automatically claim work or update the work badge.

## Authentication and configuration

Both `new SteercardsClient(options)` and `createSteercardsClient(options)` return a client immediately. On the first request, the client calls `loadConfig`. Explicit options take precedence over process environment variables, which take precedence over values in the selected file.

| Option | Usage |
| --- | --- |
| `apiKey` | Defaults to the value of `STEERCARDS_AGENT_KEY`. Keep the key out of source code and logs. |
| `url` | Uses `STEERCARDS_MCP_URL` or defaults to `https://steercards.com/api/mcp`. The client allows plain HTTP only for loopback addresses. |
| `cwd`, `envFile` | Default to the current working directory and `.env`, respectively. The client resolves relative paths from `cwd` and does not search parent directories. |
| `agentProfileId` | Uses the lowercase UUID in `STEERCARDS_AGENT_PROFILE_ID`. The default runtime also sends the profile header. |
| `actorName` | Sets the display name for write operations without changing the registered profile name. |
| `runtime` | Pass an existing `Runtime` or an implementation of `SteercardsRuntime` to skip file loading and connection setup. The supplied runtime handles authentication. |

```ts
import { SteercardsClient } from '@steercards/agent-tools';

await using client = new SteercardsClient({
  cwd: process.cwd(), envFile: '.env',
  apiKey: process.env.STEERCARDS_AGENT_KEY,
  agentProfileId: process.env.STEERCARDS_AGENT_PROFILE_ID,
  actorName: 'Build bot',
});
const { workspaces } = await client.workspaces.list();
```

The client supplies defaults for `agentProfileId` and `actorName` only when the tool's input schema includes those fields. Values you pass directly override the defaults for that call. The separate `profileId` argument identifies the profile to look up.

With TypeScript 5.2 or later and a runtime that supports `await using`, the client closes through `Symbol.asyncDispose` when it goes out of scope. Otherwise, call `await client.close()` in a `finally` block as in the first example. The client also closes any runtime you supply. Even if you close the client multiple times, it asks the runtime to close only once.

## Temporary profiles for subagents

The parent creates and ends the temporary profile. Pass its ID as `agentProfileId` for each subagent call to keep the project default unchanged. Both mutations return `{ profile: TemporaryAgentProfile }`. Import the type from `@steercards/agent-tools` or `@steercards/agent-tools/sdk`.

```ts
const { profile } = await client.profiles.createTemporary({ workspaceId, parentProfileId, name: 'Kanban' });
try {
  await client.profiles.listNotifications({ workspaceId, profileId: profile.id, agentProfileId: profile.id });
} finally {
  await client.profiles.endTemporary({ workspaceId, profileId: profile.id });
}
const { profiles } = await client.profiles.listTemporary({ workspaceId, parentProfileId, includeInactive: true });
```

## Types and error handling

Both entry points export the same SDK and types. Index `ToolInputs` and `ToolResults` by MCP tool name. When the server declares a response as a generic object, the SDK provides types for known fields and leaves additional fields as `unknown`. The server validates UUIDs, lengths, numeric ranges, and permissions.

The following examples assume you have an open `client`.

```ts
import { SteercardsError, type ToolInputs, type ToolResults } from '@steercards/agent-tools';

const input: ToolInputs['get_card'] = { card: 'SC-42', workspaceId: 1 };
try {
  const result: ToolResults['get_card'] = await client.cards.get(input);
  console.log(result.card.title);
} catch (error) {
  if (!(error instanceof SteercardsError)) throw error;
  console.error(error.toolName, error.code, error.status, error.message);
}
```

The SDK reads `structuredContent` first. If that field is absent, it parses the response text as JSON. For `{ ok: true, data }`, the SDK returns only `data`. If `data.ok` is false, as it can be for a reservation conflict, your code must handle that outcome.

A top-level `ok: false` or an MCP response with `isError: true` causes the SDK to throw a `SteercardsError`. The server's `details` and the MCP response in `rawResult` may contain private information. Redact sensitive fields before logging either value.

| Error code | Meaning |
| --- | --- |
| `TOOL_ERROR` | The MCP tool failed without providing an error code. |
| `INVALID_RESPONSE` | The SDK could not interpret the response. |
| `TRANSPORT_ERROR` | The connection failed. |
| `CONFIG_ERROR` | The client encountered a configuration error. |
| `CLIENT_CLOSED` | You called a method after closing the client. |

The SDK does not retry requests automatically. If you're unsure whether a write succeeded, check the server state before trying again.

## Tool discovery and direct calls

```ts
const tools = await client.listTools({ refresh: true });
const { inputSchema } = await client.describeTool('get_card');
const data: unknown = await client.callTool('get_card', { cardId: 123 });
const raw = await client.raw.callTool('get_card', { cardId: 123 });
console.log(raw.isError);
```

Use `callTool` to invoke a tool by name, including newly added tools. It applies the same argument defaults and response handling as the resource methods.

The `raw` interface delegates directly to the runtime. `raw.callTool` returns the MCP `CallToolResult` without adding SDK arguments and propagates transport exceptions unchanged.

## Methods and MCP tools

Each row maps a method on `client` to a server tool. The tools available to you depend on your permissions. For example, a read-only key limits which tools you can use. Call `listTools` to see the available tools and `describeTool` to check a tool's input constraints.

### client.workspaces

| Method | MCP tool |
| --- | --- |
| `workspaces.list` | `list_workspaces` |
| `workspaces.create` | `create_workspace` |
| `workspaces.get` | `get_workspace` |
| `workspaces.rename` | `rename_workspace` |
| `workspaces.delete` | `delete_workspace` |
| `workspaces.getPlan` | `get_workspace_plan` |

### client.projects

| Method | MCP tool |
| --- | --- |
| `projects.list` | `list_projects` |
| `projects.create` | `create_project` |
| `projects.rename` | `rename_project` |
| `projects.checkIdentifier` | `check_project_identifier` |
| `projects.delete` | `delete_project` |

### client.boards

| Method | MCP tool |
| --- | --- |
| `boards.list` | `list_boards` |
| `boards.create` | `create_board` |
| `boards.rename` | `rename_board` |
| `boards.delete` | `delete_board` |
| `boards.get` | `get_board` |
| `boards.setGithubAutoMove` | `set_board_github_auto_move` |
| `boards.setGrouping` | `set_board_grouping` |

### client.cards

| Method | MCP tool |
| --- | --- |
| `cards.search` | `search_cards` |
| `cards.explore` | `explore_cards` |
| `cards.createMany` | `create_cards` |
| `cards.archiveMany` | `archive_cards` |
| `cards.listArchived` | `list_archived_cards` |
| `cards.context` | `get_card_context` |
| `cards.listVersions` | `list_card_versions` |
| `cards.getVersion` | `get_card_version` |
| `cards.restoreVersion` | `restore_card_version` |
| `cards.get` | `get_card` |
| `cards.getByNumber` | `get_card_by_number` |
| `cards.setTask` | `set_card_task` |
| `cards.myNext` | `my_next_card` |
| `cards.start` | `start_card` |
| `cards.submit` | `submit_card` |
| `cards.proposeSplit` | `propose_split` |
| `cards.create` | `create_card` |
| `cards.update` | `update_card` |
| `cards.move` | `move_card` |
| `cards.delete` | `delete_card` |
| `cards.archive` | `archive_card` |
| `cards.restore` | `restore_card` |

### client.comments

| Method | MCP tool |
| --- | --- |
| `comments.list` | `list_comments` |
| `comments.add` | `add_comment` |
| `comments.delete` | `delete_comment` |

### client.properties

| Method | MCP tool |
| --- | --- |
| `properties.create` | `create_property` |
| `properties.update` | `update_property` |
| `properties.delete` | `delete_property` |
| `properties.move` | `move_property` |
| `properties.createOption` | `create_property_option` |
| `properties.updateOption` | `update_property_option` |
| `properties.deleteOption` | `delete_property_option` |
| `properties.moveOption` | `move_property_option` |
| `properties.setDefaultOption` | `set_default_property_option` |
| `properties.setCardValue` | `set_card_property_value` |

### client.participants

| Method | MCP tool |
| --- | --- |
| `participants.listCandidates` | `list_participant_candidates` |
| `participants.previewMapping` | `preview_participant_mapping` |
| `participants.copyMapping` | `copy_participant_mapping` |
| `participants.listCards` | `list_participant_cards` |

### client.relations

| Method | MCP tool |
| --- | --- |
| `relations.list` | `list_relations` |
| `relations.link` | `link_cards` |
| `relations.unlink` | `unlink_cards` |

### client.activity

| Method | MCP tool |
| --- | --- |
| `activity.list` | `list_activity` |
| `activity.listCardFeed` | `list_card_feed` |
| `activity.listWorkspace` | `list_workspace_activity` |

### client.mentions

| Method | MCP tool |
| --- | --- |
| `mentions.listMine` | `list_my_mentions` |
| `mentions.list` | `list_mentions` |
| `mentions.markRead` | `mark_mentions_read` |

### client.agentStatus

| Method | MCP tool |
| --- | --- |
| `agentStatus.set` | `set_agent_status` |
| `agentStatus.clear` | `clear_agent_status` |

### client.claims

| Method | MCP tool |
| --- | --- |
| `claims.get` | `get_card_claim` |
| `claims.listEvents` | `list_card_claim_events` |
| `claims.acquire` | `acquire_card_claim` |
| `claims.renew` | `renew_card_claim` |
| `claims.release` | `release_card_claim` |
| `claims.requestHandoff` | `request_card_claim_handoff` |
| `claims.cancelHandoff` | `cancel_card_claim_handoff` |
| `claims.acceptHandoff` | `accept_card_claim_handoff` |

### client.runs

| Method | MCP tool |
| --- | --- |
| `runs.list` | `list_agent_runs` |
| `runs.get` | `get_agent_run` |
| `runs.listEvents` | `list_agent_run_events` |
| `runs.start` | `start_agent_run` |
| `runs.updateProgress` | `update_agent_run_progress` |
| `runs.heartbeat` | `heartbeat_agent_run` |
| `runs.requestCancel` | `request_agent_run_cancel` |
| `runs.acknowledgeCancel` | `acknowledge_agent_run_cancel` |
| `runs.finish` | `finish_agent_run` |

### client.usage

| Method | MCP tool |
| --- | --- |
| `usage.getBudget` | `get_card_budget` |
| `usage.setBudget` | `set_card_budget` |
| `usage.reportCodex` | `report_codex_card_usage` |
| `usage.getRun` | `get_agent_run_usage` |
| `usage.reportRun` | `report_agent_run_usage` |
| `usage.getRunTotals` | `get_agent_run_usage_totals` |

### client.profiles

| Method | MCP tool |
| --- | --- |
| `profiles.setAveltar` | `set_agent_profile_aveltar` |
| `profiles.setIcon` | `set_agent_profile_icon` |
| `profiles.getAvatar` | `get_agent_profile_avatar` |
| `profiles.setCharacter` | `set_agent_profile_character` |
| `profiles.resetAvatar` | `reset_agent_profile_avatar` |
| `profiles.createAvatarUpload` | `create_agent_profile_avatar_upload` |
| `profiles.completeAvatarUpload` | `complete_agent_profile_avatar_upload` |
| `profiles.cancelAvatarUpload` | `cancel_agent_profile_avatar_upload` |
| `profiles.listNotifications` | `list_profile_notifications` |
| `profiles.acknowledgeNotifications` | `acknowledge_profile_notifications` |
| `profiles.reassignNotification` | `reassign_profile_notification` |
| `profiles.listMentions` | `list_profile_mentions` |
| `profiles.markMentionsRead` | `mark_profile_mentions_read` |
| `profiles.createTemporary` | `create_temporary_agent_profile` |
| `profiles.listTemporary` | `list_temporary_agent_profiles` |
| `profiles.endTemporary` | `end_temporary_agent_profile` |
| `profiles.list` | `list_agent_profiles` |
| `profiles.get` | `get_agent_profile` |
| `profiles.create` | `create_agent_profile` |
| `profiles.update` | `update_agent_profile` |
| `profiles.deactivate` | `deactivate_agent_profile` |
| `profiles.activate` | `activate_agent_profile` |
| `profiles.setKeys` | `set_agent_profile_keys` |
| `profiles.requestHandoff` | `request_profile_handoff` |

### client.context

| Method | MCP tool |
| --- | --- |
| `context.getDocument` | `get_context_document` |
| `context.listHistory` | `list_context_history` |
| `context.writeHandoffNote` | `write_handoff_note` |
| `context.restoreHandoffNote` | `restore_handoff_note` |

### client.completionReports

| Method | MCP tool |
| --- | --- |
| `completionReports.list` | `list_completion_reports` |
| `completionReports.submit` | `submit_completion_report` |

### client.humanChecks

| Method | MCP tool |
| --- | --- |
| `humanChecks.request` | `request_human_check` |
| `humanChecks.list` | `list_human_checks` |
| `humanChecks.get` | `get_human_check` |
| `humanChecks.cancel` | `cancel_human_check` |

### client.specs

| Method | MCP tool |
| --- | --- |
| `specs.get` | `get_spec` |
| `specs.lintCard` | `lint_card` |
| `specs.list` | `list_specs` |
| `specs.exportMarkdown` | `export_spec_markdown` |
| `specs.updateSection` | `update_spec_section` |

### client.reservations

| Method | MCP tool |
| --- | --- |
| `reservations.reserve` | `reserve_resource` |
| `reservations.release` | `release_resource` |
| `reservations.list` | `list_reservations` |

### client.artifacts

| Method | MCP tool |
| --- | --- |
| `artifacts.list` | `list_artifacts` |
| `artifacts.get` | `get_artifact` |
| `artifacts.write` | `write_artifact` |
| `artifacts.setPublic` | `set_artifact_public` |
| `artifacts.delete` | `delete_artifact` |
| `artifacts.createUpload` | `create_artifact_upload` |
| `artifacts.getUpload` | `get_artifact_upload` |
| `artifacts.completeUpload` | `complete_artifact_upload` |
| `artifacts.cancelUpload` | `cancel_artifact_upload` |
| `artifacts.getRequest` | `get_artifact_request` |
| `artifacts.getUrl` | `get_artifact_url` |

### client.images

| Method | MCP tool |
| --- | --- |
| `images.createUpload` | `create_image_upload` |
| `images.getUpload` | `get_image_upload` |
| `images.completeUpload` | `complete_image_upload` |
| `images.cancelUpload` | `cancel_image_upload` |
| `images.get` | `get_image` |

### client.webhooks

| Method | MCP tool |
| --- | --- |
| `webhooks.list` | `list_webhooks` |
| `webhooks.create` | `create_webhook` |
| `webhooks.update` | `update_webhook` |
| `webhooks.delete` | `delete_webhook` |
| `webhooks.listDeliveries` | `list_webhook_deliveries` |
| `webhooks.resendDelivery` | `resend_webhook_delivery` |
