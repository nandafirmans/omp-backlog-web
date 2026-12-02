import { reconcileTickets } from '../tickets/tickets';
import { HttpError, json } from '../http/http';
import { proofDownload } from '../runtime/evidence';
import { saveRecoveryNote } from '../runtime/recovery';
import type { RouteContext } from './context';
import { body } from './context';

/** Run detail, proof download, recovery notes and run controls. Resolves undefined when no route here matches. */
export async function runRoutes(ctx: RouteContext): Promise<Response | undefined> {
  const { store, runtime, request, segments, inactive } = ctx;
  if (segments[1] === 'runs' && segments[2]) {
    const run = store.get('runs', segments[2]); if (!run) throw new HttpError(404, 'Run not found');
    if (segments.length === 3 && request.method === 'GET') return json(run);
    if (segments.length === 5 && segments[3] === 'proof' && request.method === 'GET') return await proofDownload(store, run, segments[4]!);
    if (segments.length === 4 && request.method === 'POST') {
      const input = await body(request);
      if (segments[3] === 'recovery') {
        await reconcileTickets(store, true);
        const ticket = store.get('tickets', `${run.repoId}/${run.ticketId}`);
        if (!ticket || ticket.removed || inactive(ticket.repoId, ticket.id)) throw new HttpError(404, 'Ticket not found');
        return json(saveRecoveryNote(store, ticket, run.id, input));
      }
      if (segments[3] === 'control') { if (input.action !== 'pause' && input.action !== 'resume' && input.action !== 'cancel' && input.action !== 'compact') throw new HttpError(400, 'Invalid run control'); await runtime.control(run.id, input.action); return json(store.get('runs', run.id)); }
      if (segments[3] === 'answer') { await runtime.answer(run.id, input); return json({ ok: true }); }
    }
  }
  return undefined;
}
