# Agent-first V2 plan

**Proposed. Not implemented.** V2 replaces the backlog-board point of view with a coding-agent workspace. Tickets remain the durable units of work; automatic execution is a requirement, not a later enhancement. V1 stays available throughout rollout.

**Target journey:** Select a project → describe the work → **Delegate task** → Backlog creates tickets and the existing scheduler runs eligible work. On a project already configured for Automatic execution and Autonomous completion, a clear, verifiable request can reach Done with no further clicks. When something needs you, the task row says what and takes you to the decision.

## Workspace

- **One task list.** Show project, ticket ID, title, exact existing status, and the next action or known reason for waiting. Put **Needs you** first: open questions, failed checks, blockers, and review. Keep Done accessible without filling the default view. “Preparing” and clarification belong to the request before tickets exist; neither is a new ticket status.
- **One composer.** Show the destination project and its execution permission before submission. No manual ticket form in V2. Default to one ticket; split only into separately implementable and verifiable outcomes, with dependencies where required. Ask essential questions inline before publishing. Ordinary chat and planning do not create tickets or grant execution permission.
- **One task pane.** Show the next action or result first, then live activity, changes, and checks without leaving the workspace. Keep full requirements, transcript, evidence, and usage available on demand. Preserve controls for answering the agent, pausing/resuming, retrying, reviewing, and reconciling. Destructive Git actions keep their existing review and confirmation. Use the existing theme, controls, and status labels; on mobile, show the list or selected task with a clear way back.
- **Classic / Agent switch.** Keep Classic as the default initially. Store the preferred landing view in this browser; use URLs for selected work and preserve existing deep links. Switching is navigation only: no execution changes, new ticket or run, loss of unsaved work, or restart. The same ticket and active run are visible in both views.

## Execution and completion

| Project execution permission | What one V2 submission does |
| --- | --- |
| Automatic | An explicit **Delegate task** request generates and saves tickets. Eligible tickets can start under the existing standing permission without per-ticket approval. |
| Approved tickets only | **Prepare task** saves held Drafts. Approve the exact revision before the scheduler can start it. |
| Paused | **Prepare task** saves held Drafts. No new runs while paused. Changing the mode alone does not release these holds. |

The backend records the submission intent and authority, checks them again before publication activation, and leaves work held or safely blocked if authority changes. A reply, a model decision, a V1/V2 switch, or a later mode upgrade never grants missing permission to an earlier request. The scheduler still owns global/project pauses, dependency ordering, capacity, workspace ownership, Git handoff, and admission. Dependents still wait for Done.

**Completion remains separate.** Human review stops at Needs review. Opted-in Autonomous completion requires passing host checks and an independent review on the exact candidate before guarded local publication and Done. On inconclusive or failed verification, show the decision or unblock action and retained evidence rather than marking Done. No push, deploy, or new commit authority.

## Implementation order and module seams

1. **Add the V2 route and switch.** Keep the Agent workspace in `src/features/agent-workspace/`, beside Classic, not as a branch through every block of `Workspace.tsx`. Reuse the authenticated app shell, live snapshot, and event stream. The route is the seam between the two presentations. Neither owns ticket state or starts work.
2. **Build the list and task pane against existing records.** Share run transcript, controls, review, and evidence modules where both views need them. Extract reusable content from route wrappers only when a second caller needs it. Keep evidence classes distinct: agent claim, host check, independent review, and local publication. Reuse existing ticket and run actions; don't reimplement status transitions in V2.
3. **Add explicit request intake.** Give the drafting module a small interface: submit a project-scoped request with pinned input and an idempotency key; read its outcome (progress, clarification, saved IDs, or actionable failure). Reuse context preparation, extraction validation, and the journaled ticket publisher. V2 should not require a preliminary assistant response; V1 keeps its response-bound path and holds. Keep generation origin separate from execution authority, and record any release together with successful activation so the scheduler cannot see a partially published or unauthorized batch. Lost responses reconcile the same operation; reload or restart never duplicates tickets or silently replays interrupted inference. Preserve existing safe journal recovery.
4. **Keep Classic during real use.** No second datastore, scheduler, runner, or ticket lifecycle. No migration of existing ticket files. No new dependencies, parallel worktrees, PR automation, or settings rewrite. Keep Classic's manual create/import, board, and drag features until V2 meets the rollout checks. Retire unused UI in a separate decision, not as part of enabling V2.

## Done when

- In a disposable project already set to Automatic + Autonomous, one explicit submission creates real tickets, the existing scheduler runs them, and a passing host check plus independent review reaches Done without a manual approval step. Use protocol checks first; run a live-provider smoke only with separate authorization and report it separately.
- Approved-only, Paused, global pause, an unmet dependency, a dirty workspace, and permission changes during generation cannot start unauthorized work. Ordinary chat creates zero tickets. A question creates none until resolved, and failed verification stays actionable with partial work and evidence intact. Human-reviewed work still stops at Needs review.
- Double submit, a lost response, reload and restart do not create duplicate tickets or runs. Switching views during an active run preserves its ID, progress, and all ticket state; existing V1 deep links and unsaved-work guards still work.
- In a real browser at desktop and mobile widths, in Light and a dark theme, read the next action directly in the list and reach the result or blocker with one row selection. Verify keyboard navigation and visible failure/recovery actions. Use V2 on three ordinary tickets before making it the default; track hands-on steps and whether any required action sent you back to Classic.

References: [V2 workflow research](agent-first-v2-research.md), [current workflow](current-agent-workflow.md), [workspace design language](design-language.md), [existing implementation plan](../PLAN.md).
