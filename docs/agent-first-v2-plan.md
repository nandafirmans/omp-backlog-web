# Agent-first V2 plan

**Implemented as an opt-in workspace.** Classic remains the default for new browsers. Protocol fixtures do not establish live-provider reliability or satisfy the real-use rollout gate.

**Target journey:** Select a project → describe the work → **Delegate task** → Backlog creates tickets and the existing scheduler runs eligible work. On a project already configured for Automatic execution and Autonomous completion, a clear, verifiable request can reach Done with no further clicks. When something needs you, the task row says what and takes you to the decision.

## Workspace

- **One task list.** Show project, ticket ID, title, exact existing status, and the next action or known reason for waiting. Put **Needs you** first: open questions, failed checks, blockers, and review. Keep Done accessible without filling the default view. “Preparing” and clarification belong to the request before tickets exist; neither is a new ticket status.
- **One composer, submission only.** Show the destination project and its execution permission before submission. No manual ticket form and no free chat in V2: discussion and planning stay on V1's Discuss / Review ticket page, so ordinary chat cannot create tickets or grant execution permission. Default to one ticket; split only into separately implementable and verifiable outcomes, with dependencies where required. Ask essential questions inline before publishing.
- **Needs you maps to existing state only.** Agent question = pending run dialog; failed check = failed/blocked run with its recorded failure; blocker = unmet dependency, project/global pause, workspace gate or creation hold; review = `needs_review`. Request-level Preparing, Clarification and Failed come from the request record below. V2 adds no ticket or run status.
- **One task pane.** Show the next action or result first, then live activity, changes, and checks without leaving the workspace. Keep full requirements, transcript, evidence, and usage available on demand. Preserve controls for answering the agent, pausing/resuming, retrying, reviewing, and reconciling. Destructive Git actions keep their existing review and confirmation. Use the existing theme, controls, and status labels; on mobile, show the list or selected task with a clear way back.
- **Classic / Agent switch.** Keep Classic as the default initially. Store the preferred landing view in this browser; use URLs for selected work and preserve existing deep links. Switching is navigation only: no execution changes, new ticket or run, loss of unsaved work, or restart. The same ticket and active run are visible in both views.

## Execution and completion

| Project execution permission | What one V2 submission does |
| --- | --- |
| Automatic | An explicit **Delegate task** request generates and saves tickets. Eligible tickets can start under the existing standing permission without per-ticket approval. |
| Approved tickets only | **Prepare task** saves held Drafts. Approve the exact revision before the scheduler can start it. |
| Paused | **Prepare task** saves held Drafts. No new runs while paused. Changing the mode alone does not release these holds. |

Only a **Delegate task** publication with uninterrupted Automatic permission can release generated work. Classic's response-bound creation and Prepare requests publish held drafts.

The backend records the submission intent and the project mode at submission, checks both again before publication activation (reusing the existing project-mode-changed check), and **publishes held** if authority was lost or changed, rather than discarding generated tickets. Held work is released only by approving the exact revision. A reply, a model decision, a V1/V2 switch, or a later mode upgrade never grants missing permission to an earlier request. The scheduler still owns global/project pauses, dependency ordering, capacity, workspace ownership, Git handoff, and admission. Dependents still wait for Done.

**Completion remains separate.** Human review stops at Needs review. Opted-in Autonomous completion requires passing host checks and an independent review on the exact candidate before guarded local publication and Done. On inconclusive or failed verification, show the decision or unblock action and retained evidence rather than marking Done. No push, deploy, or new commit authority.

## Implementation order and module seams

