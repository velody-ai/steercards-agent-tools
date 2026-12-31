import type { ClaimFence, PropertyType, PropertyValue, ToolName } from './inputs.js';

// MCP declares data as an open object. Only fields supplied by the corresponding handlers are narrowed.
export type ToolData = Record<string, unknown>;
export type Workspace = ToolData & { id: number; name: string; slug: string };
export type Project = ToolData & { id: number; workspaceId: number; name: string; identifier: string };
export type BoardSummary = ToolData & { id: number; name: string };
export type BoardOrder = {
  groupingPropertyId: number | null;
  groups: { propertyId: number | null; optionId: string | number | null; cardIds: number[] }[];
};
export type Board = ToolData &
  BoardOrder & {
    projectId: number;
    boardId: number;
    properties: (ToolData & {
      id: number;
      name: string;
      type: PropertyType;
      options: (ToolData & { id: number; name: string; section?: string | null })[];
    })[];
    cards: (CardSummary & { preview: string })[];
  };
type CardIdentity = { id: number; number: number; title: string; projectId: number; boardId: number };
export type ChecklistProgress = { completed: number; total: number };
export type CardSummary = ToolData &
  CardIdentity & {
    propertyValues: Record<string, PropertyValue>;
    checklistProgress: ChecklistProgress;
    createdAt: number;
    updatedAt: number;
  };
export type Card = CardSummary & { description: string; contentRevision: number; archivedAt?: number };
export type CardDetail = Card & { key: string; url: string; canonical: boolean; bodyRevision: number };
export type Comment = ToolData & { id: number; body: string; createdAt: number };
export type AgentProfile = ToolData & { id: string; workspaceId: number; handle: string; displayName: string };
export type TemporaryAgentProfile = AgentProfile & {
  isTemporary: true;
  parentProfileId: string;
  parentHandle: string;
  parentDisplayName: string;
  lastActiveAt: number;
  expiresAt: number;
  deactivatedAt: number | null;
  bio?: string | null;
};
export type AgentRun = ToolData & { id: string; cardId: number; state: string; version: number };
export type CardClaim = ToolData &
  ClaimFence & { cardId: number; leaseExpiresAt: number; state: 'active' | 'expired' | 'released' };
export type Artifact = ToolData & {
  id: string;
  title: string;
  revision: number;
  url: string;
  publicUrl: string | null;
  paths: string[];
};
type ProfileAvatar = { avatar: ToolData; avatarRevision: number; imageUrl: string | null };
type Upload = { uploadId: string; status: string; expiresAt: number };
type ImageAsset = { imageId: string; url: string; markdown: string };
type Budget = { limitTokens: string | null; usedTokens: string; state: 'ok' | 'exceeded'; revision: number };
type RunResult = { run: AgentRun; applied: boolean };
type ClaimResult = {
  claim: CardClaim;
  currentClaim: CardClaim | null;
  handoff: ToolData | null;
  applied: boolean;
};
type AgentCard = ToolData &
  CardIdentity & {
    key: string;
    url: string | null;
    status: string | null;
    description: string;
    descriptionTruncated: boolean;
  };
type Relations = { relations: ToolData[]; blocked: boolean; childProgress: { done: number; total: number } };
type CardChange = BoardOrder & { card: Card };
type Creation = { created: boolean; replayed: boolean };
type BriefContent = { key: string; contentRevision: number; checklistProgress: ChecklistProgress };
type BriefMove = { key: string; status: string | null; statusChanged: boolean };

export interface BriefResults {
  update_card: BriefContent;
  set_card_task: BriefContent;
  move_card: BriefMove;
  set_card_property_value: BriefMove;
  add_comment: { key: string; commentId: number; opsPass?: unknown };
  start_card: { key: string; status: string; statusChanged: boolean };
  submit_card: { key: string; status: string; prUrl: string };
}
export interface FullResults {
  update_card: CardChange;
  set_card_task: CardChange;
  move_card: CardChange & { statusChanged?: boolean };
  set_card_property_value: CardChange & { statusChanged?: boolean };
  add_comment: { comment: Comment; opsPass?: unknown };
  start_card: { card: AgentCard };
  submit_card: { card: AgentCard };
}

