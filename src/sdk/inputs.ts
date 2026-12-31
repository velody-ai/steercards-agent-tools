// Full MCP profile, steercards-prototype b16fdd0. Numeric bounds, lengths and UUIDs are validated by the server.
export type ClaimFence = { claimId: string; generation: number; runId: string };
export type PropertyValue =
  | Array<{ kind: 'user' | 'profile'; id: string }>
  | Array<string>
  | string
  | number
  | boolean
  | Array<number>
  | { start: string; end: string | null }
  | null;
export type ContextSource =
  | { kind: 'workspace'; workspaceId: number }
  | { kind: 'project'; workspaceId: number; projectId: number }
  | { kind: 'profile'; workspaceId: number; profileId: string }
  | { kind: 'card'; workspaceId: number; cardId: number; profileId: string };
export type ProfileCharacter =
  | {
      version: 1;
      seed: string;
      parts: { body: 'pocket' | 'sprout' | 'petal' | 'cloud' | 'drop'; face: 'smile' | 'beam' | 'wink' };
      colors: { palette: 'lime' | 'lilac' | 'peach' | 'sky' | 'mint' };
    }
  | {
      version: 2;
      seed: string;
      parts: { body: 'pocket' | 'sprout' | 'petal' | 'cloud' | 'drop'; face: 'smile' | 'beam' | 'wink' };
      colors: {
        palette: 'lime' | 'lilac' | 'peach' | 'sky' | 'mint' | 'coral' | 'amber' | 'teal' | 'indigo' | 'rose';
      };
    }
  | {
      version: 3;
      seed: string;
      parts: {
        body: 'orb' | 'tile' | 'diamond' | 'flower' | 'triangle' | 'capsule';
        face: 'smile' | 'beam' | 'wink';
      };
      colors: {
        palette: 'lime' | 'lilac' | 'peach' | 'sky' | 'mint' | 'coral' | 'amber' | 'teal' | 'indigo' | 'rose';
      };
    }
  | {
      version: 4;
      seed: string;
      parts: {
        body: 'circle' | 'triangle' | 'square' | 'pentagon' | 'hexagon' | 'octagon' | 'oval';
        face: 'calm' | 'focused' | 'surprised' | 'sleepy' | 'unimpressed' | 'sad' | 'sharp' | 'shy';
        gaze: 'front' | 'up' | 'down' | 'left' | 'right' | 'up-left' | 'up-right' | 'down-left' | 'down-right';
        tilt: 0 | -30 | -15 | 15 | 30 | 45;
      };
      colors: {
        palette:
          | 'red'
          | 'orange'
          | 'amber'
          | 'lemon'
          | 'lime'
          | 'green'
          | 'emerald'
          | 'teal'
          | 'sky'
          | 'blue'
          | 'indigo'
          | 'purple'
          | 'magenta'
          | 'pink'
          | 'rose'
          | 'brown'
          | 'sand'
          | 'gray'
          | 'slate'
          | 'navy';
      };
    };
export type Aveltar = {
  version: 'v1';
  seed: string;
  character?:
    | 'flower'
    | 'cat'
    | 'rabbit'
    | 'monster'
    | 'frog'
    | 'star'
    | 'tomato'
    | 'dog'
    | 'cloud'
    | 'ghost'
    | 'bear'
    | 'duck'
    | 'imp'
    | 'sprout'
    | 'axolotl'
    | 'robot'
    | 'pudding'
    | 'fish'
    | 'mushroom'
    | 'puff'
    | 'drop'
    | 'alien'
    | 'toast'
    | 'koala'
    | 'tiger'
    | 'planet'
    | 'penguin'
    | 'strawberry'
    | 'flame'
    | 'crab'
    | 'sheep'
    | 'bat'
    | 'cactus'
    | 'onigiri'
    | 'octopus'
    | 'cassette'
    | 'fox'
    | 'bee'
    | 'dinosaur'
    | 'jellyfish'
    | 'croissant'
    | 'lion'
    | 'lightning'
    | 'panda'
    | 'whale'
    | 'ice-cream'
    | 'tv'
    | 'butterfly';
  palette?: number;
};
export type ProfileIcon = 'claude' | 'codex' | 'gemini' | 'grok-bot' | 'duet' | 'dots' | 'muse' | 'pickle';
export type WebhookEvents = Array<
  | 'card.created'
  | 'card.updated'
  | 'card.moved'
  | 'card.deleted'
  | 'comment.created'
  | 'comment.deleted'
  | 'comment.mentioned'
  | 'profile.mentioned'
  | 'card.mentioned'
  | 'human_check.completed'
  | 'notification.created'
