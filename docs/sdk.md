# Steercards TypeScript SDK

Node.js 22 이상에서 ESM으로 사용합니다. 기존 CLI와 같은 패키지에 들어 있어 별도 setup 없이 Agent Key로 연결할 수 있습니다.

## 설치

```sh
npm install @steercards/agent-tools
# 또는
bun add @steercards/agent-tools
```

## 빠른 시작

프로젝트의 환경 변수나 Git에서 제외한 `.env`에 `STEERCARDS_AGENT_KEY`를 설정하세요. 아래 예제는 **실제로 카드를 생성하고 변경합니다**. 상태 속성으로 그룹화한 테스트 보드의 ID와 이동할 상태 옵션 ID를 사용하세요. `client.workspaces.list()`, `client.projects.list({ workspaceId })`, `client.boards.list({ projectId })`, `client.boards.get({ boardId })` 순으로 ID와 보드 속성을 확인할 수 있습니다.

```ts
import { createSteercardsClient } from '@steercards/agent-tools/sdk';

const client = createSteercardsClient();
try {
  const boardId = 42; // 테스트 보드 ID로 변경
  const toOptionId = 12; // 이동할 상태 옵션 ID로 변경
  const { board } = await client.boards.get({ boardId });
  const status = board.properties.find(p => p.id === board.groupingPropertyId);
  if (status?.type !== 'status' || !status.options.some(o => o.id === toOptionId)) {
    throw new Error('보드 그룹과 상태 옵션을 확인하세요.');
  }

  const { card } = await client.cards.create({
    boardId, title: 'SDK 테스트', description: '- [ ] 연결 확인',
    expectedGroupingPropertyId: status.id,
  });
  const cardId = card.id;
  await client.cards.update({ cardId, title: 'SDK 연결 테스트' });
  const { card: current } = await client.cards.get({ cardId });
  const task = await client.cards.setTask({
    cardId, taskIndex: 0, checked: true,
    expectedContentRevision: current.contentRevision,
  });
  const fromOptionId = current.propertyValues[String(status.id)];
  if (typeof fromOptionId !== 'number') throw new Error('현재 상태를 확인하세요.');
  await client.cards.move({
    cardId, propertyId: status.id, fromOptionId, toOptionId, beforeCardId: null,
  });
  await client.comments.add({ cardId, body: `완료한 항목 ${task.checklistProgress.completed}개` });
  console.log(current.key, current.url);
} finally {
  await client.close();
}
```

- `cardId`는 내부 ID입니다. `cards.get({ card: 'SC-42', workspaceId })` 또는 `cards.getByNumber({ key: 'SC-42', workspaceId })`로 표시 키를 조회할 수도 있습니다. 숫자 `card`는 워크스페이스의 카드 번호입니다.
- `setTask`에는 0부터 시작하는 `taskIndex`와 정확한 문구인 `taskText` 중 하나만 전달하세요. 기본 응답은 `key`, `contentRevision`, `checklistProgress`입니다. 전체 카드가 필요하면 `brief: false`를 전달하세요. `update`, `move`, `comments.add`는 반대로 `brief: true`로 응답을 줄일 수 있습니다.
- `beforeCardId: null`은 대상 열의 끝을 뜻합니다. 상태 전환 규칙이나 승인 조건이 있으면 이동을 거절할 수 있습니다. 각 메서드는 독립적인 요청이므로 앞서 성공한 변경은 유지됩니다.
- 에이전트가 실제 작업을 맡을 때는 [작업 상태 안내](../skills/steercards/references/card-work.md)를 따르세요. 클라이언트가 claim을 획득하거나 작업 배지를 자동으로 갱신하지 않습니다.

## 인증과 설정

`new SteercardsClient(options)`와 `createSteercardsClient(options)`는 같은 클라이언트를 즉시 반환합니다. 첫 요청에서 `loadConfig`로 설정을 읽습니다. 명시한 옵션, 프로세스 환경 변수, 선택한 파일 순으로 우선합니다.

| 옵션 | 사용 방법 |
| --- | --- |
| `apiKey` | 기본값은 `STEERCARDS_AGENT_KEY`입니다. 키를 소스나 로그에 남기지 마세요. |
| `url` | `STEERCARDS_MCP_URL` 또는 기본값 `https://steercards.com/api/mcp`를 사용합니다. HTTP는 로컬 루프백에서만 허용합니다. |
| `cwd`, `envFile` | 기본값은 현재 디렉터리와 `.env`입니다. 상대 경로는 `cwd` 기준이며 상위 폴더를 검색하지 않습니다. |
| `agentProfileId` | `STEERCARDS_AGENT_PROFILE_ID`의 소문자 UUID를 사용합니다. 기본 Runtime은 프로필 헤더도 전송합니다. |
| `actorName` | 쓰기 작업에 사용할 표시 이름입니다. 등록된 프로필의 이름은 바뀌지 않습니다. |
| `runtime` | 기존 `Runtime` 또는 `SteercardsRuntime` 구현을 전달하면 파일 로딩과 연결 설정을 건너뜁니다. 인증은 주입한 런타임이 담당합니다. |

