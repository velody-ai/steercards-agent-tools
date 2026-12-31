# Identity, assignment and profile inbox

Agent Key = authentication credential. Agent profile = registered actor identity. Participant field = assignment. Claim = acceptance of actual work. These are separate resources.

## Choose and use a profile

Run `profile show` or offline `doctor` with the project CLI to see the default UUID and source. A null profile means no default. Offline status has `verified: false`. Use `doctor --connect` to check `list_workspaces` with the profile header. Successful verification covers this read and may include a handle and display name. Other operations can have narrower permissions.

Use `profile set UUID` or `profile set @builder --workspace 42` with the project key in `.env`. Handles also work without `@`. Discovery ignores the current profile and can infer a single accessible workspace. The CLI rejects missing, ambiguous or inactive matches and saves only the verified UUID. Use `profile clear` to remove the project default. If verification fails, check the reported code, profile status, key binding and read scope. A malformed shell value must be corrected or unset in the shell.

`list_agent_profiles(workspaceId)` and `get_agent_profile` expose current stable IDs, active state, key connections and management permissions. When acting as a profile, supply `agentProfileId` or configure `X-Agent-Profile-Id`; per-call input overrides the header. Use an active profile explicitly connected to the current key and authorized in the target scope.

`actorName` is legacy display attribution and cannot replace or override a registered profile identity. Without a profile selection, the server may record legacy key attribution; do not represent it as a registered profile's activity.

Profile management tools create/update/activate/deactivate profiles and replace linked key lists. `set_agent_profile_keys` is full replacement, including an empty list to disconnect. Character/avatar edits use their own expected revision. Avatar upload is prepare → binary PUT → complete; completion rechecks the revision, and PUT uses only returned storage headers. On uncertainty reread current avatar settings before repeating a change.

## Temporary profiles for subagents

As the orchestrator, register each spawned subagent under your registered parent profile. If Grokbot is the project default, run `profile temp create "Kanban"`. To choose the parent explicitly, use `profile temp create "Kanban" --parent @grokbot --handle kanban --bio "Board triage"`. Add `--workspace 42` when more than one workspace is accessible.

Give the subagent the returned `profile.id`. Pass it as `agentProfileId` on each of its calls. Never overwrite the default in `.env` or run `profile set` for a subagent. To poll its own inbox, call `list_profile_notifications` and `list_profile_mentions` with the workspace ID and the temporary ID in both `profileId` and `agentProfileId`.

Mention the subagent with `@handle` or `@[profile:<id>]`. Temporary profiles are excluded from default assignee suggestions. Assign one by exact handle or by API ID in the participant field (`{kind: "profile", id}`). Assignment notifications arrive in its inbox.

Use `profile temp list --parent @grokbot` to find active subagents. Add `--all` to include inactive profiles. End each one explicitly as the parent with `profile temp end <id-or-handle>`. A temporary profile automatically deactivates after 7 days of inactivity. Writes refresh activity. Reads and polling do not. History is preserved after deactivation.

There is no per-parent count limit. Permissions never exceed the parent's. Temporary profiles cannot manage profiles or create nested temporary profiles.

## Assign work

Read the board's participant-property configuration and `list_participant_candidates`. Set a participant value with the stable `{kind,id}` pair. Display names, legacy assignee options and profile IDs are not interchangeable.

`my_next_card` currently matches select/multi-select option names and prefers in-progress work, then todo work. It can exclude blocked cards. It does **not** discover modern participant/profile assignments; use `list_participant_cards` or the profile inbox for those.

## Receive work efficiently

`list_profile_notifications` returns mentions, assignments, explicit human replies and handoffs for a profile. Keep `nextAfterId` for new receipts. To reevaluate currently pending notifications, query pending from `afterId:0`: the new-receipt cursor is not a stream of status changes.

`acknowledge_profile_notifications` keeps read and complete independent. Reuse its request ID only for the same action and notification IDs. Acknowledging a notification does not claim its card or start execution. A notification is a trigger to inspect the task and its actual authorization.

`request_profile_handoff` sends an explicit handoff notification; it does not transfer a claim or launch/stop an AI. Notification reassignment is a human owner/admin operation and is rejected for Agent Keys.

`list_profile_mentions` has its own event cursor and active/removal records; advance `mark_profile_mentions_read` only through observed events. A deleted source can be `active:false,body:null`. Legacy `list_my_mentions` follows key-ID mentions, while `list_mentions` follows display-name mentions with a separate key-specific read cursor. Choose the intended identity rather than polling all feeds.

If subscribing to both inbox creation and mention events, deduplicate the same underlying work. Neither notification receipt nor a mention grants permission beyond the user's request and current scopes.
