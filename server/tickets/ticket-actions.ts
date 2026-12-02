import type { Store, Ticket } from '../../shared/contracts';
import { HttpError, string } from '../http/http';
import { reviewRecovery } from '../runtime/recovery';

/**
 * Apply an operator board action (approve, unapprove, retry, recover, done, changes, reorder) to a current, active ticket.
 * Checks and every ticket/run/repository write run in one transaction: a refused action changes nothing.
 * Callers have already matched `input.revision` and must wake the runtime afterwards.
 */
export function applyTicketAction(store: Store, ticket: Ticket, input: Record<string, unknown>): Ticket {
  return store.transaction(() => {
    const action = string(input.action, 'action', 20);
    if (['approve', 'retry', 'recover', 'changes'].includes(action) && (input.executionVersion ?? null) !== (ticket.executionVersion ?? null)) throw new HttpError(409, 'Ticket execution settings changed; review the model and budget before queuing work');
    if ((action === 'reorder' || input.order !== undefined) && (typeof input.order !== 'number' || !Number.isFinite(input.order))) throw new HttpError(400, 'Invalid order');
    if (['approve', 'retry'].includes(action) && ['blocked', 'draft'].includes(ticket.status) && ticket.runId && store.get('runs', ticket.runId)?.status === 'blocked') throw new HttpError(409, 'Review recovery instructions on the blocked ticket before retrying');
    if (action === 'approve') {
      if (ticket.error) throw new HttpError(400, ticket.error);
      if (['running', 'stopping', 'paused', 'needs_review', 'done', 'interrupted', 'failed', 'blocked'].includes(ticket.status)) throw new HttpError(409, 'Use the appropriate review, retry, or run control action');
      ticket.approvedRevision = ticket.revision; ticket.status = 'ready';
    } else if (action === 'recover') {
      if (ticket.error) throw new HttpError(400, ticket.error);
      store.save('runs', reviewRecovery(store, ticket, input));
      ticket.approvedRevision = ticket.revision; ticket.status = 'ready';
    } else if (action === 'retry') {
      if (ticket.status === 'blocked') throw new HttpError(409, 'Review recovery instructions on the blocked ticket before retrying');
      if (!['failed', 'interrupted', 'draft'].includes(ticket.status)) throw new HttpError(409, 'This ticket cannot be retried');
      if (ticket.error) throw new HttpError(400, ticket.error);
      ticket.approvedRevision = ticket.revision; ticket.status = 'ready';
      // The gate holds this ticket's own partial work; let only its retry build on it.
      const repo = store.get('repos', ticket.repoId);
      if (repo?.handoff?.files.length && ticket.runId && repo.handoff.runId === ticket.runId) store.save('repos', { ...repo, handoff: { ...repo.handoff, continueTicketId: ticket.id } });
    } else if (action === 'done' || action === 'changes') {
      const run = ticket.runId ? store.get('runs', ticket.runId) : undefined;
      if (ticket.status !== 'needs_review' || !run || run.revision !== ticket.revision) throw new HttpError(409, 'Only evidence for this revision may be reviewed');
      if (run.lifecycle && !['assistance', 'complete'].includes(run.lifecycle.phase)) throw new HttpError(409, 'Autonomous lifecycle still owns this candidate; pause or disable completion authority before operator review');
      if (action === 'done') {
        if (!run.evidence.length) throw new HttpError(409, 'Review requires recorded acceptance evidence');
        ticket.status = 'done'; run.status = 'done';
      } else {
        const feedback = string(input.feedback, 'review feedback', 4000).trim();
        if (!feedback) throw new HttpError(400, 'Describe the required changes before queuing another attempt');
        run.reviewFeedback = { message: feedback, recorded: Date.now() };
        ticket.status = 'ready'; ticket.approvedRevision = ticket.revision;
        const repo = store.get('repos', ticket.repoId);
        if (repo?.handoff?.files.length && repo.handoff.runId === run.id && repo.completion?.mode !== 'autonomous') store.save('repos', { ...repo, handoff: { ...repo.handoff, continueTicketId: ticket.id } });
      }
      store.save('runs', run);
    } else if (action === 'unapprove') {
      if (ticket.status !== 'ready') throw new HttpError(409, 'Only Ready tickets can move back to Draft');
      // Hold too: Automatic mode would otherwise start a Draft without approval.
      ticket.status = 'draft'; ticket.approvedRevision = null; ticket.creationHold = true;
      const repo = store.get('repos', ticket.repoId);
      if (repo?.handoff?.continueTicketId === ticket.id) store.save('repos', { ...repo, handoff: { ...repo.handoff, continueTicketId: undefined } });
    } else if (action !== 'reorder') throw new HttpError(400, 'Unknown ticket action');
    if (action === 'approve' || action === 'retry') delete ticket.creationHold;
    if (typeof input.order === 'number') ticket.order = input.order;
    store.save('tickets', ticket);
    return ticket;
  });
}