```ts
import { SteercardsClient } from '@steercards/agent-tools';

await using client = new SteercardsClient({
  cwd: process.cwd(), envFile: '.env',
  apiKey: process.env.STEERCARDS_AGENT_KEY,
  agentProfileId: process.env.STEERCARDS_AGENT_PROFILE_ID,
  actorName: '빌드 봇',
});
const { workspaces } = await client.workspaces.list();
```

현재 도구의 입력 스키마에 있는 `agentProfileId`와 `actorName`에만 기본값을 넣습니다. 호출 인자에 직접 지정하면 해당 호출에 우선 적용됩니다. 조회 대상인 `profileId`는 별도 인자입니다.

`await using`을 지원하는 TypeScript 5.2 이상과 실행 환경에서는 블록을 벗어날 때 `Symbol.asyncDispose`로 종료합니다. 그 외에는 첫 예제처럼 `finally`에서 `await client.close()`를 호출하세요. 주입된 런타임도 클라이언트가 종료합니다. 같은 클라이언트를 여러 번 닫아도 종료 요청은 한 번만 전달합니다.

## 타입과 오류 처리

두 진입점 모두 같은 SDK와 타입을 내보냅니다. `ToolInputs`와 `ToolResults`는 MCP 도구 이름으로 조회합니다. 서버가 일반 객체로 선언한 응답은 확인된 필드에 타입을 제공하고 추가 필드는 `unknown`으로 둡니다. UUID, 길이, 숫자 범위와 권한은 서버가 검증합니다.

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

`structuredContent`를 우선 읽고 없으면 텍스트의 JSON을 읽습니다. `{ ok: true, data }`에서 `data`만 반환합니다. 예를 들어 예약 충돌처럼 `data.ok`가 거짓이면 호출자가 직접 처리합니다. `ok: false` 또는 MCP의 `isError: true`는 `SteercardsError`가 됩니다. 서버가 제공한 `details`와 MCP 응답 `rawResult`에는 비공개 정보가 포함될 수 있어 그대로 기록하지 마세요.

오류 코드가 없는 MCP 실패는 `TOOL_ERROR`, 해석할 수 없는 응답은 `INVALID_RESPONSE`, 연결 실패는 `TRANSPORT_ERROR`입니다. 설정 오류는 `CONFIG_ERROR`, 종료 후 호출은 `CLIENT_CLOSED`입니다. 자동 재시도는 없습니다. 쓰기 요청의 결과가 불확실하면 먼저 서버 상태를 확인하세요.

## 도구 탐색과 직접 호출

```ts
const tools = await client.listTools({ refresh: true });
const { inputSchema } = await client.describeTool('get_card');
const data: unknown = await client.callTool('get_card', { cardId: 123 });
const raw = await client.raw.callTool('get_card', { cardId: 123 });
console.log(raw.isError);
```

`callTool`은 새 도구도 이름으로 호출하며 기본 인자와 응답 처리는 리소스 메서드와 같습니다. `raw`는 런타임에 그대로 위임합니다. `raw.callTool`은 SDK의 인자 추가 없이 MCP `CallToolResult`를 반환하며 전송 예외도 그대로 전달합니다.

## 메서드와 MCP 도구

각 행은 `client`의 메서드 한 개와 서버 도구 한 개를 연결합니다. 읽기 전용 키 등 권한에 따라 실제 목록이 달라집니다. 현재 사용할 수 있는 도구와 입력 제약은 `listTools`와 `describeTool`로 확인하세요.

### client.workspaces

| 메서드 | MCP 도구 |
| --- | --- |
| `workspaces.list` | `list_workspaces` |
| `workspaces.create` | `create_workspace` |
| `workspaces.get` | `get_workspace` |
| `workspaces.rename` | `rename_workspace` |
| `workspaces.delete` | `delete_workspace` |
| `workspaces.getPlan` | `get_workspace_plan` |

### client.projects

| 메서드 | MCP 도구 |
| --- | --- |
| `projects.list` | `list_projects` |
| `projects.create` | `create_project` |
| `projects.rename` | `rename_project` |
| `projects.checkIdentifier` | `check_project_identifier` |
| `projects.delete` | `delete_project` |

### client.boards

| 메서드 | MCP 도구 |
| --- | --- |
| `boards.list` | `list_boards` |
| `boards.create` | `create_board` |
| `boards.rename` | `rename_board` |
| `boards.delete` | `delete_board` |
| `boards.get` | `get_board` |
| `boards.setGithubAutoMove` | `set_board_github_auto_move` |
| `boards.setGrouping` | `set_board_grouping` |

