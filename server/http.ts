/** An error whose status and message are safe to send to the client. */
export class HttpError extends Error { constructor(public status: number, message: string) { super(message); } }

/** Uncached JSON response with sniffing disabled. */
export function json(body: unknown, status = 200, headers?: HeadersInit): Response {
  const responseHeaders = new Headers(headers);
  responseHeaders.set('Content-Type', 'application/json; charset=utf-8');
  responseHeaders.set('Cache-Control', 'no-store');
  responseHeaders.set('X-Content-Type-Options', 'nosniff');
  return new Response(JSON.stringify(body), { status, headers: responseHeaders });
}
