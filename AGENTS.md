# OMP Backlog project conventions

## Read first

- `README.md`: setup and operating instructions.
- `docs/current-agent-workflow.md`: implemented execution/review lifecycle and limitations.
- `PLAN.md`: scope, delivered work and remaining gates. Do not describe planned work as implemented.
- `docs/design-language.md`: required reference for frontend changes. Use the project board as the visual baseline; reuse existing Ant Design components, theme tokens, typography, control sizing and responsive patterns.

## Product priorities

- The owner's goal is **hands-off execution on a budget**: tickets run, pass host verification and independent review, and publish without manual steps, on a low-cost model subscription. Weigh every lifecycle design by how many tokens a ticket costs from start to Done.
- Favour **in-session repair**: when the same author could fix a mistake (a wrong file manifest, a missing report), return it to the live session with a bounded limit. End a run only for unattributable, unsafe or exhausted states, and keep paid-for work recoverable instead of revert-and-retry.
- Keep Standard engineering mode the default; compute-heavy methodology such as pstack stays opt-in. Prefer cheap host checks and one strong reviewer to extra model calls.
- Cost savings never relax the safety and acceptance gates below.

## UI consistency

- Preserve the shared full-width workspace, 24px bold page titles and square bordered surfaces. Use Ant Design's default control heights with the selected compact typography: 13px regular-weight control text. Route-action links match. Do not introduce page-specific display typography or a second component system.
- Keep manual ticket creation in its drawer and agent drafting on its separate Discuss / Review ticket page. Visual cleanup must preserve safety explanations, blocking feedback, keyboard access and unsaved-work protection.
- Verify affected surfaces at desktop and mobile widths in a dark theme and Light. Keep `docs/design-language.md` current when intentionally changing shared conventions.

## Tickets and verification skills

- Default ticket format: `id`, `title`, `depends_on` frontmatter; plain description and relevant constraints; `Done when:` with observable results and verification steps. Add sections only when needed.
- Keep project-specific verification skills in the target repository: `.omp/skills/<skill-name>/SKILL.md`, with its feature maps and helpers alongside it. Version them with that project's code; do not install them globally by default.
- Global skills are appropriate for reusable workflows, such as creating or maintaining project verification skills, not project-specific verification recipes.
- Distinguish creation paths from invocation: specify `.omp/skills/<skill-name>/SKILL.md` when asking to create a skill; use `/skill:<skill-name>` in later tickets to reference the discoverable skill. Do not assume the skill exists before commissioning it.
- This dashboard's verification recipe does not verify other registered projects. Commission and verify each target project's own recipe.

## Execution and acceptance

- Ticket creation, project initialization and skill mentions do not authorize execution. When asked to prepare only, do not install dependencies, launch apps, approve tickets, enable scheduling or run agents.
- Keep the existing scheduler. Human-reviewed runs continue within a ticket through native OMP goals; Autonomous runs continue only through host prompts (bounded corrections, recovery, one report reminder). Do not add another loop or scheduler. Global capacity defaults to 1 and permits 1–4 independent repositories. Canonical overlapping workspaces and shared Git common directories remain serialized. Paused/stopping work retains capacity and ownership; uncertain child ownership never releases a slot.
- Approvals bind to exact requirement revisions; edits invalidate approval. Automatic mode grants standing execution permission, not exemption from safety or acceptance gates.
- Completion requires passing criterion reports with no unresolved submitted failed/blocked/not-run checks. Human-reviewed projects settle and stop before Needs review; a human accepts Done. Explicitly opted-in autonomous projects instead require exact-candidate host checks, fresh restricted nonauthor review, guarded local publication and stopped owned work before host Done. Dependencies require Done.
- Request changes requires durable feedback linked to the reviewed run/revision and passed to later authorized attempts. Ready does not bypass scheduling gates.
- Blocked work retains partial evidence and actionable unblock instructions; never falsely complete an unmet goal. Autonomous attempts permit bounded same-session corrections and one shared commissioned recovery for incomplete verification or host-reproduced scoped engineering failures. Recovery retains original session, mode, deadline, cumulative accounting, workspace claim, and fresh verification/review/publication gates. Missing authority, ineffective repairs, and other blocked/failed/interrupted attempts require explicit assistance or reviewed retry, never uncertain mutation replay.

## Evidence and workspace safety

- `backlog_evidence` receipts remain agent claims. Autonomous host-command receipts attest the actual argv/exit/times and pinned candidate/recipe; independent reviews remain model judgments. Storage/artifact hashes alone do not establish execution or correctness. Keep all three provenance classes distinct.
- Store sanitized verification artifacts as private run proof, never requirement attachments that change the approved revision. Never include credentials or sessions.
- Human-reviewed and exceptional handoffs use operator-controlled reconciliation, preserving partial and unrelated edits. Explicit Review & commit selects reviewed working-tree versions and preserves unselected staging. Opted-in autonomous publication requires clean admission, exact authored-path/candidate matching, host verification and independent review; only the host may CAS-publish that tree. Both paths disable hooks/signing/push/reset/stash. Ticket agents still have no commit authority; no per-ticket worktree or shipping grant is implied.
- Dirty Git or unavailable inspection gates new starts for that project. Exception: Request changes or Retry on the Human-reviewed ticket whose run created the gate lets only that ticket continue on the dirty tree; the gate stays for everything else. Retry on an Autonomous ticket whose unpublished run created the gate likewise continues only when HEAD, branch, index and the leftover files still match that run's stop-time snapshot; the attempt keeps the original clean baseline, so host verification and independent review cover the whole change, otherwise continuation is refused and recorded on the gate. Its successful host publication rechecks and clears a clean gate. Done, mode changes and merely becoming clean do not clear a recorded gate; a clean Recheck workspace is required, with no active/paused work owning that workspace. Review & commit runs that recheck automatically after a commit or when its review finds Git clean; otherwise the operator requests it. Other execution gates still apply.
- Outside explicit completion-policy publication or a separately confirmed operator commit, commits require separate authorization. Stash/reset/push/deploy/deletion remain unauthorized merely to advance the queue. Exception: the operator's explicitly confirmed Review & commit **Discard selected** restores only the selected reviewed files to HEAD (deleting selected new files) after saving a private backup; it never resets, stashes or cleans, and the gate still clears only through a recheck.
- Registered projects are not sandboxes: agent processes run with backend OS-user permissions. Skill references never grant credential access or permission to escape project scope.

## Verification and reporting

- Follow repository check policy: lint changed code when available; no build solely for verification unless requested. Add/update tests for behavior changes; run additional checks only as authorized.
- Use project-local verification guidance and drive affected entry points independently. Explicitly distinguish passed, blocked and unverified behavior; do not infer alternate journeys passed.
- Prefer disposable projects, synthetic data and owned-process cleanup for browser/protocol checks. Preserve proof after cleanup; never stop unrelated processes.
- Protocol-fixture success is not real OMP/provider verification. Never claim live-provider or exhaustive feature-map coverage without actually exercising it.
- Remaining adoption priorities: authorized live-provider lifecycle smoke, full feature-map maintenance, then opt-in onboarding with each project's commissioned recipe. Protocol success does not establish those gates; no wholesale pstack import or external shipping automation is implied.
