import { timingSafeEqual } from 'node:crypto';
import type { Runtime, Store } from '../../shared/contracts';
import { database, digest, runSummaries, subscribe, token } from '../store';
import { batchInactive } from '../tickets/tickets';
import { HttpError, json, string } from './http';
import { requestOrigin, parseRemoteOrigin } from './access';
import type { RouteContext } from '../routes/context';
import { body } from '../routes/context';
import { settingsRoutes } from '../routes/settings';
import { repoRoutes } from '../routes/repos';
import { runRoutes } from '../routes/runs';
import { ticketRoutes } from '../routes/tickets';
import { taskRequestSummaries } from '../drafting/task-requests';

interface Session { id: string; csrf: string; authenticated: number; expires: number }
interface Owner { username: string; hash: string }
const SESSION_AGE = 12 * 60 * 60 * 1000;
// Anonymous sessions only carry a pre-login CSRF token; cap them so unauthenticated polling cannot grow the database.
const MAX_ANONYMOUS_SESSIONS = 1000;
function equal(a: string, b: string): boolean { const left = Buffer.from(a); const right = Buffer.from(b); return left.length === right.length && timingSafeEqual(left, right); }

export { permittedPath } from '../routes/context';

export function createApi(store: Store, runtime: Runtime, remoteOrigin?: string): (request: Request) => Promise<Response> {
  const db = database(store);
  const allowedRemoteOrigin = parseRemoteOrigin(remoteOrigin);
  const inactive = (repoId: string, id: string) => {
    const repo = store.get('repos', repoId);
    return Boolean(repo && batchInactive(store, repo.path, id));
  };
  return async request => {
    try {
      const url = new URL(request.url);
      const host = request.headers.get('host') || url.host;
      if (host !== url.host || url.origin !== requestOrigin(host, allowedRemoteOrigin)) throw new HttpError(403, 'Invalid Host');
      const origin = request.headers.get('origin');
      if (origin !== null && origin !== url.origin) throw new HttpError(403, 'Cross-origin requests are not permitted');
      if (request.headers.get('sec-fetch-site') === 'cross-site') throw new HttpError(403, 'Cross-site requests are not permitted');
      const mutation = !['GET', 'HEAD', 'OPTIONS'].includes(request.method);
      if (mutation && !origin) throw new HttpError(403, 'Mutations require the same-origin Origin header');
      const secureCookie = url.protocol === 'https:' ? '; Secure' : '';
      if (url.pathname === '/api/health' && ['GET', 'HEAD'].includes(request.method)) return json({ status: 'ok', runtime: 'bun', executionEnabled: Boolean(db.query('SELECT id FROM owner WHERE id=1').get()) });
      db.query('DELETE FROM sessions WHERE expires < ?').run(Date.now());
      const rawCookie = request.headers.get('cookie')?.split(';').map(value => value.trim()).find(value => value.startsWith('omp_session='))?.slice(12);
      let session = rawCookie && /^[a-f0-9]{64}$/.test(rawCookie) ? db.query('SELECT * FROM sessions WHERE id=? AND expires>?').get(digest(rawCookie), Date.now()) as Session | null : null;
      if (url.pathname === '/api/session' && request.method === 'GET') {
        let cookie: string | undefined;
        if (!session) { const raw = token(); session = { id: digest(raw), csrf: token(), authenticated: 0, expires: Date.now() + SESSION_AGE }; db.query('INSERT INTO sessions VALUES(?,?,?,?)').run(session.id, session.csrf, 0, session.expires); db.query('DELETE FROM sessions WHERE authenticated=0 AND id NOT IN (SELECT id FROM sessions WHERE authenticated=0 ORDER BY expires DESC LIMIT ?)').run(MAX_ANONYMOUS_SESSIONS); cookie = `omp_session=${raw}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_AGE / 1000}${secureCookie}`; }
        return json({ authenticated: Boolean(session.authenticated), configured: Boolean(db.query('SELECT id FROM owner WHERE id=1').get()), csrf: session.csrf }, 200, cookie ? { 'Set-Cookie': cookie } : undefined);
      }
      if (url.pathname === '/api/login' && request.method === 'POST') {
        const input = await body(request);
        const username = string(input.username, 'username', 100);
        const password = string(input.password, 'password', 1024);
        const owner = db.query('SELECT username,hash FROM owner WHERE id=1').get() as Owner | null;
        if (!owner) throw new HttpError(503, 'Owner is not configured. Run bun server/setup.ts in a terminal.');
        const throttle = db.query('SELECT until_at FROM throttle WHERE id=1').get() as { until_at: number } | null;
        if (throttle && throttle.until_at > Date.now()) return json({ error: 'Too many attempts. Wait before trying again.' }, 429, { 'Retry-After': String(Math.ceil((throttle.until_at - Date.now()) / 1000)) });
        // Count the attempt before the slow hash check so parallel guesses cannot share one failure slot.
        const { failures } = db.query('INSERT INTO throttle VALUES(1,1,0) ON CONFLICT(id) DO UPDATE SET failures=failures+1 RETURNING failures').get() as { failures: number };
        if (failures >= 5) db.query('UPDATE throttle SET until_at=? WHERE id=1').run(Date.now() + Math.min(15 * 60 * 1000, 1000 * 2 ** Math.min(failures - 5, 10)));
        const valid = await Bun.password.verify(password, owner.hash);
        if (!equal(username, owner.username) || !valid) throw new HttpError(401, 'Incorrect username or password');
        db.query('DELETE FROM throttle').run();
        if (session) db.query('DELETE FROM sessions WHERE id=?').run(session.id);
        const raw = token(); const csrf = token();
        db.query('INSERT INTO sessions VALUES(?,?,1,?)').run(digest(raw), csrf, Date.now() + SESSION_AGE);
        return json({ csrf }, 200, { 'Set-Cookie': `omp_session=${raw}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_AGE / 1000}${secureCookie}` });
      }
      if (!session?.authenticated) throw new HttpError(401, 'Authentication required');
      if (mutation && !equal(request.headers.get('x-csrf-token') || '', session.csrf)) throw new HttpError(403, 'Invalid CSRF token; reload the session');
      if (url.pathname === '/api/logout' && request.method === 'POST') { db.query('DELETE FROM sessions WHERE id=?').run(session.id); return json({ ok: true }, 200, { 'Set-Cookie': `omp_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secureCookie}` }); }
      if (url.pathname === '/api/state' && request.method === 'GET') return json({
        repos: store.list('repos'), tickets: store.list('tickets').filter(ticket => !inactive(ticket.repoId, ticket.id)),
        runs: runSummaries(store), settings: store.settings(),
        ...(url.searchParams.get('view') === 'agent' ? { taskRequests: taskRequestSummaries(store) } : {}),
      });
      if (url.pathname === '/api/events' && request.method === 'GET') {
        const currentSession = session;
        let cleanup = () => {};
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            const encoder = new TextEncoder();
            const send = () => controller.enqueue(encoder.encode('event: change\ndata: {}\n\n'));
            const unsubscribe = subscribe(store, send);
            const timer = setInterval(() => {
              if (!db.query('SELECT id FROM sessions WHERE id=? AND expires>?').get(currentSession.id, Date.now())) { cleanup(); controller.close(); return; }
              controller.enqueue(encoder.encode(': heartbeat\n\n'));
            }, 15000);
            cleanup = () => { clearInterval(timer); unsubscribe(); };
            request.signal.addEventListener('abort', () => { cleanup(); try { controller.close(); } catch { /* Already closed. */ } }, { once: true });
            send();
          },
          cancel() { cleanup(); },
        });
        return new Response(stream, { headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' } });
      }
      let segments: string[];
      try { segments = url.pathname.split('/').filter(Boolean).map(decodeURIComponent); } catch { throw new HttpError(400, 'Invalid route encoding'); }
      if (segments.some(part => part.includes('/') || part.includes('\\') || part === '..' || part.includes('\0'))) throw new HttpError(400, 'Unsafe route path');
      const ctx: RouteContext = { store, runtime, request, url, segments, inactive };
      const response = await settingsRoutes(ctx) ?? await repoRoutes(ctx) ?? await ticketRoutes(ctx) ?? await runRoutes(ctx);
      if (response) return response;
      throw new HttpError(404, 'API route not found');
    } catch (error) {
      if (error instanceof HttpError) return json({ error: error.message }, error.status);
      if (error instanceof Error && 'code' in error) { if (error.code === 'ENOENT') return json({ error: 'File or directory not found' }, 404); if (error.code === 'EACCES' || error.code === 'EPERM') return json({ error: 'Filesystem permission denied' }, 403); if (error.code === 'EEXIST') return json({ error: 'File already exists; reload before saving' }, 409); }
      return json({ error: error instanceof Error ? error.message : 'Request failed' }, 400);
    }
  };
}