>;
export type CompletionContent = {
  summary: string;
  artifacts: Array<{
    label: string;
    url: string | null;
    availability: 'available' | 'unavailable';
    note?: string;
  }>;
  verifications: Array<{
    label: string;
    acIds?: Array<string>;
    result: 'passed' | 'failed' | 'not_run';
    evidenceUrl: string | null;
    checkedAt: number | null;
    note?: string;
  }>;
  unverified: Array<string>;
  decisions: Array<string>;
};
export type SplitCards = Array<{
  ref: string;
  title: string;
  description?: string;
  propertyValues?: Record<string, PropertyValue>;
}>;
export type ParticipantSettings = {
  selection: 'single' | 'multi';
  allowed: 'user' | 'profile' | 'both';
  displayMode?: 'avatar_only' | 'avatar_name';
};
export type NumberFormat = {
  display?: 'number' | 'bar' | 'ring';
  format?: 'plain' | 'comma' | 'percent' | 'krw' | 'usd';
  decimals?: 'auto' | number;
  max?: number;
} | null;
export type PropertyType =
  | 'text'
  | 'number'
  | 'select'
  | 'multi_select'
  | 'status'
  | 'date'
  | 'checkbox'
  | 'url'
  | 'participant'
  | 'priority';
type Read = { agentProfileId?: string };
type Write = Read & { actorName?: string };
type CardSelector = { cardId: number; card?: never } | { card: string | number; cardId?: never };
export type CardRef = { workspaceId?: number; projectId?: number; boardId?: number } & CardSelector;
type Task = { taskIndex: number; taskText?: never } | { taskText: string; taskIndex?: never };
type PropertyRef = { propertyId: number; property?: never } | { property: string; propertyId?: never };
export interface ToolInputs {
  // context
  get_context_document: Read & { source: ContextSource };
  list_context_history: Read & { source: ContextSource; beforeRevision?: number };
  write_handoff_note: Write & {
    workspaceId: number;
    cardId: number;
    profileId: string;
    expectedRevision: number;
    requestId: string;
    content: {
      completed: Array<string>;
      remaining: Array<string>;
      decisions: Array<string>;
      verification: Array<string>;
      nextActions: Array<string>;
    };
    basis: { cardBodyRevision: number; instructions: Array<{ documentId: string; revision: number }> };
  };
  restore_handoff_note: Write & {
    workspaceId: number;
    cardId: number;
    profileId: string;
    expectedRevision: number;
    requestId: string;
    restoredFromRevision: number;
  };
  // usage
  get_card_budget: Read & CardRef;
  set_card_budget: Write &
    CardRef & { limitTokens: number | string | null; expectedRevision?: number; claimFence?: ClaimFence };
  report_codex_card_usage: Write &
    CardRef & {
      threadId: string;
      turnId: string;
      title: string;
      revision: number;
      input: number | null;
      output: number | null;
      partial: boolean;
      workItems?: Array<{ name: string; input: number | null; output: number | null; partial: boolean }>;
      allocations?: Array<{
        cardId: number;
        workItems?: Array<{ name: string; input: number | null; output: number | null; partial: boolean }>;
        input: number | null;
        output: number | null;
        partial: boolean;
      }>;
    };
  get_agent_run_usage: Read & CardRef & { runId: string };
  report_agent_run_usage: Write &
    CardRef & {
      runId: string;
      eventId: string;
      expectedRevision: number;
      mode: 'cumulative' | 'incremental';
      model?: string | null;
      source?: string | null;
      inputTokens?: number | null;
      outputTokens?: number | null;
      durationMs?: number | null;
      cost?: { kind: 'reported' | 'estimated'; amount: string; currency: string } | null;
      final?: boolean;
      correction?: boolean;
    };
  get_agent_run_usage_totals: Read & {
    workspaceId: number;
    from: number;
    to: number;
    projectId?: number;
    boardId?: number;
    cardId?: number;
    profileId?: string;
  };
  // runs
  list_agent_runs: Read & CardRef & { before?: { startedAt: number; id: string } };
  get_agent_run: Read & CardRef & { runId: string };
  list_agent_run_events: Read & CardRef & { runId: string; afterVersion?: number };
  start_agent_run: Write &
    CardRef & { claimFence?: ClaimFence; runId: string; eventId: string; retryOfRunId?: string | null };
  update_agent_run_progress: Write &
    CardRef & {
      claimFence?: ClaimFence;
      runId: string;
      eventId: string;
      expectedVersion: number;
      status: 'working' | 'waiting_for_input' | 'error';
      label?: string | null;
      question?: string;
    };
  heartbeat_agent_run: Write &
    CardRef & { claimFence?: ClaimFence; runId: string; eventId: string; expectedVersion: number };
  request_agent_run_cancel: Write &
    CardRef & { claimFence?: ClaimFence; runId: string; eventId: string; expectedVersion: number };
  acknowledge_agent_run_cancel: Write &
    CardRef & { claimFence?: ClaimFence; runId: string; eventId: string; expectedVersion: number };
  finish_agent_run: Write &
    CardRef & {
      claimFence?: ClaimFence;
      runId: string;
      eventId: string;
      expectedVersion: number;
      state: 'succeeded' | 'failed' | 'cancelled';
      summary?: string;
      artifacts?: Array<{
        label: string;
        url: string | null;
        availability: 'available' | 'unavailable';
        note?: string;
      }>;
      completionReportId?: number;
    };
  // claims
  get_card_claim: Read & CardRef;
  list_card_claim_events: Read & CardRef & { before?: { createdAt: number; requestId: string } };
  acquire_card_claim: Write & CardRef & { requestId: string; runId: string; leaseSeconds: number };
  renew_card_claim: Write & CardRef & { requestId: string; fence: ClaimFence; leaseSeconds: number };
  release_card_claim: Write & CardRef & { requestId: string; fence: ClaimFence };
  request_card_claim_handoff: Write &
    CardRef & {
      requestId: string;
      fence: ClaimFence;
      recipientProfileId: string;
      content: {
        progress: string;
        remaining: Array<string>;
        artifacts: Array<{
          label: string;
          url: string | null;
          availability: 'available' | 'unavailable';
          note?: string;
        }>;
        blockers: Array<string>;
      };
    };
  cancel_card_claim_handoff: Write & CardRef & { requestId: string; fence: ClaimFence; handoffId: string };
  accept_card_claim_handoff: Write &
    CardRef & { requestId: string; handoffId: string; runId: string; leaseSeconds: number };
  // profiles
  set_agent_profile_aveltar: Write & {
    workspaceId: number;
    profileId: string;
    aveltar: Aveltar;
    expectedRevision: number;
  };
  set_agent_profile_icon: Write & {
    workspaceId: number;
    profileId: string;
    icon: ProfileIcon;
    expectedRevision: number;
  };
  get_agent_profile_avatar: Read & { workspaceId: number; profileId: string };
  set_agent_profile_character: Write & {
    workspaceId: number;
    profileId: string;
    character: ProfileCharacter;
    expectedRevision: number;
  };
  reset_agent_profile_avatar: Write & { workspaceId: number; profileId: string; expectedRevision: number };
  create_agent_profile_avatar_upload: Write & {
    workspaceId: number;
    profileId: string;
    expectedRevision: number;
    clientRequestId: string;
    contentType: 'image/png' | 'image/jpeg' | 'image/webp';
    size: number;
    checksum: string;
  };
  complete_agent_profile_avatar_upload: Write & { workspaceId: number; profileId: string; assetId: string };
  cancel_agent_profile_avatar_upload: Write & { workspaceId: number; profileId: string; assetId: string };
  list_profile_notifications: Read & {
    workspaceId: number;
    profileId: string;
    afterId?: number;
    limit?: number;
    state?: 'pending' | 'completed' | 'all';
    unreadOnly?: boolean;
  };
  acknowledge_profile_notifications: Write & {
    workspaceId: number;
    profileId: string;
    requestId: string;
    action: 'read' | 'complete';
    notificationIds: Array<number>;
  };
  reassign_profile_notification: Write & {
    workspaceId: number;
    profileId: string;
    requestId: string;
    notificationId: number;
    targetProfileId: string;
  };
  list_profile_mentions: Read & { workspaceId: number; profileId: string; afterId?: number; limit?: number };
  mark_profile_mentions_read: Write & { workspaceId: number; profileId: string; throughId: number };
  create_temporary_agent_profile: Read & {
    workspaceId: number;
    parentProfileId?: string;
    name: string;
    handle?: string;
    bio?: string;
  };
  list_temporary_agent_profiles: Read & { workspaceId: number; parentProfileId?: string; includeInactive?: boolean };
  end_temporary_agent_profile: Read & { workspaceId: number; profileId: string };
  list_agent_profiles: Read & { workspaceId: number };
  get_agent_profile: Read & { workspaceId: number; profileId: string };
  create_agent_profile: Write & {
    workspaceId: number;
    handle: string;
    displayName: string;
    avatarUrl?: string | null;
    bio?: string;
    keyIds?: Array<string>;
    agentKeyIds?: Array<string>;
    aveltar?: Aveltar;
    icon?: ProfileIcon;
    palette?:
      | 'red'
      | 'orange'
      | 'amber'
      | 'lemon'
      | 'lime'
      | 'green'
      | 'emerald'
      | 'teal'
      | 'sky'
      | 'blue'
      | 'indigo'
      | 'purple'
      | 'magenta'
      | 'pink'
      | 'rose'
      | 'brown'
      | 'sand'
      | 'gray'
      | 'slate'
      | 'navy'
      | 'lilac'
      | 'peach'
      | 'mint'
      | 'coral';
    character?: ProfileCharacter;
  };
  update_agent_profile: Write & {
    workspaceId: number;
    profileId: string;
    keyIds?: Array<string>;
    agentKeyIds?: Array<string>;
    expectedAvatarRevision?: number;
    handle?: string;
    displayName?: string;
    avatarUrl?: string | null;
    bio?: string;
  };
  deactivate_agent_profile: Write & { workspaceId: number; profileId: string };
  activate_agent_profile: Write & { workspaceId: number; profileId: string };
  set_agent_profile_keys: Write & {
    workspaceId: number;
    profileId: string;
    keyIds?: Array<string>;
    agentKeyIds?: Array<string>;
  };
  request_profile_handoff: Write & CardRef & { requestId: string; profileId: string; reason: string };
  // artifacts
  list_artifacts: Read & { projectId: number; boardId: number; cardId: number };
  get_artifact: Read & {
    projectId: number;
    boardId: number;
    cardId: number;
    id: string;
    path: string;
    revision: number;
  };
  write_artifact: Write & {
    projectId: number;
    boardId: number;
    cardId: number;
    id?: string;
    title: string;
    expectedRevision: number | null;
    clientRequestId: string;
    files: Array<{ path: string; content: string }>;
    claimFence?: ClaimFence;
  };
  set_artifact_public: Write & {
    projectId: number;
    boardId: number;
    cardId: number;
    id: string;
    enabled: boolean;
    claimFence?: ClaimFence;
  };
  delete_artifact: Write & {
    projectId: number;
    boardId: number;
    cardId: number;
    id: string;
    expectedRevision: number;
    claimFence?: ClaimFence;
  };
  create_artifact_upload: Write & {
    projectId: number;
    boardId: number;
    cardId: number;
    id?: string;
    title: string;
    expectedRevision: number | null;
    clientRequestId: string;
    files: Array<{ path: string; contentType: string; size: number; checksumSha256: string }>;
    claimFence?: ClaimFence;
  };
  get_artifact_upload: Read & { projectId: number; boardId: number; cardId: number; uploadId: string };
  complete_artifact_upload: Write & {
    projectId: number;
    boardId: number;
    cardId: number;
    uploadId: string;
    claimFence?: ClaimFence;
  };
  cancel_artifact_upload: Write & {
    projectId: number;
    boardId: number;
    cardId: number;
    uploadId: string;
    claimFence?: ClaimFence;
  };
  get_artifact_request: Read & { projectId: number; boardId: number; cardId: number; clientRequestId: string };
  get_artifact_url: Read & { projectId: number; boardId: number; cardId: number; id: string };
  // images
  create_image_upload: Write & {
    workspaceId: number;
    fileName: string;
    contentType: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';
    size: number;
    checksumSha256: string;
    clientRequestId: string;
  };
  get_image_upload: Read & { workspaceId: number; uploadId: string };
  complete_image_upload: Write & { workspaceId: number; uploadId: string };
  cancel_image_upload: Write & { workspaceId: number; uploadId: string };
  get_image: Read & { workspaceId: number; imageId: string };
  // workspaces
  list_workspaces: Read;
  create_workspace: Write & { name: string };
  get_workspace: Read & { workspaceId: number };
  rename_workspace: Write & { workspaceId: number; name: string };
  delete_workspace: Write & { workspaceId: number; claimFence?: ClaimFence; confirmName: string };
  get_workspace_plan: Read & { workspaceId: number };
  // cards
  search_cards: Read & {
    workspaceId: number;
    boardId?: number;
    query?: string;
    limit?: number;
    status?: number | string | Array<number | string>;
    approved?: boolean;
    archived?: boolean;
  };
  explore_cards: Read & {
    workspaceId: number;
    command: string;
    cursor?: string;
    maxChars?: number;
    boardId?: number;
    status?: number | string | Array<number | string>;
    archived?: 'active' | 'archived' | 'all';
    includeRelations?: boolean;
  };
  create_cards: Write & {
    projectId?: number;
    boardId: number;
    parentCard: string | number;
    clientRequestId: string;
    expectedParentContentRevision?: number;
    claimFence?: ClaimFence;
    cards: SplitCards;
    relations?: Array<{ from: string; to: string; type: 'blocks' | 'relates' }>;
    proceedUnapproved?: boolean;
  };
  archive_cards: Write & {
    projectId?: number;
    boardId: number;
    workspaceId?: number;
    cards: Array<CardSelector & { claimFence?: ClaimFence }>;
  };
  list_archived_cards: Read & {
    projectId?: number;
    boardId: number;
    q?: string;
    filters?: Array<{ propertyId: number; optionId: number | string }>;
    from?: number;
    to?: number;
    cursor?: string;
    limit?: number;
  };
  get_card_context: Read &
    CardRef & {
      profileId?: string;
      budgetTokens?: number;
      include?: Array<'body' | 'relations' | 'pullRequests' | 'humanChecks' | 'reports' | 'comments'>;
    };
  list_card_versions: Read & CardRef & { before?: number };
  get_card_version: Read & CardRef & { versionId: number };
  restore_card_version: Write &
    CardRef & { versionId: number; expectedContentRevision: number; claimFence?: ClaimFence };
  get_card: Read & CardRef;
  get_card_by_number: Read & { key: string; workspaceId?: number };
  set_card_task: Write &
    CardRef &
    Task & { checked: boolean; expectedContentRevision?: number; claimFence?: ClaimFence; brief?: boolean };
  my_next_card: Read & {
    workspaceId: number;
    assignee: string;
    projectId?: number;
    boardId?: number;
    excludeBlocked?: boolean;
  };
  start_card: Write & CardRef & { brief?: boolean; claimFence?: ClaimFence; proceedUnapproved?: boolean };
  submit_card: Write &
    CardRef & { brief?: boolean; claimFence?: ClaimFence; proceedUnapproved?: boolean; prUrl: string };
  propose_split: Write & {
    card: string | number;
    workspaceId?: number;
    assignee: string;
    reason: string;
    cards: Array<{
      ref: string;
      title: string;
      description: string;
      propertyValues?: Record<string, PropertyValue>;
    }>;
    relations?: Array<{ from: string; to: string; type: 'blocks' | 'relates' }>;
    clientRequestId: string;
    expectedParentContentRevision?: number;
    environment?: 'prod' | 'local';
    claimFence?: ClaimFence;
  };
  create_card: Write & {
    claimFence?: ClaimFence;
    projectId?: number;
    boardId: number;
    title: string;
    description?: string;
    propertyValues?: Record<string, PropertyValue>;
    expectedGroupingPropertyId?: number | null;
    parentCard?: string | number;
    clientRequestId?: string;
    proceedUnapproved?: boolean;
    template?: 'spec';
    body?: never;
  };
  update_card: Write &
    CardRef &
    ({ title: string } | { description: string }) & {
      claimFence?: ClaimFence;
      title?: string;
      description?: string;
      brief?: boolean;
      body?: never;
    };
  move_card: Write &
    CardRef & {
      claimFence?: ClaimFence;
      propertyId: number | null;
      fromOptionId: number | string | null;
      toOptionId: number | string | null;
      beforeCardId: number | null;
      proceedUnapproved?: boolean;
      brief?: boolean;
    };
  delete_card: Write & CardRef & { claimFence?: ClaimFence };
  archive_card: Write & CardRef & { claimFence?: ClaimFence };
  restore_card: Write & CardRef & { claimFence?: ClaimFence };
  // projects
  list_projects: Read & { workspaceId: number };
  create_project: Write & {
    name: string;
    workspaceId: number;
    identifier?: string;
    templateId?: 'project_dev' | 'agent_workflow' | 'personal_todo' | 'content_calendar' | 'blank';
  };
  rename_project: Write & { projectId: number; name?: string; identifier?: string };
  check_project_identifier: Read & { workspaceId: number; identifier: string; projectId?: number };
  delete_project: Write & { projectId: number; claimFence?: ClaimFence };
  // boards
  list_boards: Read & { projectId: number };
  create_board: Write & {
    projectId: number;
    name: string;
    templateId?: 'project_dev' | 'agent_workflow' | 'personal_todo' | 'content_calendar' | 'blank';
  };
  rename_board: Write & { projectId: number; boardId: number; name: string };
  delete_board: Write & { projectId: number; boardId: number; claimFence?: ClaimFence };
  get_board: Read & { projectId?: number; boardId: number };
  set_board_github_auto_move: Write & {
    projectId?: number;
    boardId: number;
    enabled: boolean;
    inProgressOptionId: number | null;
    inReviewOptionId: number | null;
  };
  set_board_grouping: Write & {
    claimFence?: ClaimFence;
    projectId?: number;
    boardId: number;
    propertyId: number;
    expectedGroupingPropertyId: number | null;
  };
  // participants
  list_participant_candidates: Read & { projectId: number; boardId: number };
  preview_participant_mapping: Read & {
    projectId: number;
    boardId: number;
    propertyId: number;
    sourcePropertyId: number;
    mapping: Array<{ optionId: number; target: { kind: 'user' | 'profile'; id: string } }>;
  };
  copy_participant_mapping: Write & {
    projectId: number;
    boardId: number;
    propertyId: number;
    sourcePropertyId: number;
    mapping: Array<{ optionId: number; target: { kind: 'user' | 'profile'; id: string } }>;
    fingerprint: string;
    claimFence?: ClaimFence;
  };
  list_participant_cards: Read & {
    projectId: number;
    boardId: number;
    propertyId: number;
    target: { kind: 'user' | 'profile'; id: string } | null;
  };
  // completionReports
  list_completion_reports: Read & CardRef & { before?: number };
  submit_completion_report: Write &
    CardRef & {
      claimFence?: ClaimFence;
      clientRequestId: string;
      previousReportId: number | null;
      content: CompletionContent;
    };
  // webhooks
  list_webhooks: Read & { workspaceId: number };
  create_webhook: Write & {
    workspaceId: number;
    url: string;
    events: WebhookEvents;
    boardId?: number | null;
    excludeAgentKeyId?: string | null;
  };
  update_webhook: Write & {
    workspaceId: number;
    webhookId: number;
    url?: string;
    events?: WebhookEvents;
    boardId?: number | null;
    excludeAgentKeyId?: string | null;
    active?: boolean;
  };
  delete_webhook: Write & { workspaceId: number; webhookId: number };
  list_webhook_deliveries: Read & { workspaceId: number; webhookId: number; cursor?: string; limit?: number };
  resend_webhook_delivery: Write & { workspaceId: number; webhookId: number; deliveryId: string };
  // comments
  list_comments: Read &
    (
      | CardRef
      | ({ workspaceId: number; projectId?: number; boardId?: number } & (
          { authorName: string } | { mentionName: string }
        ))
    ) & { authorName?: string; mentionName?: string; since?: number; before?: number };
  add_comment: Write & CardRef & { brief?: boolean; body: string };
  delete_comment: Write & CardRef & { commentId: number };
  // activity
  list_activity: Read & CardRef;
  list_card_feed: Read &
    CardRef & {
      tab?: 'all' | 'comments' | 'mine' | 'history';
      agentOnly?: boolean;
      limit?: number;
      before?: string;
      after?: string;
      pageCursor?: string;
      refreshKeys?: Array<string>;
    };
  list_workspace_activity: Read & {
    workspaceId: number;
    kind?:
      | 'comment'
      | 'status'
      | 'create'
      | 'assignee'
      | 'update'
      | 'archive'
      | 'approve'
      | 'human_check'
      | 'github';
    boardId?: number;
    actor?: 'user' | 'agent' | 'github';
    cursor?: string;
    limit?: number;
  };
  // relations
  list_relations: Read & CardRef;
  link_cards: Write &
    CardRef & {
      claimFence?: ClaimFence;
      targetClaimFence?: ClaimFence;
      targetCard: string | number;
      type: 'parent' | 'blocks' | 'relates' | 'duplicates';
    };
  unlink_cards: Write & CardRef & { relationId: number };
  // specs
  get_spec: Read & CardRef;
  lint_card: Read & CardRef;
  list_specs: Read & {
    workspaceId: number;
    projectId?: number;
    boardId?: number;
    status?: string;
    limit?: number;
  };
  export_spec_markdown: Read & CardRef & { includeComments?: boolean };
  update_spec_section: Write &
    CardRef & {
      claimFence?: ClaimFence;
      heading: string;
      content: string;
      expectedUpdatedAt?: number;
      createIfMissing?: boolean;
    };
  // agentStatus
  set_agent_status: Write &
    CardRef & {
      claimFence?: ClaimFence;
      status: 'working' | 'waiting_for_input' | 'error';
      label?: string;
      question?: string;
    };
  clear_agent_status: Write & CardRef & { claimFence?: ClaimFence };
  // humanChecks
  request_human_check: Write &
    CardRef & {
      environment: 'prod' | 'local';
      assignee: string;
      kind?: 'verification' | 'question';
      steps?: Array<{ action: string; expected: string }>;
      resultOptions?: Array<{
        id: string;
        label: string;
        description?: string;
        verdict: 'pass' | 'fail' | 'inconclusive';
      }>;
      question?: {
        prompt: string;
        description?: string;
        selection: 'single' | 'multi';
        options: Array<{ id: string; label: string; description?: string }>;
        recommendedOptionId?: string;
        memoRequired?: boolean;
      };
      followUps?: {
        onPassed?: { action: 'keep' } | { action: 'move'; propertyId: number; optionId: number };
        onFailed?: { action: 'keep' } | { action: 'move'; propertyId: number; optionId: number };
        onAnswered?: { action: 'keep' } | { action: 'move'; propertyId: number; optionId: number };
        options?: Record<string, { action: 'keep' } | { action: 'move'; propertyId: number; optionId: number }>;
      };
      onPassStatus?: number;
      onFailStatus?: number;
    };
  list_human_checks: Read & {
    workspaceId: number;
    status?: 'pending' | 'passed' | 'failed' | 'answered' | 'cancelled';
    card?: string | number;
    processed?: boolean;
    cursor?: string;
  };
  get_human_check: Read & { checkId: number };
  cancel_human_check: Write & { checkId: number };
  // mentions
  list_my_mentions: Read & { workspaceId: number; includeResolved?: boolean };
  list_mentions: Read & { workspaceId: number; name: string; since?: number; unreadOnly?: boolean };
  mark_mentions_read: Write & { workspaceId: number; name: string };
  // reservations
  reserve_resource: Write &
    CardRef & {
      resource: string;
      claimFence?: ClaimFence;
      exclusive?: boolean;
      floor?: number;
      expiresAt?: number | null;
    };
  release_resource: Write & CardRef & { resource: string; claimFence?: ClaimFence };
  list_reservations: Read & { workspaceId: number; card?: string | number };
  // properties
  create_property: Write & {
    claimFence?: ClaimFence;
    projectId?: number;
    boardId: number;
    name: string;
    type: PropertyType;
    showOnCard: boolean;
    showNameOnCard?: boolean;
    participantSettings?: ParticipantSettings;
    numberFormat?: NumberFormat;
    options?: Array<{
      name: string;
      color: 'gray' | 'red' | 'orange' | 'yellow' | 'green' | 'blue' | 'purple' | 'pink';
      section?: 'todo' | 'in_progress' | 'complete';
    }>;
  };
  update_property: Write & {
    claimFence?: ClaimFence;
    projectId?: number;
    boardId: number;
    propertyId: number;
    name?: string;
    type?: PropertyType;
    priorityMapping?: Record<string, 'urgent' | 'high' | 'medium' | 'low'>;
    showOnCard?: boolean;
    showNameOnCard?: boolean;
    participantSettings?: ParticipantSettings;
    numberFormat?: NumberFormat;
    workflow?: { transitions?: Record<string, Array<number>>; approvalRequired?: Array<number> } | null;
    clearOptions?: true;
    groupingReplacement?: { expectedPropertyId: number; propertyId: number | null };
  };
  delete_property: Write & {
    claimFence?: ClaimFence;
    projectId?: number;
    boardId: number;
    propertyId: number;
    groupingReplacement?: { expectedPropertyId: number; propertyId: number | null };
  };
  move_property: Write & {
    claimFence?: ClaimFence;
    projectId?: number;
    boardId: number;
    propertyId: number;
    beforePropertyId: number | null;
  };
  create_property_option: Write & {
    claimFence?: ClaimFence;
    projectId?: number;
    boardId: number;
    propertyId: number;
    name: string;
    color: 'gray' | 'red' | 'orange' | 'yellow' | 'green' | 'blue' | 'purple' | 'pink';
    section?: 'todo' | 'in_progress' | 'complete';
  };
  update_property_option: Write & {
    claimFence?: ClaimFence;
    projectId?: number;
    boardId: number;
    propertyId: number;
    optionId: number;
    name?: string;
    color?: 'gray' | 'red' | 'orange' | 'yellow' | 'green' | 'blue' | 'purple' | 'pink';
    section?: 'todo' | 'in_progress' | 'complete';
  };
  delete_property_option: Write & {
    claimFence?: ClaimFence;
    projectId?: number;
    boardId: number;
    propertyId: number;
    optionId: number;
    targetOptionId?: number | null;
  };
  move_property_option: Write & {
    claimFence?: ClaimFence;
    projectId?: number;
    boardId: number;
    propertyId: number;
    optionId: number;
    beforeOptionId: number | null;
    section?: 'todo' | 'in_progress' | 'complete';
  };
  set_default_property_option: Write & {
    claimFence?: ClaimFence;
    projectId?: number;
    boardId: number;
    propertyId: number;
    optionId: number;
  };
  set_card_property_value: Write &
    CardRef &
    PropertyRef & {
      claimFence?: ClaimFence;
      value: PropertyValue;
      proceedUnapproved?: boolean;
      brief?: boolean;
    };
}
export type ToolName = keyof ToolInputs;
