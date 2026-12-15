# Splitting a card

Use when asked to split, break down or decompose a card, or when a failed or over-budget run raises the question. **The first job is deciding whether to split at all. Keeping a card whole is a normal, good outcome.** A split adds handoffs, merge work and context loss; only do it when it pays for itself.

**A person's direct request to split a specific card ("split this card", "이 카드 쪼개줘") is the approval**: judge, then create the children right away and report. A split you start on your own (section 8, or you just think a card is big) requires a plan in `propose_split` and a human decision before creation. Describe tools before writing; see [cards](cards.md) for relations, [card work](card-work.md) for comments and badges, [claims and runs](claims-runs.md) for ownership, [shared resources](collaboration.md#reserve-shared-resources) for reservations, and [collaboration](collaboration.md) for questions and human checks.

## 1. Read before judging

- `get_card` (latest body, relations, `allowedNextStatuses`), then `get_card_context` for the bounded context. Use `get_spec` even for ordinary cards to read the AC list and 미정 items in 기획 Q&A.
- `lint_card({card})` for readiness. Read `summary` and `findings[]` (code, severity, affected AC or line). Even warnings set `ready:false`. A clean lint does not prove the checks pass.
- `list_relations`: **a card that already has children is not split again.** Review the children instead. Also note existing blockers and parent.
- `get_card_claim`: if another owner holds an active claim or run, do not restructure the card under it. Ask the owner or wait.
- Past attempts, if any: `list_agent_runs`, `list_agent_run_events`, `list_completion_reports`. Read why the last run failed before deciding anything.
- `list_reservations` (card/workspace) for path scopes already claimed.

## 2. Don't-split gate (run this first)

Answer in order. The first match decides.

| # | Check | Verdict |
| --- | --- | --- |
| G0 | It already has children, or an active claim/run belongs to someone else. | **keep**, report only |
| G1 | Ambiguity blocks execution. Check `AC_MISSING`, `AC_VERIFY_MISSING`, `QA_UNRESOLVED` and scope findings against the body and decision owners. Splitting would copy the ambiguity into every child. | **ask** (section 3), do not split yet |
| G2 | One agent can plausibly finish and verify it in one run: one outcome, a handful of AC that one test pass or one manual flow checks together. | **keep** |
| G3 | The pieces are tightly coupled: same files/modules, one interface changed and used together, shared migration, one refactor that must land atomically. | **keep** as one card (one agent) |
| G4 | The split would be by layer, role or person (backend / frontend / tests / docs) with no independently verifiable outcome per piece. | **keep** |
| G5 | Handoff and merge cost would exceed the gain: children would need the same long context, or are mostly waiting on each other. | **keep** |
| G6 | The only reason is "it feels big" or "it looks tidier on the board", with no run history or concrete overlap/ambiguity problem. | **keep** (split later if a run fails, section 8) |

If none of G0–G6 fired, go to split criteria. When in doubt, **keep and run**; failure is a cheap, informative trigger for a lazy split.

No fixed minute, AC-count or file-count cutoff is given here: the sources give no universal number, and the right size differs by model and repo. Use judgement and this project's run history.

## 3. Ambiguity path (ask instead of splitting)

Use the G1 findings to locate missing decisions. Distinguish a formatting issue from an unknown requirement. Turn each open point into one concrete question with options when possible.