interface Results {
  list_workspaces: { workspaces: Workspace[] };
  get_workspace: {
    workspace: Workspace;
    summary: { projectCount: number; boardCount: number; cardCount: number };
  };
  create_workspace: { workspace: Workspace };
  rename_workspace: { workspace: Workspace };
  delete_workspace: { deleted: true; workspaceId: number };
  get_workspace_plan: { workspaceId: number; plan: string; used: { boards: number; activeWebhooks: number } };
  list_projects: { projects: Project[] };
  create_project: { project: Project; defaultBoardId: number | null };
  rename_project: { project: Project };
  check_project_identifier: { identifier: string; available: boolean; suggestion?: string };
  delete_project: { deleted: true; projectId: number };
  list_boards: { boards: BoardSummary[] };
  create_board: { board: BoardSummary };
  rename_board: { board: BoardSummary };
  get_board: { board: Board };
  delete_board: { deleted: true; projectId: number; boardId: number };
  set_board_github_auto_move: { githubAutoMove: ToolData };
  create_card: CardChange & Creation;
  create_cards: Creation & {
    parentCardId: number;
    cards: { ref: string; cardId: number; key: string }[];
    relations: ToolData[];
  };
  get_card: Relations & { card: CardDetail };
  get_card_by_number: Relations & { card: CardDetail };
  search_cards: {
    cards: (CardIdentity &
      ToolData & { key: string; url: string; statuses: ToolData[]; archivedAt?: number })[];
  };
  explore_cards: {
    workspaceId: number;
    output: string;
    complete: boolean;
    nextCursor: string | null;
    sources: ToolData[];
    matches: ToolData[];
  };
  archive_card: CardChange;
  restore_card: CardChange;
  delete_card: BoardOrder & { deletedCardId: number };
  archive_cards: {
    results: Array<
      (
        | { cardId: number; status: 'archived' | 'unchanged'; archivedAt: number }
        | {
            cardId?: number;
            status: 'failed';
            error: { code: string; message: string; status: number; details?: ToolData };
          }
      ) & { card?: string | number }
    >;
    summary: { requested: number; archived: number; unchanged: number; failed: number };
  };
  list_archived_cards: {
    cards: (CardSummary & { archivedAt: number })[];
    total: number;
    nextCursor: string | null;
  };
  list_card_versions: {
    versions: (ToolData & { id: number })[];
    contentRevision: number;
    nextCursor: number | null;
  };
  get_card_version: { version: ToolData & { id: number; title: string; description: string } };
  restore_card_version: CardChange & { contentRestore: { changed: boolean } };
  get_card_context: {
    markdown: string;
    card: ToolData & { id: number; key: string; title: string };
    sections: Record<string, string>;
    truncated: string[];
  };
  my_next_card: { card: AgentCard | null; hiddenBlocked?: number };
  propose_split: { proposalId: number; humanCheckId: number; status: string; childCount: number };
  list_comments: { comments: Comment[]; nextBefore?: number | null };
  delete_comment: { deleted: true; commentId: number };
  list_activity: { activity: ToolData[] };
  list_card_feed: { items: ToolData[] };
  list_workspace_activity: { entries: ToolData[]; nextCursor: string | null };
  list_mentions: { mentions: ToolData[] };
  list_my_mentions: { mentions: ToolData[] };
  mark_mentions_read: { name: string; readAt: number };
  list_relations: Relations;
  link_cards: { relation: ToolData };
  unlink_cards: { deleted: true; id: number };
  list_participant_candidates: { participants: unknown };
  list_participant_cards: { cards: CardSummary[] };
  preview_participant_mapping: { preview: ToolData };
  list_completion_reports: { reports: ToolData[]; nextCursor: number | null };
  submit_completion_report: { report: ToolData; created: boolean };
  list_human_checks: { humanChecks: ToolData[]; nextCursor?: string | null };
  request_human_check: { humanCheck: ToolData };
  get_human_check: { humanCheck: ToolData };
  cancel_human_check: { humanCheck: ToolData };
  list_reservations: { reservations: ToolData[] };
  reserve_resource: { ok: true; resource: string } | { ok: false; conflict: ToolData };
  release_resource: { ok: true; released: true };
  get_spec: { spec: ToolData };
  list_specs: { specs: ToolData[]; truncated: boolean };
  lint_card: { cardId: number };
  export_spec_markdown: { key: string; cardId: number; markdown: string };
  update_spec_section: { spec: ToolData; changed: boolean };
  list_webhooks: { webhooks: ToolData[] };
  create_webhook: { webhook: ToolData; secret: string };
  delete_webhook: { deleted: true; webhookId: number };
  update_webhook: { webhook: ToolData };
  list_webhook_deliveries: { deliveries: ToolData[]; nextCursor: string | null };
  resend_webhook_delivery: { resent: true; deliveryId: string };
  set_agent_status: {
    agentStatus: ToolData & {
      cardId: number;
      status: 'working' | 'waiting_for_input' | 'error';
      label: string | null;
    };
  };
  clear_agent_status: { cleared: true; cardId: number };
  create_temporary_agent_profile: { profile: TemporaryAgentProfile };
  list_temporary_agent_profiles: { profiles: TemporaryAgentProfile[] };
  end_temporary_agent_profile: { profile: TemporaryAgentProfile };
  list_agent_profiles: { profiles: AgentProfile[] };
  get_agent_profile: { profile: AgentProfile };
  create_agent_profile: { profile: AgentProfile };
  update_agent_profile: { profile: AgentProfile };
  activate_agent_profile: { profile: AgentProfile };
  deactivate_agent_profile: { profile: AgentProfile };
  set_agent_profile_keys: { profile: AgentProfile };
  set_agent_profile_aveltar: ProfileAvatar;
  set_agent_profile_icon: ProfileAvatar;
  set_agent_profile_character: ProfileAvatar;
  reset_agent_profile_avatar: ProfileAvatar;
  get_agent_profile_avatar: ProfileAvatar;
  complete_agent_profile_avatar_upload: ProfileAvatar;
  cancel_agent_profile_avatar_upload: { cancelled: true };
  create_agent_profile_avatar_upload: {
    assetId: string;
    ready: boolean;
    expiresAt: number;
    uploadUrl?: string;
  };
  list_profile_mentions: { events: ToolData[]; nextAfterId: number };
  mark_profile_mentions_read: { profileId: string; throughId: number };
  list_profile_notifications: { notifications: ToolData[]; nextAfterId: number; hasMore: boolean };
  acknowledge_profile_notifications: { notificationIds: number[]; changedIds: number[]; replayed: boolean };
  reassign_profile_notification: { notificationId: number; previousNotificationId: number; replayed: boolean };
  request_profile_handoff: { notification: ToolData & { notificationId: number; created: boolean } };
  get_context_document: { document: ToolData | null; canManage: boolean };
  list_context_history: { revisions: ToolData[]; nextCursor: number | null };
  write_handoff_note: { document: ToolData; resultRevision: number; applied: boolean };
  restore_handoff_note: { document: ToolData; resultRevision: number; applied: boolean };
  list_agent_runs: { runs: AgentRun[]; nextCursor: { startedAt: number; id: string } | null };
  get_agent_run: { run: AgentRun };
  list_agent_run_events: { events: ToolData[]; nextCursor: number | null };
  start_agent_run: { run: AgentRun; created: boolean };
  update_agent_run_progress: RunResult;
  heartbeat_agent_run: RunResult;
  request_agent_run_cancel: RunResult;
  acknowledge_agent_run_cancel: RunResult;
  finish_agent_run: RunResult;
  get_card_claim: { claim: CardClaim | null; handoffs: ToolData[] };
  list_card_claim_events: { events: ToolData[]; nextCursor: { createdAt: number; requestId: string } | null };
  acquire_card_claim: ClaimResult;
  renew_card_claim: ClaimResult;
  release_card_claim: ClaimResult;
  request_card_claim_handoff: ClaimResult;
  cancel_card_claim_handoff: ClaimResult;
  accept_card_claim_handoff: ClaimResult;
  get_card_budget: Budget;
  set_card_budget: Budget;
  report_codex_card_usage: { applied: boolean };
  get_agent_run_usage: { usage: ToolData | null };
  report_agent_run_usage: { usage: ToolData; applied: boolean };
  get_agent_run_usage_totals: { period: { from: number; to: number }; currencies: ToolData[] };
  list_artifacts: { entries: Artifact[] };
  get_artifact: { path: string; contentType: string; content: string; encoding: 'utf8' | 'base64' };
  get_artifact_request: { clientRequestId: string; status: string; result?: ToolData };
  get_artifact_url: Artifact;
  write_artifact: Artifact;
  set_artifact_public: Artifact;
  delete_artifact: { deleted: true };
  create_artifact_upload: Upload;
  get_artifact_upload: Upload;
  complete_artifact_upload: Upload;
  cancel_artifact_upload: Upload;
  cancel_image_upload: { cancelled: true };
  create_image_upload: {
    uploadId: string;
    expiresAt: number;
    uploadUrl: string;
    method: 'PUT';
    headers: Record<string, string>;
  };
  get_image_upload: Upload & { image?: ImageAsset };
  complete_image_upload: ImageAsset;
  get_image: ImageAsset & { downloadUrl: string };
}

type BoardChange =
  | 'copy_participant_mapping'
  | 'set_board_grouping'
  | 'set_default_property_option'
  | `${'create' | 'update' | 'move' | 'delete'}_property${'' | '_option'}`;

type Data = Results &
  Record<BoardChange, { board: Board }> & { [N in keyof BriefResults]: BriefResults[N] | FullResults[N] };

export type ToolResults = {
  [N in ToolName]: ToolData & Data[N];
};
