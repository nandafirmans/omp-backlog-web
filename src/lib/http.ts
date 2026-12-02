/** Sends one same-origin API request and resolves with its JSON body; failures throw `Error & { status }`. */
export type RequestApi = <T>(path: string, init?: RequestInit) => Promise<T>;

export const jsonRequest = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) });

/** One API request. Writes carry the session's CSRF token; a 401 calls `onUnauthorized` before throwing. */
export async function sendRequest<T>(path: string, init: RequestInit | undefined, csrf: string, onUnauthorized: () => void): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.body && !(init.body instanceof FormData)) headers.set('Content-Type', 'application/json');
  if (init?.method && !['GET', 'HEAD'].includes(init.method)) headers.set('X-CSRF-Token', csrf);
  const response = await fetch(path, { ...init, headers, credentials: 'same-origin' });
  let result: unknown;
  // Proxy or crash pages are not JSON; keep the status (and 401 logout) instead of a parse error.
  try { result = await response.json(); } catch { if (response.ok) throw new Error(`Malformed response (${response.status})`); }
  if (!response.ok) {
    if (response.status === 401) onUnauthorized();
    const message = typeof result === 'object' && result !== null && 'error' in result ? String(result.error) : `Request failed (${response.status})`;
    throw Object.assign(new Error(message), { status: response.status });
  }
  return result as T;
}

/** Runs one operator write with the workspace's shared busy and notice handling; resolves false when it failed. */
export type Execute = (notice: string, work: () => Promise<void>) => Promise<boolean>;