### client.cards

| 메서드 | MCP 도구 |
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

| 메서드 | MCP 도구 |
| --- | --- |
| `comments.list` | `list_comments` |
| `comments.add` | `add_comment` |
| `comments.delete` | `delete_comment` |

### client.properties

| 메서드 | MCP 도구 |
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

| 메서드 | MCP 도구 |
| --- | --- |
| `participants.listCandidates` | `list_participant_candidates` |
| `participants.previewMapping` | `preview_participant_mapping` |
| `participants.copyMapping` | `copy_participant_mapping` |
| `participants.listCards` | `list_participant_cards` |

### client.relations

| 메서드 | MCP 도구 |
| --- | --- |
| `relations.list` | `list_relations` |
| `relations.link` | `link_cards` |
| `relations.unlink` | `unlink_cards` |

### client.activity

| 메서드 | MCP 도구 |
| --- | --- |
| `activity.list` | `list_activity` |
| `activity.listCardFeed` | `list_card_feed` |
| `activity.listWorkspace` | `list_workspace_activity` |

### client.mentions

| 메서드 | MCP 도구 |
| --- | --- |
| `mentions.listMine` | `list_my_mentions` |
| `mentions.list` | `list_mentions` |
| `mentions.markRead` | `mark_mentions_read` |

### client.agentStatus

| 메서드 | MCP 도구 |
| --- | --- |
| `agentStatus.set` | `set_agent_status` |
| `agentStatus.clear` | `clear_agent_status` |

### client.claims

| 메서드 | MCP 도구 |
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

| 메서드 | MCP 도구 |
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

| 메서드 | MCP 도구 |
| --- | --- |
| `usage.getBudget` | `get_card_budget` |
| `usage.setBudget` | `set_card_budget` |
| `usage.reportCodex` | `report_codex_card_usage` |
| `usage.getRun` | `get_agent_run_usage` |
| `usage.reportRun` | `report_agent_run_usage` |
| `usage.getRunTotals` | `get_agent_run_usage_totals` |

### client.profiles

| 메서드 | MCP 도구 |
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
| `profiles.list` | `list_agent_profiles` |
| `profiles.get` | `get_agent_profile` |
| `profiles.create` | `create_agent_profile` |
| `profiles.update` | `update_agent_profile` |
| `profiles.deactivate` | `deactivate_agent_profile` |
| `profiles.activate` | `activate_agent_profile` |
| `profiles.setKeys` | `set_agent_profile_keys` |
| `profiles.requestHandoff` | `request_profile_handoff` |

### client.context

| 메서드 | MCP 도구 |
| --- | --- |
| `context.getDocument` | `get_context_document` |
| `context.listHistory` | `list_context_history` |
| `context.writeHandoffNote` | `write_handoff_note` |
| `context.restoreHandoffNote` | `restore_handoff_note` |

### client.completionReports

| 메서드 | MCP 도구 |
| --- | --- |
| `completionReports.list` | `list_completion_reports` |
| `completionReports.submit` | `submit_completion_report` |

### client.humanChecks

| 메서드 | MCP 도구 |
| --- | --- |
| `humanChecks.request` | `request_human_check` |
| `humanChecks.list` | `list_human_checks` |
| `humanChecks.get` | `get_human_check` |
| `humanChecks.cancel` | `cancel_human_check` |

### client.specs

| 메서드 | MCP 도구 |
| --- | --- |
| `specs.get` | `get_spec` |
| `specs.lintCard` | `lint_card` |
| `specs.list` | `list_specs` |
| `specs.exportMarkdown` | `export_spec_markdown` |
| `specs.updateSection` | `update_spec_section` |

### client.reservations

| 메서드 | MCP 도구 |
| --- | --- |
| `reservations.reserve` | `reserve_resource` |
| `reservations.release` | `release_resource` |
| `reservations.list` | `list_reservations` |

### client.artifacts

| 메서드 | MCP 도구 |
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

| 메서드 | MCP 도구 |
| --- | --- |
| `images.createUpload` | `create_image_upload` |
| `images.getUpload` | `get_image_upload` |
| `images.completeUpload` | `complete_image_upload` |
| `images.cancelUpload` | `cancel_image_upload` |
| `images.get` | `get_image` |

### client.webhooks

| 메서드 | MCP 도구 |
| --- | --- |
| `webhooks.list` | `list_webhooks` |
| `webhooks.create` | `create_webhook` |
| `webhooks.update` | `update_webhook` |
| `webhooks.delete` | `delete_webhook` |
| `webhooks.listDeliveries` | `list_webhook_deliveries` |
| `webhooks.resendDelivery` | `resend_webhook_delivery` |