- Person must choose or verify something: `request_human_check` with `kind:"question"`, concise `question.prompt`, details in `question.description`.
- Free-text team answer: `set_agent_status` `waiting_for_input` with the actual `question` once. See [card work](card-work.md#keep-card-work-visible). Do not duplicate an existing request.
- Record answers in the spec's 기획 Q&A (`update_spec_section` with `expectedUpdatedAt`) or the body, then re-run `lint_card` and the gate.

## 4. Split criteria

Split only if the gate passed and **at least one** is true, with a concrete reason you can write in a sentence:

- A: the work needs more than one run to verify end to end, and it has natural checkpoints where something observable works.
- B: a prerequisite (schema, interface, API shape) must land and be verified before the rest can start. Sequential split.
- C: parts touch **disjoint** files/modules and can be verified independently. Parallel split.
- D: a previous run failed or went over budget on an identifiable part (section 8). Split that part only.

## 5. Shape the children

Cut by **verifiable outcome**, vertically, not by layer or role. Each child must be one that an agent can start from the card alone.

Child body (follow the board's language; these headings are the spec section keys, so `get_spec` can parse the AC):

```md
## 목표
One sentence, observable result. First thing in the card.

## 범위
- Owns: path:<glob>, <module>   (what this card may change)
- Context: <links to parent spec section, files, decisions already made>

## 비범위
- Not this card: <thing> (SC-xx)

## 완료 조건
- [ ] AC-01: <one checkable result>
  - 검증: <command / test name / manual steps>
  - 기대 결과: <what must be seen>

## 관련 카드
- 우산: <parent key>
- 선행: <blocker key or planned sibling title>    (only if truly blocking)
```

Rules:
- Self-contained: a fresh agent should not need the parent's chat. Copy the decisions that matter (answered Q&A, constraints) into the child; link the parent for the rest. Keep it short, key facts first.
- Indent `검증:` or `verify:` under its AC. `get_spec` returns the method in `spec.acceptanceCriteria[].verify`. In `submit_completion_report`, link each check to the distinct current AC IDs it covers via `content.verifications[].acIds` (e.g. `["AC-01"]`).
- Every AC has a way to check it by running something. If you cannot write one, that is an ambiguity (back to section 3), not a card.
- Say what is **out** of scope, including sibling cards' work.
- Include relevant external links in the body and inherit the parent's relevant instructions via the spec/context. Do not copy blockers that do not apply.
- Do not make a "write tests" or "update docs" child for work that belongs to the same outcome. Put it in that child's AC.
- Keep integration/final verification as an AC on the parent or on a last child, so the whole outcome is still checked.

## 6. Parallel or sequential

Default to **sequential** (`blocks`). Parallel only when all hold:

1. Declared scopes are disjoint (paths/modules), and neither child changes an interface the other consumes.
2. No shared migration number, route, port, config key or branch. Resources such as `migration:next` are serialized by `reserve_resource`.
3. Each child is independently verifiable.

Otherwise: the producer (interface/schema change) blocks its consumers, and merge order follows that order. If coupling is dense, don't parallelize: keep one card or chain the children for **one** agent.

For parallel work, use `reserve_resource` with `resource:"path:<glob>"` and `exclusive:true` per child. Only paths support this flag. If either reservation is exclusive, the server rejects an overlap across cards. Two ordinary reservations only warn. Check `data.ok` and `conflict`, then re-read `list_reservations`. Resolve conflicts or serialize work before proceeding. Reservations do not lock files.

## 7. Plan, create, report

Record the verdict and reason. For a split, prepare 1–20 children with unique `ref`, `title`, full `description` and optional `propertyValues`. Use `relations` between refs, e.g. `{"from":"api","to":"ui","type":"blocks"}`. Pin `expectedParentContentRevision` to the body you read. For a claimed parent, include its current `claimFence` even on retries.

- **Direct request** — The request is approval. Call `create_cards({boardId, parentCard, clientRequestId, cards, relations})` once for the atomic split. After a lost response, retry identical input with the same `clientRequestId`. `IDEMPOTENCY_CONFLICT` means the input changed. Reconcile before retrying.
- **Agent initiative** — Call `propose_split({card, assignee, reason, cards, relations, clientRequestId})` once. Never create the children yourself or use `proceedUnapproved`. Check `splitProposal.status` and `createdCards` via `get_human_check({checkId: humanCheckId})`. The server creates them on `approve` or `approve_with_bodies`. Rejection or cancellation ends the split. On `SPLIT_PROPOSAL_STALE`, cancel any pending proposal, reread and replan with a new key.

Only `approve_with_bodies` also records child body approvals (`card_approvals`) in the responder's name. Editing an approved body makes approval stale. Keep directly created children out of gated statuses until a human approves their bodies. Request approval or notify the requester.

After creation, reserve parallel paths with `reserve_resource` (`exclusive:true`), then `add_comment` on the parent with child keys, scopes and merge order. Report back (section 9). Do not claim or start children unless asked.

- `PARENT_DEPTH_EXCEEDED` — Stop at depth 3 (root 0). Keep the remaining steps on the card.
- `SPLIT_APPROVAL_REQUIRED` — Get human approval of the current parent body before re-splitting.
- `APPROVAL_REQUIRED` — Choose an initial status without an approval requirement. Check board defaults.
- `RELATION_CYCLE` — Remove self-links or cycles and recheck dependency order.

## 8. Lazy split after a failed run

Triggers: a run failed, was cancelled for cost, or went over budget; or repeated `waiting_for_input`. For a limit set with `set_card_budget`, watch `report_codex_card_usage` for `budgetExceeded` or activity `card.budget_exceeded` (once per budget revision). Confirm this card with `get_card_budget` when usage spans cards. An overrun starts a review, never an automatic split.

1. Read the run events and completion report. Classify the cause: ambiguity → section 3; environment/tool/permission failure → fix and rerun, do not split; scope too large → continue.
2. Keep what was completed (merged work, passed AC). Split **only the failed or unfinished part**; do not re-cut parts that worked.
3. This split is your own initiative, so get approval first (section 7). Pass failure facts into the child: what was tried, what failed, evidence link, what is already done.
4. If asked to rerun, rerun only the failed child. The server requires human approval of an agent-linked child's current body before any further split, even after unlinking.

## 9. Report

Reply briefly, and match it with a card comment:

- Verdict: keep / ask / split / split-later, and the one-line reason (gate or criterion).
- If split: child keys, order, parallel or sequential, scopes, what remains on the parent.
- Questions sent, with where.
- What you did not verify (for example, a path reservation conflict you did not resolve).

## Examples (illustrative, not real cards)

**Keep: "Rename the 'Archived' label to 'Done archive' on the board settings page".** One outcome, one place, two AC checked in one pass. G2 fires. Verdict: keep, run it. Splitting into "copy", "UI", "test" cards is G4.

**Keep, tightly coupled: "Add `priority` to the card API and show it in the card detail".** Same schema, handler and view, change must land together. G3 fires. One card, one agent. If it later fails, split lazily.

**Ask, not split: "Improve onboarding".** No AC, scope unknown. G1. Send questions (who is onboarding, what must change, how do we know) and revisit.

**Split, sequential: "Add per-card budgets".** Needs a schema/API change first, then enforcement, then UI. Children: (1) budget field + API, AC verified by an API test; (2) run pause on overrun, blocked by (1); (3) UI display, blocked by (1). Parent keeps the end-to-end AC. Criterion B.

**Split, parallel: "Release notes page and email digest for the same data".** Page lives under `path:apps/web/**`, digest under `path:apps/server/jobs/**`, both read an unchanged API, separate AC. Create two cards without `blocks`. Once both exclusive path reservations succeed, they can run in parallel and merge in either order. Criterion C. If either needed to change the API, that change would become a first child that blocks both.

## Why

- Size is "one run verified end to end", not human time: METR reports success drops as human task length grows ([METR](https://metr.org/blog/2025-03-19-measuring-ai-ability-to-complete-long-tasks/)); Anthropic's long-running harness worked on one feature at a time ([Anthropic](https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents)).
- Self-contained, key info first: [Anthropic multi-agent research](https://www.anthropic.com/engineering/multi-agent-research-system), [Lost in the Middle](https://arxiv.org/abs/2307.03172).
- Executable AC: [SWE-bench Verified](https://openai.com/index/introducing-swe-bench-verified/) flagged 38.3% of original samples as underspecified; the harness article names "marked done without testing" as a failure mode.
- Ask before executing: [Ambig-SWE](https://arxiv.org/abs/2502.13069), [ClarifyGPT](https://arxiv.org/abs/2310.10996).
- Parallel only with disjoint scope and a merge order: [CooperBench](https://arxiv.org/abs/2601.13295) (two agents did worse than one), [NP-Bench](https://arxiv.org/abs/2610.07261) (declared scopes and merge scheduling). Anthropic notes that coding with many dependencies fits multi-agent poorly.
- Split on failure: [ADaPT](https://arxiv.org/abs/2311.05772), [Runtime-structured decomposition](https://arxiv.org/abs/2605.15425).
- Caveat: the 2026 arXiv papers were read at abstract level only and their peer-review status is unknown. The no-fixed-number stance is a judgement call, not a result.
