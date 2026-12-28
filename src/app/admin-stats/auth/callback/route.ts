import { NextResponse } from 'next/server';
import { cookies, headers } from 'next/headers';
import { getPayload } from 'payload';
import config from '@payload-config';
import { exchangeCodeForTokens, fetchUserEmail, verifyOAuthState } from '@/lib/gsc';
import { secureEqual } from '@/lib/secureEqual';

export const dynamic = 'force-dynamic';

/**
 * GET /admin-stats/auth/callback
 *
 * Google redirects here after consent. Three checks before anything is
 * saved: the state matches the cookie `connect/` set in this browser, it is one
 * we signed in the last few minutes, and the visitor is signed in to the admin. The refresh token goes in the `gsc-auth` global. The state
 * cookie is single-use, so it is cleared whichever way this ends.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const finish = (to: string) => {
    const res = NextResponse.redirect(new URL(to, req.url));
    // Same path as it was set with, or the browser keeps it.
    res.cookies.set('gsc_oauth_state', '', { path: '/admin-stats/auth', maxAge: 0 });
    return res;
  };
  const fail = (why: string) => finish(`/admin-stats?gsc_error=${encodeURIComponent(why.slice(0, 500))}`);

  const denied = url.searchParams.get('error');
  if (denied) return fail(denied);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  if (!code || !state) return fail('missing_code_or_state');
  const cookie = (await cookies()).get('gsc_oauth_state')?.value;
  if (!cookie || !secureEqual(cookie, state) || !verifyOAuthState(state)) return fail('state_mismatch');

  // Payload ignores the session cookie on a cross-site request, which a
  // redirect from Google is. The state check above has just done that job
  // (this browser, this server, minutes ago), so ask as a direct visit.
  const h = new Headers(await headers());
  h.set('sec-fetch-site', 'none');
  const payload = await getPayload({ config });
  const { user } = await payload.auth({ headers: h });
  if (!user) return finish('/admin/login?redirect=/admin-stats');

  try {
    const { refreshToken, accessToken } = await exchangeCodeForTokens(code, url.origin);
    const email = await fetchUserEmail(accessToken);
    await payload.updateGlobal({
      slug: 'gsc-auth',
      data: { refreshToken, connectedEmail: email ?? null, connectedAt: new Date().toISOString() },
    });
  } catch (err) {
    return fail(err instanceof Error ? err.message : 'unknown');
  }
  return finish('/admin-stats?gsc_connected=1');
}
