import { auth } from '../auth.ts';

/**
 * A session cookie whose session is gone (signed out elsewhere, expired, or a
 * sign-out whose response the browser never applied because the page moved on)
 * must not ride along into a sign-in. better-auth's anonymous plugin looks the
 * cookie's session up after every `/sign-in/*` and `/sign-up/*`, finds
 * nothing, and expires the session cookie in the same response that sets the
 * new one, so the person lands back on the sign-in page, signed out.
 *
 * Only a dead session is dropped: a live anonymous session has to reach those
 * endpoints intact, since it is what links the anonymous account to the new
 * sign-in.
 */
const SESSION_PATH = /^\/api\/auth\/(sign-in|sign-up)\//;
const AUTH_COOKIE = /^(__Secure-)?better-auth[.-]/;

/** The request's headers, minus auth cookies whose session no longer exists. */
export async function headersWithoutStaleSession(request: Request): Promise<Headers> {
  const headers = new Headers(request.headers);
  if (!SESSION_PATH.test(new URL(request.url).pathname)) return headers;
  const cookie = headers.get('cookie');
  if (!cookie || !cookie.split(';').some((part) => AUTH_COOKIE.test(part.trim()))) return headers;

  if (await auth.api.getSession({ headers })) return headers;

  const kept = cookie
    .split(';')
    .map((part) => part.trim())
    .filter((part) => part !== '' && !AUTH_COOKIE.test(part));
  if (kept.length) headers.set('cookie', kept.join('; '));
  else headers.delete('cookie');
  return headers;
}

/** The same request, unless it carries a dead session cookie into a sign-in. */
export async function withoutStaleSession(request: Request): Promise<Request> {
  const headers = await headersWithoutStaleSession(request);
  if (headers.get('cookie') === request.headers.get('cookie')) return request;
  return new Request(request, { headers });
}