0. **Spike intake at protocol level first.** Before UI, prove step 3's request record, generalized publication operation and Delegate release against the fixture provider. Its constraints shape steps 1–2; it ships behind the V2 route only.
1. **Add the V2 route and switch.** Add `/agent`, `/agent/:repoId` and `/agent/:repoId/tickets/:ticketId` to the route list in `src/main.tsx`; `src/app/App.tsx` (which already derives the view from the path) selects the presentation. Keep the Agent workspace in `src/features/agent-workspace/`, beside Classic, not as branches through `App.tsx` or `Workspace.tsx`. Reuse the authenticated app shell, live snapshot, and event stream. The route is the seam between the two presentations. Neither owns ticket state or starts work.
2. **Build the list and task pane against existing records.** Share run transcript, controls, review, and evidence modules where both views need them. Extract reusable content from route wrappers only when a second caller needs it. Keep evidence classes distinct: agent claim, host check, independent review, and local publication. Reuse existing ticket and run actions; don't reimplement status transitions in V2.
3. **Add explicit request intake.** Give the drafting module a small interface: submit a project-scoped request with pinned input and an idempotency key; read its outcome (progress, clarification, saved IDs, or actionable failure). Reuse context preparation and extraction validation. V2 should not require a preliminary assistant response; V1 keeps its response-bound path and holds.
   - **Request record.** A new record kind in the existing store (not a second datastore): `preparing → clarification → preparing → publishing → published`, or `failed` with a reason and retry action. Clarification has no expiry; authority is rechecked when generation resumes and again at activation.
   - **Publisher change, not pure reuse.** Batch operations today require `workspaceId`, `reviewId`, `reviewVersion`, `proposalSetId` and `sourcePlanRevisionId`, all in the payload hash. Add a `request` origin carrying the request ID, intent and recorded mode instead, and include them in the hash. A prepared operation's 10-minute expiry starts only once generation finishes, never during clarification.
   - **Idempotency.** Key scope is project + key, kept for the request's lifetime. Same key and same payload returns the existing request; same key with a different payload is a 409.
   - **Interruption.** A restart during inference marks the request `failed` (interrupted) with a Retry that starts a new generation under a new attempt; it never resumes or replays the interrupted call. A restart during publication follows existing journal recovery.
   - **Token budget.** One extraction call per submission, at most two clarification rounds before failing with "add detail in Discuss", no preliminary response turn. Report per-request tokens next to run usage. Keep generation origin separate from execution authority, and record any release together with successful activation so the scheduler cannot see a partially published or unauthorized batch. Lost responses reconcile the same operation; reload or restart never duplicates tickets or silently replays interrupted inference. Preserve existing safe journal recovery.
4. **Keep Classic during real use.** No second datastore, scheduler, runner, or ticket lifecycle. No migration of existing ticket files. No new dependencies, parallel worktrees, PR automation, or settings rewrite. Keep Classic's manual create/import, board, and drag features until V2 meets the rollout checks. Retire unused UI in a separate decision, not as part of enabling V2.

## Done when

- In a disposable project already set to Automatic + Autonomous, one explicit submission creates real tickets, the existing scheduler runs them, and a passing host check plus independent review reaches Done without a manual approval step. Use protocol checks first; run a live-provider smoke only with separate authorization and report it separately.
- Approved-only, Paused, global pause, an unmet dependency, a dirty workspace, and permission changes during generation cannot start unauthorized work. Ordinary chat creates zero tickets. A question creates none until resolved, and failed verification stays actionable with partial work and evidence intact. Human-reviewed work still stops at Needs review.
- V1 agent-created batches are still held in Automatic mode; only Delegate publications are released, and a Delegate request whose project left Automatic before activation publishes held.
- Double submit, a lost response, reload and restart do not create duplicate tickets or runs; a reused key with a different payload is refused. Switching views during an active run preserves its ID, progress, and all ticket state; existing V1 deep links and unsaved-work guards still work.
- In a real browser at desktop and mobile widths, in Light and a dark theme, read the next action directly in the list and reach the result or blocker with one row selection. Verify keyboard navigation and visible failure/recovery actions. Use V2 on three ordinary tickets before making it the default; track hands-on steps and whether any required action sent you back to Classic.

References: [V2 workflow research](agent-first-v2-research.md), [current workflow](current-agent-workflow.md), [workspace design language](design-language.md), [existing implementation plan](../PLAN.md).
