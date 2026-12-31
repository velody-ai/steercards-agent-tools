import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import { ConfigError, loadConfig } from '../config.js';
import { Runtime } from '../runtime.js';
import { SteercardsError, unwrap } from './error.js';
import type { ToolInputs, ToolName } from './inputs.js';
import type { ToolResults, BriefResults, FullResults } from './results.js';

export { SteercardsError };
export type * from './inputs.js';
export type * from './results.js';

export type SteercardsRuntime = Pick<Runtime, 'callTool' | 'listTools' | 'describeTool' | 'close'>;

export interface SteercardsClientOptions {
  url?: string;
  apiKey?: string;
  agentProfileId?: string;
  actorName?: string;
  cwd?: string;
  envFile?: string;
  /** Bypass file loading. The client owns the supplied runtime until close(). */
  runtime?: SteercardsRuntime;
}

type Method<N extends ToolName> = N extends keyof BriefResults
  ? {
      (args: ToolInputs[N] & { brief: true }): Promise<BriefResults[N]>;
      (args: ToolInputs[N] & { brief: false }): Promise<FullResults[N]>;
      (
        args: ToolInputs[N] & { brief?: undefined },
      ): Promise<N extends 'set_card_task' ? BriefResults[N] : FullResults[N]>;
      (args: ToolInputs[N]): Promise<ToolResults[N]>;
    }
  : (
      ...args: {} extends ToolInputs[N] ? [input?: ToolInputs[N]] : [input: ToolInputs[N]]
    ) => Promise<ToolResults[N]>;

type Resource<T extends Record<string, ToolName>> = { readonly [K in keyof T]: Method<T[K]> };

export class SteercardsClient {
  readonly #options: SteercardsClientOptions;
  #pending?: Promise<SteercardsRuntime>;
  #closing?: Promise<void>;
  #profile?: string;
  #key?: string;
  /** Raw MCP access without argument defaults or response decoding. */
  readonly raw: SteercardsRuntime;

  constructor(options: SteercardsClientOptions = {}) {
    this.#options = { ...options };
    this.#profile = options.agentProfileId ?? process.env.STEERCARDS_AGENT_PROFILE_ID;
    this.#key = options.apiKey ?? process.env.STEERCARDS_AGENT_KEY;
    this.raw = options.runtime ?? {
      callTool: async (name, args) => (await this.runtime()).callTool(name, args),
      listTools: async (options) => (await this.runtime()).listTools(options),
      describeTool: async (name) => (await this.runtime()).describeTool(name),
      close: () => this.close(),
    };
  }

  private async initialize() {
    const { cwd, envFile, url, apiKey, agentProfileId } = this.#options;
    const config = await loadConfig({
      cwd,
      envFile,
      url,
      env: {
        ...process.env,
        STEERCARDS_AGENT_KEY: apiKey ?? process.env.STEERCARDS_AGENT_KEY,
        STEERCARDS_AGENT_PROFILE_ID: agentProfileId ?? process.env.STEERCARDS_AGENT_PROFILE_ID,
      },
    });
    this.#key = config.agentKey;
    this.#profile = config.agentProfileId;
    return new Runtime(config);
  }

