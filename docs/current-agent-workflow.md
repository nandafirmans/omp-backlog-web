# Current agent workflow

This guide describes the implemented workflow, not full pstack parity. See [PLAN.md](../PLAN.md#10-planned-execution-loop-improvements) for delivery boundaries and remaining work, and [README.md](../README.md) for setup and navigation.

## Agent view

Choose **Agent** in the header or open `/agent`. The switch remembers the landing view in this browser. Classic remains available for the board, manual tickets and project settings. Switching does not approve, start or restart work.

Use **Add project** next to the project selector to register a local folder without leaving Agent. New projects start paused.

Agent opens straight into the chat for the last-used project (`/agent/:repoId`); there is no separate task list or `/chat` route, and older `/agent/:repoId/tickets/:id` and `/chat` links redirect there. The sidebar holds the project selector, New chat and saved chats grouped Today / Yesterday / Last 7 days / Older. Agent and Classic use the same persistent chat; switching views keeps the selected conversation. Sending a message creates no tickets. Under the newest eligible response, an inline card offers **Start work** under Automatic permission (the same request as **Delegate task**) or **Create drafts** in other modes (the same as **Prepare task**); older eligible responses keep the compact icon actions. Generation and saving progress show inline, saved tickets appear as live cards under the response, and the ticket-creation window opens only for clarification, interruption or a blocked publication. A ticket card opens the ticket in the right-hand **Work** pane (`?ticket=`) without reloading the chat. With no ticket selected the pane lists the project's work as Needs you / In progress / Queued / Done; it opens automatically once the project has work, and the header toggle shows a dot while something needs you. Below 768px the pane is a full-screen drawer. If the project leaves Automatic during preparation, even temporarily, approve each saved revision separately. Global pauses, workspace checks and dependencies still apply. Human review and Autonomous completion are separate from execution permission.

An older **Needs you** clarification opens the same chat with the original request, prior replies and remaining questions. Sending a reply continues the conversation; it does not resume ticket generation. Use the separate response action when ready. Failed publications, pending submissions and execution review still have their own task details. In a ticket, **Run → Usage** shows preparation tokens for the whole request when reported, separate from execution.

## Chat engine

`Settings.chatEngine` selects OMP (default) or Claude Code for chat and response-to-ticket generation. Execution, review and autonomy never use it. `server/claude/claude-rpc.ts` speaks the same RPC subset as OMP and runs one `claude -p` per turn, resuming one session per connected chat, so existing limits, receipts, ownership and publication gates are unchanged.

- Launch: `--restricted --tools "" --setting-sources "" --strict-mcp-config --disable-slash-commands --permission-mode dontAsk`. The reported tool list must match the allowed read-only tools exactly or the turn is refused.
- `project_files` and `project_read` reach the host through a private socket in the chat's temporary directory; the host authorizes every call.
- A saved response generates tickets with the engine that owns its model, even if the setting changes later. There is no fallback between engines.
- Models are the CLI's `sonnet`, `opus` and `haiku` aliases because it has no model listing command. The existing 32,000 accounted-token session limit applies.
- Failure reasons, such as a usage limit and its reset time, are saved on the failed reply and stay visible after the process exits. This applies to OMP chat too.

Verified with a protocol fixture and with installed Claude Code 2.1.355 against a loopback stand-in API. **Not verified:** a real Claude account, live model replies, real usage-limit messages, or macOS.

## Current CLI compatibility

OMP admission does not gate on a major version or an exact release allowlist. Unreadable version output fails before author, drafting, model-discovery or reviewer RPC startup; a new major requires compatibility review. RPC v2 negotiation, required command responses and restricted tool/goal state must also pass before inference. The reviewer starts without tools or a goal and must expose exactly the three host acceptance tools after registration. Private startup namespaces, disabled executable discovery and existing ownership, accounting, recovery and publication gates remain in place.

Runtime capability reports cannot certify pre-startup plugin isolation for arbitrary future releases. Run native discovery/import-sentinel checks after upgrading OMP; these checks are not an OS sandbox or a live-provider recovery proof.

## Latest real-provider validation

The November 8, 2026 authorized CSV trial on installed OMP 18.18.1 is **PARTIAL**, not a recovery pass: first-attempt Standard implementation, exact-candidate host verification, distinct restricted reviewer Pass, one guarded local commit and automatic Done were independently confirmed. No recovery history, host repair authorization or author-session resume occurred. The original recipe passed again independently.

The paid test stopped after publication on a separate harness assertion that counted normal host-owned `.omp-backlog/` metadata as a dirty workspace. That assertion was corrected without changing CSV acceptance or production behavior for the fixture; no second paid trial ran. Original proof remains unchanged; the independent assessment records the justified PARTIAL classification. P0 recovery remains unproven.

| Observation | Retained evidence |
| --- | --- |
| Run / ticket | `d65da880-12cc-43f2-87e8-017d992e9444` / `recovery-live/T001` |
| Requirement revision | `4741c4a6c71d150511685d112ad70d567ae7350dff7c94a5ebf2450fb9052c24` |
| Original author session | `01a1b8be-6f27-714e-9015-582b2908c403` |
| Restricted reviewer session | `01a1b8bf-b50c-7120-90e8-98af419472fd` |
| Elapsed / reported tokens | 116.872 seconds / 422,342 (406,838 author + 15,504 reviewer); not complete lifetime usage or billing |
| Recovery history / consumed allowances | Empty / zero corrections and zero recoveries |
| Host receipt | `e1272f87-a8ff-4ca1-9afb-91775a73c28f`, original recipe exit 0 |
| Candidate tree | `0e56c0aa66600591721c2969c2a93a7a1f73dece` |
| Guarded commit | `7a9e3dca24aa92a7566a55551974222bee6e8e64`, parent `2adfeccd77871d9745599baf50ffea36fd2e4756`; only `csv.ts` changed |
| Final durable state | Run Done / lifecycle complete / ticket Done / PID null |

Observed UTC order on November 8: admission `01:20:49.727`; original author identity `01:20:51.685`; host verification finished `01:22:12.530`; reviewer Pass recorded `01:22:35.370`; publication intent recorded `01:22:40.753`; Done `01:22:41.357`. Independent inspection confirmed the durable records, unchanged recipe, exact commit parent/tree and stopped owned processes. Reviewer journal tool calls were only `candidate_diff`, `candidate_source` and `backlog_review`. Author claims, host-command receipts and reviewer judgments remain distinct.

Private proof: `/tmp/omp-recovery-live-QZJEoL/proof.json`, `/tmp/omp-recovery-live-QZJEoL/independent-assessment.json` and `/tmp/omp-recovery-live-QZJEoL/private/backlog.sqlite`, with journals under the private runtime directory. Original proof still says INCONCLUSIVE because of the harness assertion; the independent assessment establishes PARTIAL. Disposable paths are not guaranteed across machine cleanup. Another paid trial requires new authorization; never inject a failure to manufacture recovery.



## What changed

| Addition | Current behavior |
| --- | --- |
| Verification skills | Project-local [verify-backlog](../.omp/skills/verify-backlog/SKILL.md) documents isolated launch, read-only diagnosis, real user journeys, evidence and cleanup. Its [feature map](../.omp/skills/verify-backlog/features/README.md) identifies relevant paths. [Maintenance](../.omp/skills/maintain-backlog-verification/SKILL.md) is explicitly invoked, not an automatic whole-project audit on every ticket. |
| Structured verification receipts | New runs report exact criterion, feature, entry point, method/command, outcome, details and recipe identity through `backlog_evidence`. These remain agent reports, not independently observed command execution. |
| Private run proof | Optional sanitized artifacts belong to the run, separate from requirement attachments. Downloads require authentication and check recorded size/hash. Proof survives run shutdown. |
| Durable review feedback | Request changes requires an explanation through ticket panel, board Actions or drag confirmation. Feedback remains linked to the reviewed run/revision and is included in subsequent authorized attempts. |
| Correct blocked shutdown | Host stops owned child work without treating a blocker as completion. |
| Blocker recovery handoff | Blocked ticket panel retains structured agent suggestions and editable private recovery notes. Explicit retry binds the current revision, source run and saved note for a fresh attempt. Separately opted-in autonomous projects may authorize bounded same-attempt engineering recovery under the gates below. Neither path grants installation or new permissions. |
| Progress visibility | Run panel shows host-observed activity, deadline/budget and last reported session-token sample with its accounting basis. It does not infer percentage completion. |
| Operator reconciliation | Git changes or unavailable Git inspection create a persistent project gate. Operator reviews/reconciles through a local commit from Review & commit (which rechecks the workspace automatically afterwards) or in a terminal followed by Recheck workspace; new work starts only after a clean recheck. |
| Optional ticket drafting | Manual New ticket remains a drawer. Agent and Classic share one persistent chat with automatic connection, optional conversational planning and response-level ticket generation/publication. Prepare saves held drafts; explicit Delegate may release them under uninterrupted Automatic permission. Legacy records and recovery remain accessible. |

### Chat-first response-ticket creation

The current journey is **Open chat → Send → Read response → Prepare or Delegate → Saved ticket links**. Agent and Classic use the same conversation and response publication path. The U1–U4 sections below describe historical implementations, not supported alternative creation journeys.

Ordinary chat and planning create no tickets or implementation runs. A click on a complete assistant text response authorizes one durable response-bound generation/publication operation. The host pins the conversation prefix ending at that response, validates extraction and dependencies, allocates ticket IDs and uses the existing publication journal. Later messages cannot silently change the selected source. Failed, canceled, partial, tool-only and generation-receipt messages are not creation sources.

Accepted operations belong to the backend, not the HTTP connection. The persisted source-operation-ticket association survives reload and lost responses. Duplicate requests reconcile the same identity. Backend restart exposes interrupted inference without replaying it; publication resumes only after journal/identity/content inspection establishes safe remaining work. Questions create no tickets; partial or uncertain publications retain their results and recovery evidence.

Response-created tickets are saved with `creationHold` unless an explicit Delegate operation retains uninterrupted Automatic authority through activation. Prepare and existing callers remain held, including in Automatic projects. Hold activation and publication activation share a durable boundary. Exact-revision **Approve this revision**, including the existing board approval path, releases the hold; edits and reconciliation do not. **Move back to Draft** (board drop or Actions) removes a Ready ticket's approval and sets the same hold, so Automatic mode does not start it; approving again releases it.

The composer retains exact-request IndexedDB recovery. The Send response acknowledges the exact durably accepted request, clearing matching submitted text immediately without waiting for assistant completion or a separate receipt/history lookup. Lost-response recovery also clears on receipt acceptance before fetching history. Newer typing and rejected submissions remain untouched. Enter sends, Shift+Enter adds a newline, active completion handles Enter first, and IME composition never submits. Conversation follows streaming only near the bottom; Jump to latest restores following.

The adapter negotiates runtime capabilities, changes the real native model without clearing the session, and restricts exploration to authorized read-only project context. Skills never expand those permissions. Runtime research and supported dispatch boundaries are documented in [agent-chat-runtime.md](agent-chat-runtime.md). Conversation history remains persistent. Old plans/proposals/ticket text are conditional read-only records; only already accepted interrupted publications retain inspection/recovery.

Conversation titles are derived locally from the first meaningful line of the first accepted non-extraction message, bounded to 72 Unicode characters plus an ellipsis when truncated and the existing byte limit. This adds no inference, tickets or execution. Older unnamed histories are named on load/list; explicitly supplied or renamed titles remain manual. Automatic names update the current picker and title editor without overwriting unsaved human edits.

Older complete responses without the newer retained context envelope remain eligible using saved text through that response and any explicitly identified immutable historical plan. No current plan, later message, unpinned research or current repository read substitutes for missing evidence. Unretained attachment links produce a conversational reattachment request without inference or tickets. Failed/partial/extraction output stays ineligible. Chat load, polling, connection and save refreshes update eligibility; existing operation results remain visible independently of eligibility.

#### Current verification

Automatic-title verification passed **19 tests across two files**, strict TypeScript and full ESLint. An isolated browser/protocol journey observed a name appearing after Send, matching the title editor, surviving reload, and preserving a manual rename through another Send. Light and Tokyo Night surfaces were inspected at desktop/mobile widths; zero tickets or implementation runs were created. No live-provider title-generation claim is made: names are local excerpts, not model summaries.

The subsequent acceptance-clearing correction passed **19 tests across three files**, strict TypeScript and full ESLint. Actual browser/protocol checks held the assistant partial while receipt lookups returned 503: the accepted composer cleared; newer text typed before the POST was released survived; a rejected POST preserved text and durable pending recovery. Owned verification processes stopped. Proof: `/tmp/omp-chat-proof-Juy0BL/proof/composer-acceptance-fix.json`. No live-provider inference or build ran.

The separate-reply correction passed **24 focused tests across three files** and changed-code ESLint. Main chat and response-indexed replies no longer share draft text; clarification sends save the main chat draft without replacing it with the synthetic clarification envelope. Pending recovery retains the originating response and exact editor text. Accepted-text matching normalizes LF, CRLF and lone CR consistently in browser and host. Isolated actual-component browser checks covered multiline Vim Send clearing, initially blank replies, modal close/reopen retention, accepted replies preserving both local and saved main-chat drafts, delayed acceptance preserving newer typing, rejected chat/reply retention and canceled conversation switching. Light and Tokyo Night were inspected at 1440px and 390px without document overflow or recorded page errors. Synthetic API evidence only; no live provider, production build or full feature-map audit ran.

The missing-action/legacy-removal correction passed **30 focused tests across eight files**. Coverage includes older text-only response creation without later-message/plan leakage, missing old attachment bytes, retired mutation routes with no inference/tickets, preserved historical records, publication recovery, execution holds, composer/pending state and backend restart. Actual isolated browser/backend protocol checks created held T006 from an older saved response, kept a fresh chat ticket-free until its click, created held T007, and opened saved/manual editors. Light and Tokyo Night were inspected at 1440×1000 and 390×844. Zero implementation runs; Automatic mode unchanged and global starts paused. Proof: `/tmp/omp-chat-proof-Juy0BL/proof/response-action-fix.json` and adjacent `fix-*.png`. No live-provider inference was repeated for this correction.

- Initial chat-first delivery, before legacy creation was retired: **102 tests across 15 files**, zero failures, covering workspace/receipts/restart, adapter dispatch, batch publication/fault recovery, extraction/dependencies, assisted/manual publication, scheduler/API hold release, durable response operations, completions and composer/pending state. Strict TypeScript and full ESLint passed. This historical count includes now-removed legacy creation tests; it is not the correction's current test count. No production build ran.
- Actual isolated browser/backend checks covered single/multiple saved links, earlier-response context (also asserted by tests), acceptance clearing and CRLF normalization, newer typing while the submitted request was held, native-command completion consuming Enter, Shift+Enter, synthetic IME guarding, collapsible read-only activity, cancellation with no partial-response action, browser closure after HTTP 202, backend restarts, durable attachment downloads, model changes, saved ticket editing and independent manual creation. Explicit approval released one held ticket without changing Automatic mode; global starts remained paused and zero implementation runs existed.
- Installed OMP **18.20.0** discovered 18 models and curated native commands. Actual native model selection preserved messages. A separate real-provider browser journey used `openai-codex/gpt-6.1-sol`, thinking `low`: a native `chat-proof` skill-prompt receipt and real `project_read` call preceded the response; normal chat saved nothing, then one Create tickets click generated and saved held T005. Project source remained unchanged and zero implementation runs existed.
- Light and Tokyo Night were visually inspected at 1440×1000 and 390×844, including conversation, results and composer, without horizontal document overflow. Owned browser/backend processes were stopped and their native process groups were observed gone. Sanitized proof: `/tmp/omp-chat-proof-Juy0BL/proof/result.json` and adjacent screenshots; private stopped-owner receipts and disposable data remain available.

These are overlapping regression, protocol, native and browser observations—not exhaustive feature-map, accessibility, native-device IME or power-loss certification. Live-provider image interpretation and a real-provider essential-clarification journey remain unverified. In-flight provider steering/queued follow-up is not exposed; completion/Stop followed by another explicit Send is supported. See the [capability-by-capability status](agent-chat-runtime.md#capability-status). Historical U1–U4 receipts below do not attest this new journey.

### Agent-assisted creation

See [Create with agent](../README.md#create-with-agent-optional) for controls and limits. U1 extends the existing drafting service with private SQLite workspace records, not another agent runner or planning application. Metadata, messages, selected model/thinking, saved composer/ticket text and plan revisions survive reload and backend restart. Manual saves use optimistic versions so a stale tab cannot overwrite another tab's edits. Message persistence does not turn streamed output into a successful completed turn.

The same page exposes Discussion / Plan / Tasks, keeps conversation available beside the selected content, and retains the existing Markdown/Preview/attachment editor for one ticket. Plans are optional for quick tickets. Proposed text requires explicit review before replacing human plan/ticket edits. Saved plan revisions are immutable; approval identifies one revision, and further edits create an unapproved revision. Plan approval is not ticket approval or execution permission.

Native sessions remain transient. Opening a saved workspace does not connect, send a turn or claim an old child is alive. Explicit Connect creates a fresh capability-restricted process when no safe live session exists; only the next explicit Send transmits bounded saved text and current plan. It does not replay historical provider turns or old image bytes and performs no hidden summarization. Failed and interrupted output remains available; uncertain surviving process ownership blocks reconnection rather than starting overlapping work.

Drafting still uses a private startup namespace, disables executable discovery, skills and model tools, resolves bounded selected context in host code, and escapes OMP's implicit file/model mention dispatch. Skills supply text only; their scripts cannot run. Model/thinking changes affect drafting only. PDF/Office and WebP remain explicitly reference-only unless replaced with readable input. No external research provider or arbitrary network/tool access is added; model claims are not verified citations.

U1.1 adds response intents `discussion`, `planning`, `research`, `ticket_drafting` and `task_extraction` without changing native tool permissions or sessions. Discussion/planning ask questions and discuss requirements, alternatives and risks without forced frontmatter. Ticket drafting retains valid ticket Markdown. Browser IndexedDB reserves exact pending request fields and upload bytes before Send; no HTTP timeout implies provider failure. Persisted host receipts identify accepted turns and pinned context/model/plan across restart. Recovery checks state first; explicit retries reuse original bytes/key. Discarding an unaccepted request first persists a bounded rejection tombstone, preventing delayed dispatch. Failed/partial messages remain visible; reconnect never replays inference.

U2 repository research is explicit host retrieval, not a native filesystem tool. Registration/permitted-root authorization, traversal/symlink/regular-file checks, bounded UTF-8 reads, private/authentication exclusions and credential withholding apply to every source. Safe local recipes/feature maps and ticket Markdown are supported. References retain path, timestamp and sanitized-content hash; verified means retrieved, not true/current/understood. Missing/external sources are unavailable. The model receives untrusted source JSON, cannot grant itself permissions and must not invent citations. No approved external provider is configured.

**Generate Tasks** performs one explicit turn in the same conversation. Auto explains one-versus-multiple implementation boundaries; Single requires one; Multiple requires 2–12. One complete exact JSON schema includes source workspace/plan identity, rationale, temporary keys, Why/Scope/Out-of-scope descriptions, observable criteria, verification, internal dependencies, host reference IDs and questions. Validation rejects malformed/truncated/oversized output, unknown fields/references, duplicate keys and self/unknown/cyclic dependencies. No implicit repair inference occurs.

Only complete valid extractions append immutable proposal sets to the existing SQLite workspace record. Each set retains strategy, generation time, exact source revision, payload, validation status and research references. Existing sets survive regeneration failures, reload and backend restart. Plan changes mark derived sets stale in Tasks; neither regeneration nor plan saves replace manual single-ticket edits. Tasks keeps conversation alongside readable proposal scopes, criteria, verification, dependencies and unresolved questions. No ticket or run is created by research/extraction.

U3 adds a separately saved version-bound task review with editable fields, selection, ordering and manual additions. Dependency feedback calls out missing, self and cyclic links; the host validates the selected tasks before preview. A stale source plan needs explicit acknowledgment. The preview shows exact ticket IDs, Markdown, dependencies and execution mode; explicit mode confirmation publishes unapproved Drafts. Batch attachments are unavailable. The durable operation can be inspected after reload or an uncertain response and explicitly retried using the same confirmation; blocked operations require inspection. Nothing is automatically replayed. Per-proposal regeneration remains unavailable.
U3.5 inspection reports the expected Markdown revision and observed/expected staged and published directory identities, file matches and conflicts. Only prepared operations use the publish action; publishing and blocked operations require inspection and explicit recovery, and the Resume control is shown only when the latest inspection says it is safe. Recovery rechecks scope, journal, pinned repository root device/inode/birth time, project mode, current dependency bytes and every directory, and re-syncs recognized renames. Legacy incomplete operations without a root identity fail closed; inspect them and request a new review. Once publication starts, subsequent workspace edits do not change its confirmed authority. Foreign or unproven staging is never adopted; ambiguous cases remain blocked for operator inspection. Reconciliation can observe individual directories, but incomplete or blocked batches stay hidden from ticket discovery, actions and scheduler eligibility. This barrier does not hide directories from filesystem users.

| Boundary | Required validation |
| --- | --- |
| Prepare exact preview | Current repository registration, saved workspace/review versions, selected payload/schema and dependencies, stale source acknowledgment, external revisions, root identity and reviewed execution mode; allocate reserved IDs under the shared file-write gate. |
| Authorize publication | Unexpired, non-invalidated confirmation; unchanged payload hash, exact saved review and current mode/dependencies/root. Persist `publishing` before staging. |
| Filesystem publication | Use the immutable confirmed manifest, not later title/composer/review/plan edits. Retain repository/mode/dependency checks, scoped no-follow access, exact staged content and directory identities, and atomic no-overwrite rename. |
| Activate | Reconcile all selected tickets, verify exact revisions and published identities/content, recheck root/mode/dependencies, then persist `complete`. No directory rename alone releases the batch barrier. |
| Operator recovery | Authenticated repository/workspace-scoped inspection is read-only. Explicit confirmation re-inspects under the same write gate; only provably matching incomplete work continues. Ambiguous ownership or changed contents remain isolated. |

```mermaid
stateDiagram-v2
    prepared --> publishing: Exact confirmation authorized
    prepared --> expired: Unused preview expires
    publishing --> blocked: Safety validation fails
    publishing --> complete: All files validated and activated
    blocked --> publishing: Explicit recovery passes inspection
    publishing --> publishing: Explicit interrupted recovery
```

`expired` is a permanently invalidated prepared record, not a new execution state. Recovery never changes project permission, approves a ticket, clears global pause, or overrides capacity/dependency gates. Keep conflicted files intact and reconcile them outside the publication workflow; restoring an exact, provably owned artifact permits a new inspection, not automatic replay.

Reservations use indexed journal-derived SQLite rows; a workspace admits at most 64 outstanding operations and its snapshot returns at most 128 prioritized operations. Expired unused previews lose their full Markdown and retain permanent invalidation receipts. Completed publications compact their full payload to ticket key/ID/dependency/revision mappings plus operation, manifest, source review/plan, root and execution-mode audit identity. Publishing and blocked journals remain full because they may own files. Minimal receipts are retained indefinitely for audit and idempotency; their count is not capped, but completed payloads and active reservation history do not grow with old previews. No ticket files are deleted. Publication is not an atomic multi-directory filesystem transaction.

#### U3.5 verification

| Evidence class | Observed coverage |
| --- | --- |
| Source inspection | Confirmed mutable-workspace revalidation could strand authorized work; recognized renames skipped directory re-sync; blocked operations had no reconciliation action; reservations scanned growing operation history. Recovery keeps the existing API/scheduler barrier rather than introducing another scheduler. |
| Focused unit/API/fault tests | `bun test server/tickets/batch-publication.test.ts server/tickets/tickets.test.ts server/runtime/runtime.test.ts server/drafting/agent-workspaces.test.ts server/assisted-creation.test.ts src/batchReview.test.ts`: 37 passed, zero failures. Includes staging reservation, partial writes, staging sync, journal persistence, first/multiple/last renames, directory sync, reconciliation, before/after activation; identity/content/symlink conflicts; authenticated scoped recovery and CSRF; external dependency drift; concurrent previews, normal creation and publication; compact audit retention, indexed history lookup and restart. |
| Actual subprocess restart | Disposable SQLite/repository child receives SIGKILL after two ticket renames. Restart retains isolation; explicit recovery completes the same IDs without duplication. This is process-crash evidence, not a power-loss test. |
| Quality gates | Strict `bun run typecheck`, full `bun run lint`, and requested `bunx vite build` passed. Vite retains its large-chunk warning. |
| Full deterministic suite | Final source-frozen `bun test`: 364 passed, 21 opt-in skips, zero failures across 45 files (385 tests). An earlier run timed out in a history test that performed 64 filesystem publications; its history-load setup now seeds 4,096 compact audit records, preserving real publication/recovery/concurrency checks without increasing the timeout. The corrected focused batch test passed 2 tests / 384 assertions before this full pass. |
| Installed native OMP | Restricted-startup and synthetic transport subset: 3 passed, zero failures. Command: `OMP_BACKLOG_NATIVE_TESTS=1 bun test server/runtime/restricted-native.test.ts server/runtime/rpc-native.test.ts --test-name-pattern 'restricted startup\|native_standard_control\|native_rpc_synthetic_provider'`. No paid inference; the known discarded-turn accounting limitation was excluded, unchanged. |
| Actual browser/backend | Paused synthetic repositories exercised title/description/dependency editing, manual tasks/selection, save/reload, canceled and confirmed batch publication (T003/T005 dependencies), and canceled/confirmed legacy single-ticket T090. Final recovery controls separately exercised interrupted-state direct-publish absence, unsafe inspection without Resume, safe explicit confirmed recovery, offline-response/status gating, reload and compact completed audit/revisions. Dark/Light desktop/mobile were exercised with zero implementation runs. |

Final browser proof: `/tmp/omp-final-browser-proof/verification-summary.json`, `recovery-focused-{dark,light}-{desktop,mobile}.png`, `audit-focused-{dark,light}-{desktop,mobile}.png`, and `unsafe-focused-light-mobile.png`. Focused screenshots show the affected controls and were visually inspected. Temporary proof needs archiving before machine cleanup. The final uncertainty check used an offline request, not a response lost after server mutation; that accepted-but-hidden response journey was exercised on the earlier implementation. Browser fixtures do not establish real-provider planning quality, autonomous implementation, exhaustive accessibility or power-loss durability. Owned browser/backend processes were stopped.

Remaining safety boundaries: staging created before its filesystem identity is durably journaled cannot be adopted merely because its Markdown matches. Legacy incomplete operations without pinned root identity remain manual. Filesystem users can still edit or race the backend; these checks are not an OS sandbox or a repository freeze. Publishing/blocked journals are retained rather than evicted to satisfy a quota. Selective regeneration and external research remain outside U4.

Single-ticket assisted creation is unchanged: stage the complete validated payload outside the watched namespace and publish one directory atomically without overwriting an ID. Ten-minute process-local confirmations bind payload hashes and current project mode; restart/expiry requires renewed review. Automatic mode can admit that ticket after explicit creation, with a warning. Approved-only and Paused gates are unchanged. Saved plan/workspace state grants none of those authorities. Pasted upload bytes remain tab-local and must be reattached after reload. Multi-directory publication is not atomic.

#### U4 plan review and traceability

**Planning** remains a response intent, not a toggle or separate planning system. The agent is instructed to preserve unaffected sections and propose a complete Markdown document when requested. **Review plan changes** compares an editable candidate with the current local editor, including unsaved manual edits. Added/removed lines have explicit markers; changed lines appear as removal/addition. Conversational prose is not automatically extracted or applied: edit it or reject and request corrected Markdown.

Accept checks the workspace identity, saved editor version/current revision and local text baseline against a fresh backend read. Any drift rejects application, retaining candidate and both local/saved versions. Reconcile explicitly and start another review; no model patches touch persisted data. A save racing after that read still meets the existing optimistic-concurrency guard. Apply only changes local text; Save appends a revision only for changed Markdown; Approve names the exact saved revision. None starts inference, task generation, publication or execution.

Completed journal records now expose source workspace, proposal set (when known), review/version, plan revision, publication identity, final IDs, dependencies and original published revisions. Tasks links to tickets and lets users inspect the original plan. Ticket details link back to the source workspace and exact historical plan and label later ticket edits separately from original hashes. Existing compact journals remain the authority; no plan copies or ticket Markdown fields are added. Historic records recover a proposal-set ID only from a matching retained review, otherwise show unavailable. Publication identity is never inferred from current ticket contents.

#### U4 verification

- Focused checks: `bun test src/planReview.test.ts src/agentWorkspaceState.test.ts src/batchReview.test.ts server/drafting/agent-workspaces.test.ts server/tickets/batch-publication.test.ts server/drafting/drafting.test.ts server/drafting/task-extraction.test.ts server/assisted-creation.test.ts` passed **76 tests**, zero failures. Coverage includes initial/changed Markdown diffs, stale local/saved baselines, immutable revisions, extraction compatibility, compact/restarted publication provenance, modified and legacy tickets, repository isolation, idempotency and existing crash-recovery barriers.
- Final TypeScript, full ESLint and requested Vite production build passed. The existing large-chunk warning remains.
- Full deterministic `bun test` passed **366 tests**, **21 opt-in skips**, zero failures across 46 files (387 tests), including U1–U3.5 regressions. The first combined quality/test command exceeded its 300-second shell deadline after the build; the standalone full suite then completed in 384 seconds without changing tests or timeouts.
- Actual disposable backend/browser journey used only a deterministic protocol child: Planning intent → initial review/reject/accept → explicit immutable save → continued refinement → editable diff preserving human notes → second save → separate exact approval → Multiple extraction pinned to the saved revision → task editing/review → exact preview → explicitly confirmed batch publication → backlog links and reverse source links. Another browser tab saved a competing plan; stale Apply retained candidate/local/saved text and exposed explicit saved-editor reconciliation.
- Historical-plan inspection retained unsaved edits. Later plan saves marked the original task set stale without regeneration. Editing T001 retained its publication/original hash while displaying its new current revision. A separate no-plan workspace canceled then confirmed single-ticket publication; its legacy ticket had no invented batch history. Backend restarts before and after publication retained plans, approval, review, compact publication identity and ticket edits. Final state: three unapproved tickets, both start gates paused, zero implementation runs, exactly three fixture prompts.
- Plan review, publication history and ticket-source surfaces were visually inspected in Tokyo Night and Light at 1440px and 390px. Mobile ticket hashes initially overflowed; scoped wrapping was fixed and re-driven. No final page-runtime errors were recorded. Owned browser/backend processes stopped; sanitized proof and 12 screenshots remain at `/tmp/omp-u4-browser-0AVHhp/proof/result.json` and its directory.

Harness corrections are recorded in that proof: an overly broad disposable permitted root was correctly denied; an initial fixture launcher selected the harness executable instead of Bun and failed RPC negotiation before any prompt; a nonexistent router import was corrected before the completed journey. No paid inference or native-provider verification ran. Temporary proof needs archiving before cleanup. This does not establish real-model planning quality, exhaustive accessibility or power-loss durability. Reviews conservatively invalidate on any saved editor-version drift. Very large line comparisons fall back to complete removal/addition instead of quadratic work; historical proposal-set identity can remain unavailable.

#### U1.1 / U2 verification

- Strict TypeScript, full ESLint and the requested Vite production build passed. Vite retained its large-chunk warning; no code-splitting change was added.
- Final source-frozen ordinary suite: `bun test` passed **360 tests**, **21 opt-in skips**, zero failures across 43 files. Earlier validation exposed and fixed quadratic credential-URL scanning on maximum-size text, authorization-order handling, and a cross-tab editor-version overwrite. A full run overlapping quality-validator edits was superseded by this source-frozen pass; no checks were weakened.
- Final focused checks passed: 27 workspace/drafting/backend-restart tests; 36 schema/pending-payload/frontend-state tests; and 11 research security/provenance/resource tests. These overlap ordinary-suite coverage, not additional distinct tests.
- Installed OMP **18.18.3** passed three restricted/native synthetic checks with `OMP_BACKLOG_NATIVE_TESTS=1 bun test server/runtime/restricted-native.test.ts server/runtime/rpc-native.test.ts --test-name-pattern 'restricted startup|native_standard_control|native_rpc_synthetic_provider'`. No paid-provider inference ran. The known native cumulative-accounting limitation and its assertions remain unchanged; the previously reported discarded-turn accounting failure was not rerun or weakened.
- Actual Chromium + disposable backend/protocol-child checks exercised lost accepted HTTP response plus receipt outage/reload, exact saved-request retry after composer edits, host-rejected discard without inference, bounded research/missing/external provenance, Auto/Single/Multiple proposal review, explicit regeneration, stale revisions, invalid-output retention, saved human ticket edits, page reload and backend restart. Accepted lost-response recovery kept provider-turn count at one; unaccepted discard started zero turns. Final current-source receipt ordering and strict extraction were re-exercised after integration.
- A competing authenticated editor changed saved title/prompt/plan during a held turn. Recovery retained the original editor baseline; the next local UI save returned a conflict and preserved both local text and the other editor's durable changes. Explicit Load saved editors reconciled them.
- Extraction created zero tickets/runs. Legacy single-ticket confirmation cancellation created nothing; explicit confirmation later published one unapproved Draft while repository/global starts stayed paused and zero implementation runs existed. This smoke used no publication attachments; deterministic assisted-creation tests cover attachment publication.
- Tokyo Night and Light were visually inspected at 1440px desktop and 390px mobile, with no horizontal document overflow. Conversation stayed alongside review on desktop and stacked on mobile. Expected network errors occurred during intentional backend interruption; no unhandled page-runtime error was observed.
- Sanitized browser proof and three retained screenshots: `/tmp/omp-u2-browser-8TTAyw/proof`. Owned browser/backend/native fixture processes stopped; bootstrap/login files removed. An initial smoke launch omitted isolation environment settings and used the default port; it was stopped, and a read-only check found zero runs started during that interval. Subsequent checks used explicit disposable data/auth/port settings.

These are deterministic fixture, native synthetic and browser observations, not real-model planning quality, exhaustive accessibility/feature-map coverage or U3 batch-publication proof. Credential detection deliberately withholds whole matching sources and may reject illustrative examples. Temporary proof needs operator archiving before machine cleanup.

#### U1 verification and remaining limits

- Strict TypeScript, full ESLint and the requested Vite production build passed. Vite retained its large-chunk warnings. The final ordinary suite passed **309 tests**, with **21 opt-in skips**, zero failures across 40 files.
- Focused workspace, drafting, assisted-publication and editor-state checks passed **40 tests** across seven files. Added coverage includes SQLite reopen, actual backend SIGKILL with a surviving protocol child, global reconnect blocking until observed group exit, idempotent Send receipts, partial/failure retention, exact model restoration/replacement, resource limits, immutable plans, approvals, editor conflicts and project/path isolation.
- Installed OMP **18.18.1** restricted-startup and synthetic-transport checks passed **3 tests**: `OMP_BACKLOG_NATIVE_TESTS=1 bun test server/runtime/restricted-native.test.ts server/runtime/rpc-native.test.ts --test-name-pattern 'restricted startup|native_standard_control|native_rpc_synthetic_provider'`. This checks installed startup/transport boundaries, not native-provider planning quality or the full new persistence journey. No paid-provider tests ran. The known off-branch discarded-turn accounting failure remains unresolved and was excluded rather than rerun or weakened.
- A real Chromium browser drove the actual backend with a deterministic drafting protocol child: persisted editor/plan/transcript reload and backend restart; explicit model/thinking selection; reconnect without inference replay; bounded README context; plan approval invalidation; canceled plan/ticket replacement; single-ticket confirmation cancellation; and publication of one exact attachment into an unapproved Draft with both start gates paused and zero implementation runs. Failed/canceled turns retained output and saved human edits after reload.
- Browser checks reproduced and then verified fixes for stale Connect/editor-version adoption, stale archive confirmation and direct legacy-draft mutation of a workspace session. Stale saves/archive returned 409 while preserving local and other-tab text; direct legacy turns returned 404 without changing idle state or messages. Canceling conflict reload retained the recovery control. Selecting an older saved workspace then reloading restored that workspace, not merely the newest conversation.
- Desktop 1440px and mobile 390px surfaces were visually inspected in Tokyo Night and Light. Revision controls and document widths fit after correcting an intrinsic-grid-width overflow. Keyboard save and historical-plan inspection were exercised; historical Markdown was read-only and returning to the current revision retained unsaved plan edits.

These browser checks used synthetic responses, not a real model, and do not establish exhaustive accessibility, provider coverage, structured task extraction or batch-publication recovery. Screenshots were inspected during execution, but their transient `/tmp` proof directory was unavailable after the session runtime restarted; no durable screenshot bundle is claimed.

Workspace metadata, saved editors, research, generated proposal sets and plan revisions use the existing SQLite records table; no schema migration or new service is needed. Browser storage remembers the selected workspace ID and exact pending Send payloads only until authoritative reconciliation. Saved history seeds only the first accepted Send of a fresh native session; later turns supply the current plan/research without retransmitting saved messages. There is no native journal attachment or automatic summarization. Unknown or pending process ownership deliberately blocks new drafting and requires observed exit or operator inspection; archiving does not delete data or free quota. Durable publication attachments and external retrieval remain unavailable.

A subsequent runtime restart preserved the source branch but not its temporary proof directory. Re-exercising `agent-workspaces`, `agent-workspace-restart`, `drafting-api` and `agentWorkspaceState` passed **16 tests** across four files, zero failures. This overlaps the full-suite coverage above; it is not 16 additional distinct tests.

The following receipts describe the earlier single-ticket implementation, not verification of the new U1 persistence paths:

Verification for this addition: full Bun suite passed (70 tests, 628 assertions), changed-file ESLint and strict TypeScript passed. Isolated real-browser/live-provider drafting passed with `openai-codex/gpt-6.1-sol`, thinking `low`, clarification/follow-up, file/skill/text/image context, unsupported-PDF exclusion, editable Markdown/Preview handoff and complete three-attachment creation. Separate protocol-child browser checks covered cancellation, partial output, sanitized provider failure and unsaved navigation; these error fixtures are not live-provider failures. Real OMP executable-discovery positive-control/restricted-startup sentinel check passed without inference; the synthetic uncredentialed restricted profile itself returned a failed metadata snapshot, not provider-success evidence.

Private proof is retained under `/tmp/backlog-agent-smoke-PyWw4u/proof`. Browser smoke kept global scheduling paused and launched zero ticket implementation runs; it does not establish live implementation execution or exhaustive model/provider coverage.

The dedicated drafting-page UI was separately exercised in a real browser using actual Workspace/MarkdownEditor components and styles with an in-memory synthetic API: independent manual drawer and agent page, proposal handoff, retained unsent prompt/pasted file/human review edits across views, canceled overwrite, unresolved-context blocking, disconnect and route-unmount DELETE requests, canceled navigation and publication, and confirmed synthetic publication with the staged attachment. Desktop and 390px mobile surfaces were inspected; no horizontal document overflow was observed. Changed-file ESLint passed. This frontend smoke did not run OMP, validate real backend publication, or prove provider/process behavior; the earlier live-provider evidence above predates this layout change.

## Human-reviewed ticket lifecycle (default)

```text
Create ticket with observable acceptance criteria and references
    ↓
Approve exact requirements revision
    ↓
Scheduler checks project/global permission, dependencies,
available capacity, physical workspace ownership, handoff and Git status
    ↓
OMP receives immutable ticket/attachment snapshot
and reads applicable verification guidance/maps
    ↓
Investigate → implement → drive affected journeys
    └──────────── bounded fix/recheck on actionable failures
    ↓
Submit criterion receipts + optional sanitized artifacts
    ↓
Submit backlog_result → settle → stop owned work
    ↓
Needs review, never automatic Done
    ├─ Human accepts evidence → Done
    └─ Human requests changes + feedback → Ready for another attempt
```

The scheduler selects tickets. Native OMP goal mode continues work within a human-reviewed ticket; autonomous attempts continue only through host prompts (bounded corrections, recovery, one report reminder). There is no additional `/loop` or second scheduler. Global capacity defaults to 1 and accepts 1–4 in Settings. Only independent repositories may run concurrently. Running, stopping and paused owners retain slots; aliases, overlapping paths and shared Git common directories remain mutually exclusive. See [Phase 6 ownership and isolation](phase-6-concurrent-execution.md).

Global Settings offers discovered workspace-default model and thinking choices, with explicit OMP defaults. Metadata discovery uses the restricted drafting profile and submits no prompt or goal; its default model can differ from normal execution configuration. Explicit thinking is checked and verified before a fresh run prompts; existing/resumed session thinking is preserved. Saved tickets can now override these defaults for their next fresh attempt; see below and [execution settings](../README.md#execution-model-and-thinking).

If a saved model is absent from the restricted execution picker, the picker still lists alternatives without changing the saved selection. Normal execution can expose custom models not shown there; it checks the exact model before sending a ticket prompt and never falls back for an explicit selection. If OMP rejects a retired model at launch, the stopped attempt names the model and where to change it. Save the replacement, then explicitly retry.

The v18.13.1 isolation update was checked against the [upstream v18.12.6…v18.13.1 changes](https://github.com/can1357/oh-my-pi/compare/v18.12.6...v18.13.1): discovery registry/root/plugin loaders remain unchanged, extension loading only adds realpath-based deduplication, and startup configuration still honors the restricted profile. Metadata-only discovery on installed v18.13.1 returned 18 models and exact `openai-codex/gpt-6.1-sol` selection with `off`, `low`, `medium`, `high`, `xhigh`, `max`. No provider inference or real ticket execution was exercised.

Verification for execution selectors: focused settings/drafting/runtime tests passed (24 tests, 332 assertions), and changed-code ESLint passed. A real browser rendered the actual Settings UI with synthetic API responses: model/thinking save, incompatible-level reset, discovery failure/explicit retry and mobile save-control reachability were exercised. Dark/Light desktop and 390px mobile were visually inspected, with no horizontal document overflow or recorded browser runtime errors. UI fixture proof is separate from installed-OMP metadata discovery and does not establish provider inference or real ticket execution.

### Ticket model overrides and context compaction

**Next attempt · model & budget** on a saved ticket provides optional private model/thinking/budget overrides. Model discovery requires an explicit action, not merely opening the ticket. Save confirms scope, retains requirements/revision/approval/status, and does not wake scheduling or retry failed work. A Ready ticket still follows its existing scheduling permission. Unsaved selections prevent panel retry and participate in navigation/reload protection. Active/stopping/paused ticket ownership rejects setting changes; stale settings versions/revisions reject saves and start/retry confirmations. Defaults can be restored without installing anything or modifying global OMP config.

Fresh admission snapshots effective model/thinking, token budget and time limit. Pause/resume preserves that snapshot; it does not silently inherit later global increases. Old runs without a configuration snapshot keep legacy fallback behavior. An exhausted Failed run is stopped: choose/save settings, review partial work and reconcile workspace, then explicitly retry into a fresh session. Switching models cannot resume the old exhausted run or erase consumption. Human Done and other gates remain unchanged.

Run details display formatted cumulative consumption/budget and estimated current context/capacity separately, with actual reported model/thinking, timestamps and native automatic-compaction state. Missing telemetry stays unknown. Native `set_auto_compaction` is enabled and confirmed before execution prompts; OMP owns threshold/method selection. The toggle is session-scoped in supported releases, not a global config write. Native compaction lifecycle events and polled state are surfaced without a second host compaction loop. Compaction can consume tokens and never resets the host's cumulative budget; periodic sampling may overshoot the limit. Context/compaction activity is not completion evidence. **Compact now** on a running ticket (not while a question is pending, and only while implementing for autonomous runs) sends OMP's native `compact` command once: OMP pauses the live turn, compacts and continues on its own. Settlement is held during the request; if OMP is idle afterwards without a result, the host sends one continue prompt. It still counts toward the token budget.

Optional-budget blank-to-zero formatting was reproduced by the browser and fixed; clearing now preserves inheritance. Current CLI admission follows the major-version and capability checks above.

Verification: changed-code ESLint and actual-React/synthetic-API UI checks passed. Covered model/thinking/budget selection, canceled save/navigation, stale-save reconciliation, saved choices/reload, cleared-budget inheritance, separate usage meters, simulated compaction/context reduction without cumulative reset and missing legacy telemetry. Dark/Light desktop/mobile were inspected. UI proof is recorded in the design-language entry. Existing blocker-recovery UI was also re-driven at `/tmp/opencode/blocker-recovery-ui-KORDXe`. Backend/API/guard/protocol regression tests were added or extended, not run under lint-only policy. No live ticket/provider/native compaction, strict TypeScript or build was run; metadata discovery success does not verify those journeys.

#### Optional uncapped cumulative tokens

Global Settings → Run limits and ticket Next attempt settings now expose **No cumulative token limit**. Both require explicit save; enabling a global uncapped default also requires a cost-warning confirmation. Defaults are not changed automatically. Tickets distinguish a numeric cap, explicit `null` (uncapped), and omitted budget (inherit workspace); a finite ticket cap overrides a global uncapped default. Time limits remain mandatory. New admission snapshots the resolved mode; existing runs and paused/resumed snapshots keep their limits. Legacy resumes with progress limits preserve those recorded budgets/deadlines rather than adopting a newly uncapped global default.

Uncapped execution omits the native goal's optional `token_budget`, skips only host cumulative-token exhaustion, and keeps accounting, native automatic compaction, finite deadlines, ownership, blockers/errors, pause controls, evidence and human Done gates. Run usage shows the actual total and explicit no-cap warning, without a finite-budget percentage. No automatic retry, budget reset, scope expansion or guarantee of completion is added. Underlying OMP provider/account or separately configured limits can still stop work.

Added/extended regression coverage for `null` validation/persistence, inheritance/finite overrides, native field omission, over-budget accounting, fixed pause/resume limits and deadline shutdown. These tests were not run under lint-only policy. Real-browser synthetic-API coverage exercised global/ticket confirmation cancellation and save/reload, keyboard controls, restored caps, inherited uncapped warnings, unchanged prior run/time/pause settings, and uncapped usage presentation in Dark/Light desktop/mobile. Final proof is recorded in the design-language entry; this is not backend/runtime/provider/native-compaction verification.

Projects support Paused, Approved tickets only and Automatic start permissions. Automatic is standing permission for eligible revisions, not a waiver of dependency, workspace or completion gates. The separate completion policy below determines who may accept Done. Dependencies always require Done.

Markdown and requirement attachments determine the ticket revision. Changing them invalidates approval. A run retains its immutable snapshot, but proof from an older revision cannot accept newly edited requirements.

### Implementation and verification

Fresh configurations default to **Standard OMP**: ordinary native tools implement the ticket directly, with applicable project-local verification skills. Pstack need not be installed. Existing persisted settings without an engineering-mode field retain **OMP + pstack**, preserving the previous workflow rather than silently changing it.

Global **Settings → Engineering Mode** selects Standard OMP or OMP + pstack. Saved ticket **Next attempt · mode, model & budget** offers Inherit global, Standard OMP and OMP + pstack. Admission snapshots the effective choice alongside model/thinking, token cap and time limit. Run details, Usage and ticket execution history display that immutable mode. Changing defaults never changes admitted work. Same-session pause/resume, correction and incomplete-verification recovery retain mode, investigation, cumulative accounting and the original deadline.

Only pstack runs check the actual author RPC session's `get_available_commands` for native `skill:poteto-mode` and `skill:pstack-pi`, and `get_state.dumpTools` for `task`. Missing/disabled capabilities stop before implementation prompts or goals. A fresh pstack author submits `/skill:poteto-mode` once; the host observes its prompt-bound native `custom` / `skill-prompt` record and retains the resolved router path. Same-session continuations recheck availability without routing again. No fallback, plugin installation or global OMP configuration change occurs.

The pstack router selects its installed engineering playbook; author instructions require an explicit `skill://pstack-pi` read. Standard instructions instead prohibit invoking or reading poteto-mode, pstack-pi and their playbooks, including explicit references in ticket text, attachments or other skills. A requirement that actually needs pstack is a mode conflict to report as blocked, not permission to switch. Other project skills remain enabled. This boundary is an author instruction plus conditional native dispatch, not a sandbox preventing an untrusted author from calling its ordinary tools.

Both engineering modes receive the same host authorization/evidence contract and use native compaction. Human review keeps native goal continuation. Autonomous implementation, corrections and recovery use explicit prompts without a native goal. Drafting and restricted acceptance review do not load the engineering router.

A separately operator-reviewed blocker retry still creates a new authorized attempt with fresh checks, not a resumed exhausted session. Its recovery context pins the source run's engineering mode, including legacy pstack, even after global or ticket mode edits and backend restart. It never switches methodology to bypass a capability failure. Autonomous same-attempt recovery/correction never resets consumption or limits. The bounded blocker-repair extension below preserves these rules. Adaptive mode escalation remains out of scope.

Usage presents cumulative accounted tokens, including recorded independent reviewer sessions without double counting. Accounting counts input, output and cache writes, matching OMP's native goal; cache reads are reported separately and excluded. It is not provider billing or a monetary spending cap; missing usage remains unavailable. Enabling pstack does not increase budgets or alter model/thinking overrides. Observed router/playbook reads establish tool activity, not methodology compliance or acceptance.

Agent instructions require reading applicable project verification skills and relevant feature-map entries, then exercising affected entry points independently. One convenient UI route does not prove alternate routes. The host does not independently attest that the agent followed those instructions.

Agents must respect target repository check policy and time/token limits. Missing required setup or tools remain blocked/unverified; no automatic dependency installation, credential invention or weakened acceptance is authorized. Commissioning this app's verification skill does not commission a skill for every registered project.

#### Engineering mode verification, November 6, 2026

- Final focused protocol/API coverage passed **64 tests** across `runtime-integration`, `autonomy-runtime`, `execution`, `settings-api` and `recovery`. Covered capability failures, direct Standard execution with/without pstack, explicit skill references, inheritance/override validation, legacy settings/sessions, pause/resume, correction/recovery, restart, mixed-mode repositories, cumulative exhaustion and host acceptance/publication. A later focused recovery-context check passed **3 tests**; it is overlapping coverage, not three additional distinct tests.
- Installed OMP **18.16.0** discovery/isolation checks passed **5 tests**: `OMP_BACKLOG_NATIVE_TESTS=1 bun test server/runtime/engineering-native.test.ts server/runtime/restricted-native.test.ts`.
- Live-provider checks passed **6 tests** in two invocations: the four paired `server/runtime/engineering-live.test.ts` lifecycles, then Standard with extensions disabled and `server/runtime/concurrency-live.test.ts` mixed-mode overlap. Standard did not record router invocation or pstack reads. The extension-disabled control changed only its disposable author's launch flags, not installed/global configuration.
- Both autonomous greeting runs passed actual host commands, distinct-session restricted acceptance review and guarded local publication, with owned work stopped before Done. Human runs stopped at Needs review. The test independently executed both greeting outputs after each lifecycle.
- Changed-code ESLint and strict `tsc --noEmit` passed. Initial protocol failures were fixture errors: revision-less ticket overwrite, missing permitted scratch root, and survivor processes without author-prompt arguments. Corrected before the passing run. Initial TypeScript fixture literal/optional-field errors were corrected. No production build ran.

Equivalent greeting tickets used `openai-codex/gpt-6.1-sol`, thinking `low`, identical criteria, explicit 600,000 accounted-token caps and four-minute deadlines. These are single observations per mode/policy, not billing totals or guaranteed percentage savings:

| Completion policy | Engineering mode | Accounted author tokens | Accounted reviewer tokens | Accounted total | Outcome |
| --- | --- | ---: | ---: | ---: | --- |
| Human | Standard | 258,181 | Not commissioned | 258,181 | Needs review |
| Human | pstack | 465,641 | Not commissioned | 465,641 | Needs review |
| Autonomous | Standard | 304,582 | 13,996 | 318,578 | Done |
| Autonomous | pstack | 578,964 | 14,174 | 593,138 | Done |

Paired proof: `/tmp/omp-engineering-standard-live-rmhruq/proof.json`, `/tmp/omp-engineering-standard-live-UzW7lF/proof.json`, `/tmp/omp-engineering-pstack-live-NMbytq/proof.json`, `/tmp/omp-engineering-pstack-live-lEA7uI/proof.json`. Both autonomous candidates had the same tree `6ff44c5b9958594be153d55cf8804fd2c4763f36`; their disposable publication commits were `8a52a55370b7fb22aa1f4b47b972a0b2f46e5274` and `936692ea8738cdf49329f0d2e28586aca0ccbf35`.

Extension-disabled Standard proof: `/tmp/omp-engineering-standard-live-hJfaaG/proof.json` (Needs review, 244,339 accounted tokens). Concurrent mixed-mode proof: `/tmp/omp-concurrency-live-jRTJNk/proof.json` (distinct live processes/sessions observed together; both stopped at Needs review with repository-specific evidence). No production-ticket execution, source-repository commit, push, PR, deployment or global OMP change occurred.

These successful greeting samples all exceeded the 100,000-token new-store default in place at the time (now 500,000). They do not establish that default as sufficient for either mode. No cap was automatically raised or reset within a run.

Frontend verification used actual React/styles in isolated Chromium with synthetic APIs, separate from backend/native proof. Settings/ticket mode save/cancel/inheritance, unsaved-navigation/restore, active-owner disabling, legacy labels, immutable history and author/reviewer totals were exercised. Tokyo Night/Light desktop and 390px mobile were inspected without document overflow or recorded runtime errors. Helper contrast measured 6.43:1 dark and 6.04:1 Light. Private UI proof: `/tmp/omp-engineering-ui-mQQjTW/result.json`.

Remaining limits of the Phase 7.1 evidence above include exhaustive feature-map/provider/playbook/theme/accessibility coverage, native-compaction triggers, and live pause/correction/blocker-restart journeys. Those continuation paths have protocol coverage, not live-provider proof. General blocker repair was not part of that checkpoint. Reviewed pstack restart context retains previously observed `skill://poteto-mode/playbooks/*.md` reads; legacy runs without those observations cannot recover an unrecorded selected playbook.


#### Phase 5 verification, November 5, 2026

Baseline was clean `main` at `652d5d746f7c87b395a802dbc35f2c9aee5849f1`. Installed OMP was 18.16.0. Separate installation inspection found enabled `pstack-pi` 0.15.36-pi.1; installed router/adapter bytes matched the local intended fork. Runtime provenance records only OMP's observed invocation path and tool reads, not an invented package revision or adherence claim.

The installed-version audit found and reproduced an existing restricted-startup ancestor-plugin import gap. The private working directory now has its own empty `.omp` namespace anchor as well as `.git`. Real positive/negative executable-import controls passed; reviewer plugin discovery was not enabled.

Executed checks:

- Focused runtime, autonomy, admission, execution-settings, drafting, and API regressions passed **67 tests**, with six opt-in native/live tests skipped in the ordinary run. Exact command files are `runtime-integration`, `autonomy-runtime`, `runtime`, `acceptance`, `execution`, `drafting`, `drafting-api`, `engineering-native`, `engineering-live`, and `restricted-native`, all under `server/` with `.test.ts`.
- `OMP_BACKLOG_NATIVE_TESTS=1 bun test server/runtime/engineering-native.test.ts server/runtime/restricted-native.test.ts` passed all five installed-OMP RPC tests. Controls cover installed/disabled/missing pstack, project-local skill compatibility, native task discovery, and ancestor-plugin import isolation.
- `OMP_BACKLOG_LIVE_TESTS=1 bun test server/runtime/engineering-live.test.ts` passed its bounded real-provider implementation test. It independently executed both CLI outputs after the run, in addition to inspecting author receipts and the stopped Human Needs review state.
- Changed-code ESLint and strict `tsc --noEmit` passed. No production build or new browser/UI check ran. Existing frontend architecture was unchanged.

Real runtime/provider observations used disposable repositories and private data, `openai-codex/gpt-6.1-sol`, thinking low, four-minute per-attempt deadlines, and finite cumulative token caps:

| Journey | Observed playbook read | Final state | Host verification | Fresh restricted acceptance review | Publication |
| --- | --- | --- | --- | --- | --- |
| Human-reviewed greeting fix | Bug fix | Needs review, no owned PID | Not commissioned | Not commissioned | None |
| Autonomous T001 greeting fix | Bug fix | Done, no owned PID | Passed, exit 0 | Pass on exact candidate, distinct session | One guarded local commit |
| Dependent autonomous T002 read-only explanation | Investigation | Done, no owned PID | Passed, exit 0 | Pass on exact candidate, distinct session | Verified no-op, no empty commit |

Human proof is retained at `/tmp/omp-engineering-live-tucYP2/proof.json`. Autonomous proof is `/tmp/backlog-pstack-autonomous-live-8pQ0nH/proof.json`. T002 admission occurred after T001's recorded finish. The disposable completion commit is `0b0255f545b3bdf288a87e8bd79a773dccc79a53`, on candidate tree `9af3890cabba49e65aa8bc4daa9b97515ac484af`; the final worktree was clean. The application repository was not committed, and no push, PR, merge, deployment, installation, or production-ticket execution occurred.

The runtime review passed its implementation/lifecycle slice. The later security/compatibility review passed the corrected private-namespace and exact-version changes. Final test-contract and evidence reviews covered their assigned test/proof scopes. These are complementary scoped judgments, not independent full-generation audits or a claim of model diversity. Parent-executed checks remain separate from those judgments and from author claims.

Earlier experiments caught an incorrect prompt-acknowledgement assumption and native whitespace normalization before delivery. A 120,000-token synthetic attempt reached its existing cumulative accounting limit and stopped; successful later experiments used fresh disposable attempts capped at 600,000. The new-store default is now 500,000 cumulative tokens, including cache accounting. These successful smokes do not establish that the default cap is sufficient for pstack. Review the existing ticket budget explicitly before regular execution; no automatic increase was made. No failed attempt was silently replayed or had its budget reset.

This does not establish every playbook, provider, browser acceptance journey, real native-compaction trigger, live pause/correction/blocker scenario, or exhaustive feature-map coverage. Those continuation and exception paths have protocol coverage, not live-provider proof. The full Bun suite was not rerun for Phase 5. The historical full-suite result below remains separate; this work repaired the invalid execution-settings fixture and removed the incidental pre-multipart Markdown equality assertion from the drafting scheduling test without changing application validation.

### Completion and evidence gates

1. Record checks using `backlog_evidence`, with the exact run revision and criterion.
2. Report `passed`, `failed`, `blocked` or `not_run` honestly. Rechecking the same criterion/feature/entry point/method supersedes its earlier outcome; failures on different journeys remain unresolved.
3. Completion requires reported passing checks for every criterion and no unresolved failed/blocked/not-run checks among those submitted.
4. Submit `backlog_result` with exact revision and criterion-by-criterion evidence.
5. Host waits for settlement and observed owned-child shutdown before Needs review. A command exit, agent yield or success message alone cannot complete a ticket.
6. Human reviews evidence and visual/subjective requirements before Done.

These checks validate submitted coverage and reported outcomes, **not the truth of the reports or exhaustive feature-map coverage**. An agent can still make an unsupported claim; human review remains necessary.

Artifacts support simple png/jpg/txt/json filenames, up to 512 KiB each, 10 MiB per run and 100 receipts. Host records receipt identity/time and artifact bytes/hash, not semantic correctness. Downloads are forced attachments with safe-response headers. There is no automatic proof deletion; retention/deletion policy is separate.

Never submit credentials, cookies, sessions or other secrets as proof. Never upload verification output as requirement attachments: those are inputs, and changing them changes approval/revision. Existing runs without structured receipts remain readable as unverified legacy text evidence.

## Autonomous completion

Explicit project opt-in now extends the same scheduler/native OMP lifecycle; it does not install pstack, add `/loop`, or enable another queue. **Completion** is independent of start permission. Existing projects and runs retain human-reviewed behavior.

### Commissioning and authority

The project header opens a revision-checked completion-policy form. Human review is default. Enabling/recommissioning requires explicit confirmation, Git with a committed attached branch, clean admission, no recorded handoff and no active/paused owner. The form auto-fills a detected check command and its defining file (`GET /api/repos/:id/check-suggestions`: `package.json` scripts, Makefile targets, Cargo, Go, pytest); detection only reads files, and the owner reviews and confirms before saving. An owner-initiated trial (`POST /api/repos/:id/check-trial`) runs the argv once under the workspace operation lock, refuses while a run owns the workspace, kills the process group at the timeout and returns exit code plus a 64 KB output tail; it changes no policy and is not a host receipt. The owner supplies exact command argv (typed as a plain space-separated command, or a JSON array), repository recipe files, command timeout (1–1800 seconds), correction bound (0–2), recovery bound (0–1), and optional exact reviewer model. Recipe file bytes, argv and timeout are hashed at save and checked again at admission and every no-edit phase. Agents cannot rewrite a recipe to make failed verification pass; changed recipe bytes require owner recommissioning.

The standing grant permits only implementation within the ticket, commissioned verification, fresh restricted review, exact local publication and host Done. No push, PR, merge, deployment, dependency installation, generic setup repair or destructive permission is added. Blank reviewer selection snapshots the actual author's model for a separate session; it does not promise cross-family diversity. Author and reviewer sessions, role token totals, current policy revision and ticket revision remain recorded.

### Phases and acceptance

1. Capture a clean baseline (or, for a continued Autonomous Retry, reuse the failed run's baseline after matching its leftover snapshot) and immutable ticket/configuration/policy/workspace snapshot. Each admitted attempt retains its slot and physical workspace ownership across every phase.
2. The author implements from a single prompt with native goal mode disabled, then reports concrete criterion/journey receipts and an exact authored-file manifest. These reports are claims, not independent proof. A complete report whose manifest does not match the live workspace is rejected as a tool error naming the unreported or unchanged paths; the still-running author corrects and resubmits it without consuming a correction. An author that settles without a valid result gets one same-session reminder per attempt to submit or block; if it settles again without one, the run fails.
3. Stop and observe author-child exit. Capture raw file bytes/modes into an exact Git candidate tree through a private index; reject unexpected paths, staging, parent/ref drift and unsupported content.
4. Host runs only the commissioned argv, with a durable owned process-group identity before the command begins. Receipt records actual exit/times, candidate/recipe hashes, bounded sanitized output/hash, truncation and host platform/architecture/Bun version. It proves that command's execution, not exhaustive acceptance or a reproducible dependency image.
   Commission one check script that exits nonzero when any required check fails and prints a concise result for each check (for example lint and focused tests). If acceptance requires showing the old behavior, include an explicit baseline comparison in that script and label its result. A prior trial and author-reported commands are not host-observed acceptance evidence.
5. A fresh read-only reviewer gets current host receipts for the exact candidate and recipe. It can read the candidate diff and source, plus operator-locked verification files that are outside Git; other ignored files are not available. It must inspect the diff and candidate source, bind the verdict to the exact tree/session/revision, and address every criterion. Pass with findings, wrong identity or missing evidence rejects. Insufficient evidence stays Inconclusive, with the missing evidence identified. Findings are limited to defects that break a stated criterion or requirement or cause data loss, crashes or security issues under plausible inputs.
6. Demonstrated check failures or review findings return to the original author session through an explicit correction prompt, within the existing correction limit. The author stops again before fresh host checks and a fresh independent reviewer inspect the resulting candidate. A non-pass host receipt or inconclusive review cannot publish.
   The host carries forward a previously captured file omitted from a correction report only when its bytes and Git mode match the prior candidate. New or newly modified unreported files still block progression.
7. Host records publication intent and the exact commit object before compare-and-swap of the existing local branch. It takes the index lock, preserves foreign staging, disables hooks/signing and verifies parent/tree/workspace before final index synchronization and Done. No changes means a verified no-op Done, never an empty commit.

All roles retain the attempt's original finite deadline and cumulative session-token accounting. Pausing new starts affects admission only. Pause run aborts host/reviewer/author work, waits for owned exit and retains the slot; host-phase resume repeats no-edit verification/review against the same candidate. Saving Human review revokes future privileged phases. No pause can undo an already-published side effect.

### Bounded recovery and exceptions

Autonomous recovery extends the admitted run, not scheduler admission. Human-reviewed projects still stop on blockers and never gain automatic commit authority. Operator-reviewed **Review fix & retry** remains a separate, newly authorized attempt.

| Observed failure | Host decision | Existing allowance |
| --- | --- | --- |
| Incomplete original verification | Preserve the narrow criterion-evidence and no-permission gate. Continue only the original missing checks. | Shared `maxRecoveries`, at most 1 |
| Author-reported engineering blocker | Stop and account the original author, capture its exact candidate, and reproduce the failure with the commissioned recipe. Require a concrete scoped engineering diagnostic before authorizing repair. | Same shared `maxRecoveries`, at most 1 |
| Failed host verification after a complete author report | Retain the actual command receipt and return demonstrated findings to the original author. | Shared `maxCorrections`, at most 2 |
| Restricted reviewer changes required | Retain the independent findings and return them to the original author. | Same shared `maxCorrections`, at most 2 |
| Inconclusive review or unavailable authority | Preserve evidence and require assistance. | No author continuation |
| Explicit temporary failure of a read-only RPC observation | Retry only allowlisted reads with bounded backoff and durable observations. Never replay a provider turn, timeout, transport uncertainty, or mutating command. | Separate observation history, no extra author allowance |

Agent `recoverableCause` and `failureCategory` fields are suggestions, not authority. Credentials, permissions, dependency installation, unclear requirements, destructive or external operations, unavailable infrastructure, exhausted budgets, and ineffective repairs require assistance. A failed commissioned command alone does not prove that source repair is authorized. Unknown or unsupported diagnostics remain blocked.

`Lifecycle.recoveryHistory` retains the original blocker, evidence and agent receipts, source and category, candidate-bound failure fingerprint, candidate-independent diagnostic fingerprint, existing allowance and ordinal, host instructions, dispatch state, observed work, linked host checks and reviews, accounted tokens, elapsed time, and outcome. Reservation and counter consumption persist before author continuation. Duplicate submissions do not authorize another repair. Pausing an authorized repair retains its instructions and allowance. An interrupted initial blocker-reproduction command cannot be resumed automatically. Cancel, reconcile the workspace, and explicitly authorize a reviewed retry instead. Restart preserves uncertain work for reconciliation and never replays a repair.

Repairs retain the original run, immutable revision, author session and session file, engineering mode, deadline, and cumulative author plus reviewer accounting. Admission requires at least 6,144 remaining tokens and the commissioned verifier timeout plus 105 seconds. Active or paused repairs preserve 4,096 tokens and the verifier timeout plus 45 seconds for final checks and review. These are conservative eligibility reserves, not guaranteed completion estimates. No cap increases, session resets, deadline extensions, or exact monetary spending guarantees are added. The author reuses existing investigation and pstack context where selected rather than restarting broad analysis.

Repeated normalized diagnostics stop ineffective repair even when a candidate changes cosmetically. Different failures do not reset the overall bounds. Current author evidence is invalidated before continuation; historical receipts remain inspectable but cannot accept the new candidate. Completion still requires fresh original host checks, a fresh restricted nonauthor review, exact-candidate guarded publication, and observed owned-work shutdown before Done.

Run Evidence and the blocked-ticket panel show recovery history, failure category, original blocker, latest observed action, latest host result, attempt token consumption, and **Recovered / Still blocked / Needs assistance**. Operator-provided recovery notes remain separate and are not overwritten. The board/list assistance filter and explicit workspace reconciliation remain available.

### Phase 7.2 verification

- Complete deterministic suite passed with `bun test`: 287 passed, 11 skipped, zero failures across 34 files. Strict TypeScript (`bun run typecheck`) and full-project ESLint (`bun run lint`) passed. The skips retain existing opt-in provider/native boundaries.
- Disposable process/Git fixtures exercised both engineering modes through host-reproduced blocker repair, original-session continuation, fresh host checks, restricted independent review, one guarded local commit and Done. Negative fixtures covered prerequisites, shared bounds, ineffective repairs, fixed budgets, revoked policy/revision, stale evidence, manual recovery, human completion policy and independent repositories.
- Teardown accounting fixtures observed final author and reviewer usage after cancellation. A restart fixture also restored the persisted dispatched-run snapshot after owned-child cleanup and proved reconciliation did not launch another author. This is a deterministic crash-window simulation, not a backend SIGKILL experiment.
- Real Chromium exercised the actual React run and blocker panels using synthetic intercepted API data. Dark and Light passed at 1,440 and 390 pixels without document overflow. Native Enter/Space disclosure, attempt token display, all recovery outcomes and manual retry cancellation preserved the operator note. Synthetic API screenshots are UI evidence, not backend/provider lifecycle proof.
- Separate source correctness and security reviews passed after fixing diagnostic-scope authorization and final role-accounting defects. Review judgments are distinct from executed checks. No live-provider tests, production build, project commit, PR, push, merge or deployment were performed. The 100,000-token production default is unchanged.

#### Native synthetic-provider recovery

`OMP_BACKLOG_NATIVE_TESTS=1 bun test server/runtime/recovery-native.test.ts` exercises installed `omp`, not a replacement RPC executable. The test reuses the private profile from `server/fixtures/native-provider.ts` (also used by `rpc-native.test.ts`). Each scenario runs in a separate Bun process with allowlisted environment and private HOME/XDG/auth-discovery roots before runtime initialization, so host commands and version checks cannot inherit real provider keys or the operator's auth database.

Only test launch configuration is redirected to the loopback, no-auth `native-proof/synthetic-proof` model. Production scheduler, immutable approval/configuration, workspace ownership, RPC v2 negotiation, native tools/session journals, recovery classification/authorization, host verifier, restricted reviewer and guarded publication execute unchanged. Retries/fallback and unrelated background model features are disabled. Requests and responses have count/time/size bounds; unexpected requests fail. Every observed native model state must retain the loopback endpoint. This is configuration/process isolation, not an OS network or filesystem sandbox.

| Scenario | Required native observation |
| --- | --- |
| `host_failure` | Native `write` creates a real whitespace defect; unchanged host recipe exits nonzero with `label.ts`/AssertionError; one correction resumes the original author; corrected tree gets fresh exit-zero verification, restricted review, one commit and Done. |
| `author_blocker` | Native author executes the failing check and reports a scoped blocker; host independently reproduces it before consuming the shared recovery allowance once. |
| `incomplete_verification` | Correct source but missing criterion receipt; narrow original-session recovery completes actual checks/reporting, without manufacturing a code failure. |
| `nonreproducible` | Claimed source blocker contradicts a passing commissioned host command; assistance, no permission consumed, no reviewer/publication. |
| `reviewer_escalation` | Separate reviewer inspects diff/source then requests unavailable shell access; native denial, absent write sentinel and no publication. |

Continuity assertions inspect native state, real `--resume` arguments, one author journal/inode and correlated original write/check/report exchanges in the resumed model request. Durable observations retain observed → authorized → dispatched → recovered states and unchanged run/revision/mode/deadline/budget/workspace. Reviewer startup must be empty/no goal, then expose exactly `candidate_diff`, `candidate_source`, `backlog_review`; source inspection is correlated to its own tool-call result. A synthetic “pass” alone cannot satisfy host review. Success requires reopening SQLite, restarting the runtime and preserving the same Done record, refs/index and one publication commit without new sessions or requests.

Private proof is retained on success and failure at the printed `/tmp/omp-recovery-native-*/proof.json` paths: selected native events, request metadata/result hashes (not complete provider requests or reasoning), session identities, durable recovery transitions, host receipts, candidate trees, reviewer calls, publication/restart metadata and final records. Fixed synthetic non-reasoning responses contain no provider credentials; string values are redacted before JSON serialization. Event/request streams are also retained incrementally for interrupted workers. An earlier worker deadline attempts shutdown; parent fallback validates communicated PID/start/boot/group identities before stopping only owned groups, including the host verifier. The ownership control checks mismatched identities and truncated records independently. Generated private native-addon caches are removed after shutdown; journals, proof, Git and SQLite remain. Proof directories are disposable; retention is not guaranteed across machine cleanup.

Broader negative controls remain in `autonomous-recovery.test.ts`, `autonomy-runtime.test.ts` and `runtime-integration.test.ts`: credential/permission/dependency assistance, shared recovery exhaustion, ineffective/cosmetic repair, revision/policy revocation, recipe/candidate drift, unknown ownership, pre-authorization failure and publication restart reconciliation. Native tests add only CLI-sensitive source/tool/session/reviewer paths and owned-process cleanup, not a duplicate policy suite.

Evidence tiers are not interchangeable:

- **Protocol fixtures:** deterministic host-policy/process/Git behavior with protocol-speaking child programs.
- **Native synthetic provider:** deterministic injected recovery through actual installed OMP and native tools, without external inference. Successful positive scenarios report **NATIVE_INJECTED_RECOVERY_PASS**; exercised recovery failures report **NATIVE_INJECTED_RECOVERY_FAILED**; environment/native/infrastructure/ownership uncertainty reports **NATIVE_INJECTED_RECOVERY_INCONCLUSIVE**. Expected negative controls report their own pass, not successful recovery.
- **Real-model evaluation:** provider/model quality and naturally occurring failures. **NATURAL_LIVE_RECOVERY_PASS** is reserved for a real-provider run with natural failure and observed recovery. The November 8 CSV result above remains PARTIAL.

P1 fixes the diagnostic `/reserve/` substring collision with “preserve”: budget, deadline and reserve now require word boundaries. Native verifier and author-blocker messages use “preserve internal whitespace,” retaining the original whitespace assertions and recovery outcomes. Failed commands still require authored-path scope, a recognized engineering diagnostic, a complete positive-exit receipt and all existing authority/reserve gates; plain “Expected parseRow to preserve quoted content” is not itself repair authority.

Classifier audit: other unbounded alternatives remain conservative assistance gates, not precise natural-language parsing. Credential stems (`credential`, `api.?key`, `login`, `sign.?in`, `unauthori[sz]ed`), permission terms (`permission`, `forbidden`), installation stems (`install`, `dependency`, `enoent`), requirement terms (`requirements?`), unsafe terms (`unsafe`, `destructive`, `reset`), and infrastructure terms (`network`, `econn`, `enotfound`, `infrastructure`) can also match longer words/identifiers; for example `preset` contains `reset`. Literal phrases can occur within longer prose; wildcard phrases (`acceptance.*unclear`, `delete.*data`, `outside.*scope`, `retry.*exhaust`) can bridge unrelated clauses. This change deliberately does not broaden recovery by relaxing those security/setup/ambiguity denials. Diagnostic normalization/redaction/fingerprinting, scoped local-import/missing-authored-artifact exceptions, runtime host reproduction, repeated-repair limits and original-session admission remain unchanged. The separate native discarded-turn usage assertion remains intact and failing; original-session accounting continuity is not complete lifetime usage proof.

P1 validation on Bun **1.4.4**, OMP **18.18.1**: affected policy/recovery/runtime tests passed **73/73**; native recovery passed **6/6**, including the realistic `preserve` host and author-blocker diagnostics. Fresh proof: `/tmp/omp-recovery-native-host_failure-sX0tr0/proof.json` and `/tmp/omp-recovery-native-author_blocker-kFoBTJ/proof.json` each retain failed exit 1 → corrected exit 0, Done and no cleanup failures; the host-correction proof also records restricted review Pass. RPC/engineering/restricted native checks returned **7 passed, 1 failed**, the unchanged off-branch accounting assertion (expected 146, observed 0). No paid inference ran.

The [commissioning procedure](verification-commissioning.md) was reconciled against both existing skills, all starter maps, helper and host/reviewer contracts. Its browser red/green re-drive remains **blocked** here: Playwright/Chromium prerequisites are unavailable and were not installed. Native verifier sensitivity/restricted review does not substitute for browser commissioning or full-map coverage. [CI tiers and security](ci.md) document ordinary versus native/paid boundaries; GitHub-hosted execution remains unobserved.

Final ordinary P1 suite: **295 passed, 21 opt-in skips, zero failures** across 37 files. Frozen install with lifecycle scripts disabled made no dependency changes; strict TypeScript, full ESLint, requested Vite build and workflow YAML assertions passed. Build retained large-chunk warnings. These local results do not establish GitHub-hosted CI success.

November 8 installed OMP **18.18.1** validation: native recovery suite **6 passed**, focused recovery policy/runtime suites **70 passed**, full ordinary suite **293 passed, 21 skipped, zero failures** across 37 files. Existing RPC/engineering/restricted native suites had **7 passed, 1 failed**: the unchanged discarded-turn 146-token assertion. Strict TypeScript, full ESLint and the explicitly requested Vite build passed; Vite reported large-chunk warnings. No paid live test ran.

Representative final positive proof bundles:

- Host correction: `/tmp/omp-recovery-native-host_failure-pqzn08/proof.json`.
- Reproduced author blocker: `/tmp/omp-recovery-native-author_blocker-sXvsKG/proof.json`.
- Incomplete verification: `/tmp/omp-recovery-native-incomplete_verification-kfLWI2/proof.json`.

Host correction run `676f8b40-c38e-44ae-af9b-e9eba4474645` retained author session `01a1b8fe-3b87-7542-b52c-8f85e8dea26a`; reviewer `01a1b8fe-5ab0-725f-9f32-371fee1bd3cd` was distinct. Failed receipt `26bd070e-ee0d-43e3-be36-0b1fcb920e03` exited 1 on tree `fbe14f55739e5a66ac6fa3e9535f64a72cba5085`; fresh receipt `0656c887-db2a-4127-9fdc-69077ac8b513` exited 0 on corrected tree `23eb2b4d7116ac3ba926ed65fbe1ac26cd5f3fba`. One guarded commit `1366ddcf225e565b0bc448ad85e4dd810c62e219` changed only `label.ts`. SQLite/runtime restart preserved Done, refs/index, fourteen model requests and three native launches (original author, resumed author, reviewer), without another commit. Both other positive scenarios also reached durable Done with exactly one commit.



#### Live recovery fixture and accounting limits

`OMP_BACKLOG_LIVE_TESTS=1 bun test server/runtime/recovery-live.test.ts` prepares a disposable committed TypeScript CSV module, unchanged verification recipe, approved two-criterion ticket and explicit autonomous policy. It uses Standard, `openai-codex/gpt-6.1-sol`, low thinking, one slot, a fixed 500,000-reported-token cap, ten-minute deadline and one correction plus one recovery allowance. CSV acceptance covers delimiters, escaped quotes, LF/CR, whitespace and empty fields. A deliberately failing pre-author baseline is not a failed author attempt. First-attempt success without host-managed repair is PARTIAL; see the latest real-provider validation above.

The known accounting regression remains unresolved: identical known usage totals 146 tokens on the active branch but zero as off-branch discarded-turn usage, including the final RPC sample. It is not a passing accounting test or a release-specific regression. Reported caps are best-effort controls, not guaranteed lifetime token or billing limits.

OMP 19.5.0 recheck (2026-12-11): the unchanged focused native test stopped at its journal-leaf assertion because OMP appended a `session_activation` entry on resume. A separate isolated probe observed both imported journals and reproduced **146 active-branch tokens vs. 0 off-branch tokens**, including the final RPC samples. The loopback endpoint denied all startup discovery requests; no inference ran. The stock test remains failing and was not weakened. Private logs: `~/.local/share/omp-backlog-verification/2026-12-11-123f058/native-accounting.log` and `native-accounting-probe.log`.

Phase 7.3 found that sampled maxima/latest statistics and `get_entries` cannot establish complete consumption: skill-description compression lacks durable token receipts, discarded assistant replacements change IDs, and child observability is not an exhaustive durable ledger. No partial ledger was added. Recovery retains the original session, mode, deadline and reported accounting; compatibility admission does not repair this limitation.



### Publication recovery and workspace limits

After restart, process identity/exit is reconciled before releasing ownership. An already-published commit with the exact durable intent, parent/tree/ref and safe index can be finalized without another commit or author replay. An unpublished intent does not automatically replay a ref mutation. Ref/index/worktree drift, changed policy/recipe, foreign locks or uncertain partial publication require operator assistance; partial work and commits are preserved.

Conservative opt-in limits: 100 changed paths, 128 KiB per changed/recipe text file, 512 KiB aggregate review content; 8 MiB per unchanged tracked file and 64 MiB aggregate tracked snapshot. Sensitive/binary changed files, symlinks/hardlinks/submodules, custom Git filters/working-tree encodings, conflicted/split/flagged indexes, detached/unborn branches and unsupported content fail closed. Host check output is retained to 60 KiB with explicit truncation. Reviewer reads are bounded UTF-8 candidate blobs, not arbitrary filesystem paths or shell commands.

This is **not an OS sandbox or authorship attestation**. Author/check commands run as the backend user. Clean admission, declared paths and exact no-edit hashes cannot identify a simultaneous external edit to the same declared path during authoring. Keep external writers/Git operations idle. Ignored/external state and arbitrary secret disclosure remain outside Git proof; redact recognized patterns but never supply secrets. Host exit-zero and a model pass cannot establish unexercised browser/provider/security behavior.


## Human review and corrective attempts

**Accept evidence → Done:** accepts only the current revision's run evidence. This releases dependency eligibility, not commit/merge/deploy permission or a workspace handoff gate.

**Request changes:** enter specific missing behavior or evidence. Blank feedback cannot be submitted; cancel leaves status unchanged. Confirmation returns the ticket to Ready, retaining the revision's approval. When the open workspace gate was created by that reviewed run (Human review projects only), the gate stays, but only that ticket may start next and its run continues on the uncommitted changes; every other ticket stays blocked until commit/reconcile and Recheck. Moving the ticket back to Draft cancels this. Retry (including Retry with higher budget) on a failed/interrupted ticket whose own run created the gate gets the same exception. Autonomous projects get it too, for Retry only: when an unpublished Autonomous run stops, the host fingerprints the files it left. The retry continues only if HEAD, branch, index and those files are unchanged; it keeps the failed run's original clean baseline, treats the leftovers as the previous candidate (unchanged leftovers carry forward in the manifest), and still requires fresh host verification and independent review of the whole change before publication. Successful publication rechecks the workspace and clears a clean gate. Any drift, a missing snapshot (for example after a backend restart) or partial publication refuses continuation, records why on the gate, and leaves Review & commit or Discard selected. Feedback stays on the reviewed run/revision; later authorized attempts receive it, with older-revision context identified when applicable.

A new attempt still needs safe workspace handoff, execution permission, satisfied dependencies, available capacity and exclusive physical workspace ownership. Status Ready is not a promise of immediate execution.

## Operator reconciliation

Default/exception policy: **operator-controlled reconciliation**, not blanket automatic commits or per-ticket worktrees. Explicit autonomous completion above is the narrow host-publication exception; the confirmed operator commit remains available for other work.

A project-level gate is recorded when initial admission finds Git changes, a stopped run leaves changes, interrupted-run recovery finds changes, or required Git inspection is unavailable. It blocks that project's new starts without consuming every queued ticket as a synthetic blocked run. Other independent projects can still use available capacity.

Home displays a warning. The project page shows the gate, affected files, originating run when available, and recovery instructions.

1. Review evidence, partial work and unrelated edits. Preserve them.
2. Reconcile in your terminal, or choose **Review & commit**: inspect HEAD-to-working-tree diffs/modes, select files, enter a message, review the exact selection, then explicitly Confirm commit. Selected working-tree versions replace any staged versions for those files; unselected staged/unstaged work is preserved. No push/reset/stash/worktree deletion or automatic agent commits. See [operator commit limits](../README.md#operator-controlled-local-commits).
3. Choose **Recheck workspace** and confirm. This performs authenticated, CSRF-protected Git inspection with optional locks disabled.
4. Only a clean observed workspace outside `.omp-backlog/`, with no running/stopping/paused work owning that workspace, can release the current gate. Stale gate IDs, dirty state and unavailable inspection are rejected.
5. Existing project/global permissions, dependencies and retry rules still apply. Clearing the gate may allow eligible queued work to start.

**Done, switching execution modes, and merely becoming clean do not clear a recorded gate.** Previously blocked tickets still require explicit retry. The scheduler checks Git again before each new start.

Git ignore rules still apply: this is not proof about ignored files or a security sandbox. Non-Git projects have no Git handoff/changed-file guarantee. Operator commits remain behind authentication/CSRF, revision-bound review, exclusive workspace-operation/index locks, and no owned run. Successful commit leaves the gate intact and does not wake the scheduler. No reconciliation of this repository or expense-tracker was performed while implementing this action; authorized commit checks use disposable repositories only.

## Blocked, failed, paused and interrupted work

- **Blocked:** submit partial evidence, exact unavailable prerequisite and required unblock action. Host pauses/stops continuation without falsely completing the goal. Preserve work and explicitly retry after resolving the prerequisite; dependents remain ineligible until Done.
- **Failed:** provider/check/execution errors or exhausted time/token budgets require review and explicit action. Limits are not silently increased.
- **Paused:** stops continuation, not side effects. Paused work retains its slot and workspace ownership; resuming preserves session/snapshot even after a capacity reduction. Canceled questions remain unanswered, not consent. Canceling a selected run preserves partial work and requires explicit review before retry.
- **Interrupted:** recovery checks surviving process identity/liveness before releasing ownership. Inspect partial work and explicitly retry; mutating actions are not automatically replayed.

### Reviewed blocker recovery

Open the blocked ticket directly, through board Actions, or by dragging it toward Ready. The latter two routes open the recovery panel without changing queue order/status. Review the prerequisite, agent-suggested fix, attempts, permission/check plan, partial evidence and source run. Optional structured details are agent reports; older runs remain readable and show missing details honestly.

Edit **Recovery instructions** and **Save recovery note**. This saves a bounded, sanitized note on the private source run only; it does not edit requirements, grant approval, wake scheduling or release workspace handoff. Concurrent note changes and revision edits reject stale submissions. Unsaved text participates in ticket navigation/reload protection; an explicit current-note reload supports reconciliation after errors.

Choose **Review fix & retry**, inspect the exact saved instructions and current revision, then confirm **Approve revision & retry**. The host saves the reviewed note and Ready/approval state together. Editing requirements requires saving/reviewing a new note. Generic approval/retry cannot bypass recovery for a Blocked ticket or an edited Draft whose current source run is Blocked. Fresh admission snapshots only the exact-revision reviewed note, source identity, blocker, partial evidence and changed-file summary. It supplies that context separately from human change requests; earlier evidence is not automatically counted as passing.

This addition does not change within-ticket remediation budgets, installation permission, explicit retry policy, dirty-workspace reconciliation or human-only Done. A recovery prompt is not an executable recipe, an authorization override, independent verification or sandboxing.

Verification for this addition: changed-code ESLint passed. Actual React UI with a synthetic API exercised note save/reload, unsaved-close cancellation, retry cancellation, stale-note rejection/current-note reload, confirmation payload and independent panel/Actions/native-drag entry points. Dark/Light at 1440px and 390px were inspected without document/drawer horizontal overflow or recorded browser runtime errors. Final proof: `/tmp/opencode/blocker-recovery-ui-krZoQW`; earlier visually inspected proof: `/tmp/opencode/blocker-recovery-ui-fq6ep5`. Backend/API/persistence and protocol handoff regression tests were added but not run under lint-only policy; no real backend, ticket execution or live provider was exercised by this UI check.

Project/global pause prevents new starts; it does not stop an already active run. Use run pause to interrupt that work. Closing the browser does not stop execution.

## Safety and current limits

- Human-reviewed projects retain human Done. Autonomous projects require commissioned host checks plus exact-candidate independent review and local publication; subjective acceptance without sufficient evidence stops.
- Ticket agents cannot commit. Only explicit autonomous host publication or a confirmed operator commit grants local commit authority. Stash/reset/push/PR/merge/deploy/destructive actions remain separately unauthorized.
- Owner sessions, CSRF, Host/Origin checks and private storage protect dashboard access. OMP author/check processes run with backend OS-user permissions; registered projects are not sandboxes.
- Agent receipts, host execution receipts and independent review judgments have separate provenance. Hashes do not prove semantic correctness or exhaustive coverage.
- Feature maps cover starter paths, not every feature. Each target project needs its own commissioned recipe.

## Verification performed

Implementation verification passed:

- ESLint for changed code; earlier core-slice verification also ran full-project ESLint.
- Focused deterministic suite: **15 tests, 153 assertions**, including evidence/access/integrity, blocked shutdown, feedback handoff and operator reconciliation. These counts describe the recorded implementation check, not a continuously refreshed CI status.
- Isolated browser journeys for login, project registration, ticket creation/approval/invalidation, receipt download, and review feedback through ticket panel, Actions and drag independently.
- Disposable Git/browser/protocol-fixture checks for canceled/dirty/clean rechecks, preserved synthetic output, gate persistence and retained global pause.
- Diff whitespace check; owned-process cleanup completed and private proof survived.

See [commissioning receipts](../.omp/skills/verify-backlog/features/README.md#commissioning-receipts) for paths and scope. Fixture reconciliation preserved generated files outside its disposable repository; no commits, stashes or resets were used, even in fixtures.

**Not established by the earlier execution/review checks:** live OMP ticket implementation, exhaustive feature-map coverage, independently observed agent checks, or permanent correctness after later edits. Those earlier delivery checks did not run strict typecheck or production build. The later optional-drafting addition above did pass strict TypeScript and live-provider drafting; that does not verify implementation execution. Passing a protocol-speaking child is not provider availability proof.

### Autonomous lifecycle verification

Implemented path was exercised with an authenticated disposable instance and deterministic OMP protocol peers, not a real provider. Explicit policy commissioning left start permission unchanged; an approved ticket ran an actual host check, a fresh restricted nonauthor reviewer, exactly one local publication and host Done. The resulting local commit was `6f9fc92c326a71529f402a201a838e55d843f8ff` in the disposable repository only. A dependent permission-blocked ticket stopped with assistance and no publication. Global starts were paused afterward, completion authority was returned to Human review, both runs had no owned PID, and the owned browser/server were stopped.

Focused regression command covered `server/autonomy/autonomy.test.ts`, `server/autonomy/autonomy-runtime.test.ts`, `server/autonomy/autonomy-policy.test.ts`, `server/runtime/transcript.test.ts`, `src/completionPolicy.test.ts` and `src/lifecyclePresentation.test.ts`: **53 passed, 0 failed, 333 assertions**. Coverage includes exact-tree publication/no-op, drift/staging/recipe changes, policy revocation, bounded corrections/recovery, same-author continuation, independent review validation, cumulative role limits, host-phase pause, process-group shutdown and publication crash reconciliation. Full-project ESLint and strict TypeScript passed. No production build ran.

Full Bun suite was **169 passed, 5 failed**; it is not green. Three existing tests (`execution`, `recovery`, `board-api`) supply descriptions rejected by current ticket validation; two assisted-publication assertions compare LF strings against multipart values normalized to CRLF by Bun 1.4.4. The initial run also exposed a real quadratic redaction path on long output; token-boundary matching fixed it without weakening redaction, and the focused regression passed. Restricted fixture launchers explicitly select embedded Bun runtime mode, preserving the audited OMP version gate.

Actual browser checks covered canceled opt-in, committed policy persistence, normal modal dismissal, canceled unsaved-close with retained draft, reachable mobile actions, keyboard evidence expansion, assistance filtering, and cross-tab revocation/stale-form protection. Kanagawa/Light at 1440px and 390px were inspected. Browser-discovered duplicate sibling keys and mobile grid clipping were corrected and rechecked. This is exercised UI/protocol behavior, not live-provider execution, exhaustive accessibility or acceptance coverage.

Original private captures were written under `/tmp/omp-autonomous-browser-5EJXDe/proof`; that scratch path was unavailable after session resumption. Screenshots and observed results remain in the session transcript; no currently retained filesystem artifact or live-provider proof is claimed. No registered project was enabled and no commit was made in this application repository.


## Next adoption stages

1. Broader commissioned verification/environment provenance: current host-command receipts establish actual execution and candidate/recipe identity, not exhaustive coverage or a reproducible dependency image.
2. Broader live-provider coverage beyond the bounded Phase 5 Bug fix and Investigation journeys above, including real pause/correction/blocker and native-compaction scenarios.
3. Full feature-map maintenance, with unverified prerequisites clearly recorded.
4. Opt-in onboarding and proven verification recipes for other registered projects.

Broader playbooks and external automation remain separately scoped. Autonomous completion is implemented only under the explicit local policy above; this guide grants no additional execution or external-write permission.
