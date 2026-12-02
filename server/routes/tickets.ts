import { extname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Repo } from '../../shared/contracts';
import { isClaimed } from '../../shared/contracts';
import { runSummaries } from '../store';
import { MAX_ATTACHMENT, MAX_MARKDOWN, readSafe, deleteTickets, reconcileTickets, ticketDirectory, uploadAttachment, validAttachmentName, writeTicket } from '../tickets/tickets';
import { HttpError, json, string } from '../http/http';
import { applyTicketAction } from '../tickets/ticket-actions';
import { ticketPublications } from '../tickets/batch-publication';
import { parseExecutionOverrides } from '../runtime/run-config';
import type { RouteContext } from './context';
import { body, limitedBody } from './context';

/** Repository-scoped ticket CRUD and attachments. Resolves undefined when no route here matches. */
export async function repoTicketRoutes(ctx: RouteContext, repo: Repo): Promise<Response | undefined> {
  const { store, runtime, request, segments, inactive } = ctx;
  if (segments[3] === 'tickets' && segments.length === 4 && request.method === 'GET') return json(store.list('tickets').filter(ticket => ticket.repoId === repo.id && !inactive(repo.id, ticket.id)));
  if (segments[3] === 'tickets' && segments.length === 4 && request.method === 'POST') { const input = await body(request); const ticket = await writeTicket(store, repo, string(input.markdown, 'markdown', MAX_MARKDOWN)); runtime.wake(); return json(ticket, 201); }
  if (segments[3] === 'tickets' && segments[4]) {
    const id = segments[4];
    if (inactive(repo.id, id)) throw new HttpError(404, 'Ticket not found');
    if (segments.length === 5 && request.method === 'GET') {
      // Removed tickets are returned so callers can tell "removed" from "never existed".
      const ticket = store.get('tickets', `${repo.id}/${id}`);
      if (!ticket) throw new HttpError(404, 'Ticket not found');
      return json(ticket);
    }
    if (segments.length === 6 && segments[5] === 'publications' && request.method === 'GET') {
      const ticket = store.get('tickets', `${repo.id}/${id}`);
      if (!ticket || ticket.removed) throw new HttpError(404, 'Ticket not found');
      return json(ticketPublications(store, repo, id));
    }
    if (segments.length === 5 && request.method === 'DELETE') { const input = await body(request); const ids = Array.isArray(input.ids) && input.ids.every(item => typeof item === 'string') ? input.ids as string[] : null; if (!ids) throw new HttpError(400, 'ids must list the confirmed tickets'); const deleted = await deleteTickets(store, repo, id, ids); runtime.wake(); return json({ deleted }); }
    if (segments.length === 5 && request.method === 'PUT') { const input = await body(request); const ticket = await writeTicket(store, repo, string(input.markdown, 'markdown', MAX_MARKDOWN), string(input.revision, 'revision', 64), id); runtime.wake(); return json(ticket); }
    if (segments[5] === 'attachments' && segments.length === 6 && request.method === 'POST') {
      if (!request.headers.get('content-type')?.startsWith('multipart/form-data')) throw new HttpError(415, 'Use multipart form data');
      const bytes = await limitedBody(request, MAX_ATTACHMENT + 65536);
      const form = await new Response(bytes, { headers: { 'Content-Type': request.headers.get('content-type')! } }).formData();
      const file = form.get('file');
      if (!(file instanceof File)) throw new HttpError(400, 'Select a file');
      const ticket = await uploadAttachment(store, repo, id, file.name, new Uint8Array(await file.arrayBuffer()), string(form.get('revision'), 'revision', 64)); runtime.wake(); return json(ticket, 201);
    }
    if (segments[5] === 'attachments' && segments[6] && segments.length === 7 && request.method === 'GET') {
      const name = segments[6]; if (!validAttachmentName(name)) throw new HttpError(400, 'Invalid attachment');
      const path = join(await ticketDirectory(repo, id), 'attachments', name);
      const bytes = await readSafe(repo.path, path, MAX_ATTACHMENT);
      const images: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };
      const imageType = images[extname(name).toLowerCase()];
      return new Response(Buffer.from(bytes), { headers: { 'Content-Type': imageType || 'application/octet-stream', 'Content-Disposition': `${imageType ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(name)}`, 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox", 'Cache-Control': 'no-store' } });
    }
  }
  return undefined;
}

/** Ticket execution overrides and lifecycle actions. Resolves undefined when no route here matches. */
export async function ticketRoutes(ctx: RouteContext): Promise<Response | undefined> {
  const { store, runtime, request, segments, inactive } = ctx;
  if (segments[1] === 'tickets' && segments.length === 5 && segments[4] === 'execution' && request.method === 'PATCH') {
    const input = await body(request); await reconcileTickets(store, true);
    const ticket = store.get('tickets', `${segments[2]}/${segments[3]}`);
    if (!ticket || ticket.removed || inactive(ticket.repoId, ticket.id)) throw new HttpError(404, 'Ticket not found');
    if (input.revision !== ticket.revision || input.version !== (ticket.executionVersion ?? null)) throw new HttpError(409, 'Ticket or execution settings changed; reload and review');
    if (isClaimed(ticket.status) || runSummaries(store).some(run => run.repoId === ticket.repoId && run.ticketId === ticket.id && isClaimed(run.status))) throw new HttpError(409, 'Finish owned work before changing settings for the next attempt');
    const execution = parseExecutionOverrides(input.execution);
    const updated = { ...ticket, execution, executionVersion: randomUUID() };
    store.save('tickets', updated); return json(updated);
  }
  if (segments[1] === 'tickets' && segments.length === 5 && segments[4] === 'action' && request.method === 'POST') {
    const input = await body(request); await reconcileTickets(store, true);
    const ticket = store.get('tickets', `${segments[2]}/${segments[3]}`);
    if (!ticket || ticket.removed || inactive(ticket.repoId, ticket.id)) throw new HttpError(404, 'Ticket not found');
    if (input.revision !== ticket.revision) throw new HttpError(409, 'Requirements changed; review the current revision first');
    const updated = applyTicketAction(store, ticket, input); runtime.wake(); return json(updated);
  }
  return undefined;
}