  private async runtime(): Promise<SteercardsRuntime> {
    if (this.#closing) throw new Error('Steercards client is closed.');
    return this.#options.runtime ?? (this.#pending ??= this.initialize());
  }

  private async request<T>(name: string, run: (runtime: SteercardsRuntime) => Promise<T>): Promise<T> {
    if (this.#closing) throw new SteercardsError('CLIENT_CLOSED', 'Steercards client is closed.', name);
    try {
      return await run(await this.runtime());
    } catch (error) {
      if (error instanceof ConfigError) throw new SteercardsError('CONFIG_ERROR', error.message, name);
      // Runtime sanitizes HTTP diagnostics. Injected transports can throw arbitrary secrets.
      const message =
        !this.#options.runtime && error instanceof Error ? error.message : 'Steercards request failed.';
      throw new SteercardsError('TRANSPORT_ERROR', message, name);
    }
  }

  listTools(options?: { refresh?: boolean }): Promise<Tool[]> {
    return this.request('tools/list', (runtime) => runtime.listTools(options));
  }

  describeTool(name: string): Promise<Tool> {
    return this.request(name, (runtime) => runtime.describeTool(name));
  }

  async callTool(name: string, args: Record<string, unknown> = {}): Promise<unknown> {
    const result = await this.request(name, async (runtime) => {
      const input = { ...args };
      const defaults = { agentProfileId: this.#profile, actorName: this.#options.actorName };
      if (defaults.agentProfileId || defaults.actorName) {
        const { properties } = (await runtime.describeTool(name)).inputSchema;
        for (const [key, value] of Object.entries(defaults)) {
          if (value !== undefined && input[key] === undefined && properties && Object.hasOwn(properties, key)) {
            input[key] = value;
          }
        }
      }
      return runtime.callTool(name, input);
    });
    return unwrap(name, result, this.#key);
  }

  close(): Promise<void> {
    return (this.#closing ??= this.shutdown());
  }

  private async shutdown() {
    const runtime = this.#options.runtime ?? (await this.#pending?.catch(() => undefined));
    try {
      await runtime?.close();
    } catch {
      throw new SteercardsError('TRANSPORT_ERROR', 'Could not close the Steercards runtime.', 'close');
    }
  }

  [Symbol.asyncDispose]() {
    return this.close();
  }

  private resource<const T extends Record<string, ToolName>>(tools: T): Resource<T> {
    return Object.fromEntries(
      Object.entries(tools).map(([method, name]) => [
        method,
        (args?: Record<string, unknown>) => this.callTool(name, args),
      ]),
    ) as Resource<T>;
  }

  readonly context = this.resource({
    getDocument: 'get_context_document',
    listHistory: 'list_context_history',
    writeHandoffNote: 'write_handoff_note',
    restoreHandoffNote: 'restore_handoff_note',
  });
  readonly usage = this.resource({
    getBudget: 'get_card_budget',
    setBudget: 'set_card_budget',
    reportCodex: 'report_codex_card_usage',
    getRun: 'get_agent_run_usage',
    reportRun: 'report_agent_run_usage',
    getRunTotals: 'get_agent_run_usage_totals',
  });
  readonly runs = this.resource({
    list: 'list_agent_runs',
    get: 'get_agent_run',
    listEvents: 'list_agent_run_events',
    start: 'start_agent_run',
    updateProgress: 'update_agent_run_progress',
    heartbeat: 'heartbeat_agent_run',
    requestCancel: 'request_agent_run_cancel',
    acknowledgeCancel: 'acknowledge_agent_run_cancel',
    finish: 'finish_agent_run',
  });
  readonly claims = this.resource({
    get: 'get_card_claim',
    listEvents: 'list_card_claim_events',
    acquire: 'acquire_card_claim',
    renew: 'renew_card_claim',
    release: 'release_card_claim',
    requestHandoff: 'request_card_claim_handoff',
    cancelHandoff: 'cancel_card_claim_handoff',
    acceptHandoff: 'accept_card_claim_handoff',
  });
  readonly profiles = this.resource({
    setAveltar: 'set_agent_profile_aveltar',
    setIcon: 'set_agent_profile_icon',
    getAvatar: 'get_agent_profile_avatar',
    setCharacter: 'set_agent_profile_character',
    resetAvatar: 'reset_agent_profile_avatar',
    createAvatarUpload: 'create_agent_profile_avatar_upload',
    completeAvatarUpload: 'complete_agent_profile_avatar_upload',
    cancelAvatarUpload: 'cancel_agent_profile_avatar_upload',
    listNotifications: 'list_profile_notifications',
    acknowledgeNotifications: 'acknowledge_profile_notifications',
    reassignNotification: 'reassign_profile_notification',
    listMentions: 'list_profile_mentions',
    markMentionsRead: 'mark_profile_mentions_read',
    createTemporary: 'create_temporary_agent_profile',
    listTemporary: 'list_temporary_agent_profiles',
    endTemporary: 'end_temporary_agent_profile',
    list: 'list_agent_profiles',
    get: 'get_agent_profile',
    create: 'create_agent_profile',
    update: 'update_agent_profile',
    deactivate: 'deactivate_agent_profile',
    activate: 'activate_agent_profile',
    setKeys: 'set_agent_profile_keys',
    requestHandoff: 'request_profile_handoff',
  });
  readonly artifacts = this.resource({
    list: 'list_artifacts',
    get: 'get_artifact',
    write: 'write_artifact',
    setPublic: 'set_artifact_public',
    delete: 'delete_artifact',
    createUpload: 'create_artifact_upload',
    getUpload: 'get_artifact_upload',
    completeUpload: 'complete_artifact_upload',
    cancelUpload: 'cancel_artifact_upload',
    getRequest: 'get_artifact_request',
    getUrl: 'get_artifact_url',
  });
  readonly images = this.resource({
    createUpload: 'create_image_upload',
    getUpload: 'get_image_upload',
    completeUpload: 'complete_image_upload',
    cancelUpload: 'cancel_image_upload',
    get: 'get_image',
  });
  readonly workspaces = this.resource({
    list: 'list_workspaces',
    create: 'create_workspace',
    get: 'get_workspace',
    rename: 'rename_workspace',
    delete: 'delete_workspace',
    getPlan: 'get_workspace_plan',
  });
  readonly cards = this.resource({
    search: 'search_cards',
    explore: 'explore_cards',
    createMany: 'create_cards',
    archiveMany: 'archive_cards',
    listArchived: 'list_archived_cards',
    context: 'get_card_context',
    listVersions: 'list_card_versions',
    getVersion: 'get_card_version',
    restoreVersion: 'restore_card_version',
    get: 'get_card',
    getByNumber: 'get_card_by_number',
    setTask: 'set_card_task',
    myNext: 'my_next_card',
    start: 'start_card',
    submit: 'submit_card',
    proposeSplit: 'propose_split',
    create: 'create_card',
    update: 'update_card',
    move: 'move_card',
    delete: 'delete_card',
    archive: 'archive_card',
    restore: 'restore_card',
  });
  readonly projects = this.resource({
    list: 'list_projects',
    create: 'create_project',
    rename: 'rename_project',
    checkIdentifier: 'check_project_identifier',
    delete: 'delete_project',
  });
  readonly boards = this.resource({
    list: 'list_boards',
    create: 'create_board',
    rename: 'rename_board',
    delete: 'delete_board',
    get: 'get_board',
    setGithubAutoMove: 'set_board_github_auto_move',
    setGrouping: 'set_board_grouping',
  });
  readonly participants = this.resource({
    listCandidates: 'list_participant_candidates',
    previewMapping: 'preview_participant_mapping',
    copyMapping: 'copy_participant_mapping',
    listCards: 'list_participant_cards',
  });
  readonly completionReports = this.resource({
    list: 'list_completion_reports',
    submit: 'submit_completion_report',
  });
  readonly webhooks = this.resource({
    list: 'list_webhooks',
    create: 'create_webhook',
    update: 'update_webhook',
    delete: 'delete_webhook',
    listDeliveries: 'list_webhook_deliveries',
    resendDelivery: 'resend_webhook_delivery',
  });
  readonly comments = this.resource({
    list: 'list_comments',
    add: 'add_comment',
    delete: 'delete_comment',
  });
  readonly activity = this.resource({
    list: 'list_activity',
    listCardFeed: 'list_card_feed',
    listWorkspace: 'list_workspace_activity',
  });
  readonly relations = this.resource({
    list: 'list_relations',
    link: 'link_cards',
    unlink: 'unlink_cards',
  });
  readonly specs = this.resource({
    get: 'get_spec',
    lintCard: 'lint_card',
    list: 'list_specs',
    exportMarkdown: 'export_spec_markdown',
    updateSection: 'update_spec_section',
  });
  readonly agentStatus = this.resource({
    set: 'set_agent_status',
    clear: 'clear_agent_status',
  });
  readonly humanChecks = this.resource({
    request: 'request_human_check',
    list: 'list_human_checks',
    get: 'get_human_check',
    cancel: 'cancel_human_check',
  });
  readonly mentions = this.resource({
    listMine: 'list_my_mentions',
    list: 'list_mentions',
    markRead: 'mark_mentions_read',
  });
  readonly reservations = this.resource({
    reserve: 'reserve_resource',
    release: 'release_resource',
    list: 'list_reservations',
  });
  readonly properties = this.resource({
    create: 'create_property',
    update: 'update_property',
    delete: 'delete_property',
    move: 'move_property',
    createOption: 'create_property_option',
    updateOption: 'update_property_option',
    deleteOption: 'delete_property_option',
    moveOption: 'move_property_option',
    setDefaultOption: 'set_default_property_option',
    setCardValue: 'set_card_property_value',
  });
}

export function createSteercardsClient(options?: SteercardsClientOptions): SteercardsClient {
  return new SteercardsClient(options);
}
