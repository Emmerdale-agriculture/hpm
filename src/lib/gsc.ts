import crypto from 'node:crypto';
import { getPayload } from 'payload';
import config from '@payload-config';
import { OAUTH_STATE_LABEL } from './cheatcode/config';
import { secureEqual } from './secureEqual';

/**
 * Google Search Console client — OAuth web-server flow.
 *
 * Why OAuth and not a service account: GCP's default org policy
 * `iam.disableServiceAccountKeyCreation` blocks service-account JSON
 * keys, which is what the SA flow needs. OAuth uses an admin's own
 * Google account that already has GSC access, so no extra grant is
 * needed inside Search Console either.
 *
 * Setup:
 *   1. GCP Console → APIs & Services → Credentials → Create OAuth
 *      client ID → Web application.
 *   2. Add redirect URIs:
 *        http://localhost:3000/admin-stats/auth/callback   (dev)
 *        https://YOUR-DOMAIN/admin-stats/auth/callback     (prod)
 *   3. Set GOOGLE_OAUTH_CLIENT_ID + GOOGLE_OAUTH_CLIENT_SECRET +
 *      GSC_SITE_URL env vars.
 *   4. Visit /admin-stats/auth/connect once and grant access.
 *
 * The refresh token returned is stored in the `gsc-auth` global and
 * used to mint access tokens on demand.
 */

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
// Both scopes requested up-front so a single consent unlocks the
// /admin-stats analytics suite (GSC + GA4 cross-reference).
const SCOPE = [
  'https://www.googleapis.com/auth/webmasters.readonly',
  'https://www.googleapis.com/auth/analytics.readonly',
  'openid',
  'email',
].join(' ');

// Keyed on the refresh token, so reconnecting never serves a token with the old account or scopes.
let cachedToken: { value: string; expiresAt: number; forRefresh: string } | null = null;

export type GscRow = {
  keys?: string[];
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
};

export type GscDimension =
  | 'query'
  | 'page'
  | 'date'
  | 'country'
  | 'device'
  | 'searchAppearance';

export type GscQueryArgs = {
  startDate: string;
  endDate: string;
  dimensions?: GscDimension[];
  rowLimit?: number;
  /** Zero-based offset for paging past rowLimit. */
  startRow?: number;
  /** Exact-match filters, e.g. [{ dimension: 'query', expression: 'paddock harrowing' }]. */
  filters?: Array<{ dimension: GscDimension; expression: string }>;
};

export function isGscOAuthConfigured(): boolean {
  return Boolean(
    process.env.GOOGLE_OAUTH_CLIENT_ID &&
      process.env.GOOGLE_OAUTH_CLIENT_SECRET &&
      process.env.GSC_SITE_URL,
  );
}

/**
 * OAuth `state`, signed by the server. A bare random state matched against a
 * cookie proves nothing: anyone can set any cookie in their own browser and
 * run the flow with their own Google account, overwriting the stored token.
 * A signature only the admin-gated connect route can produce closes that. The key is derived from the OAuth client
 * secret (server-only, always set when this flow is configured) under its own
 * label, so the HMAC key is never the raw client secret.
 */
const STATE_TTL_MS = 10 * 60 * 1000;
/** Serverless instances' clocks can disagree by a little. */
const STATE_SKEW_MS = 60 * 1000;

function stateMac(payload: string): string {
  const key = crypto
    .createHmac('sha256', process.env.GOOGLE_OAUTH_CLIENT_SECRET ?? '')
    .update(OAUTH_STATE_LABEL)
    .digest();
  return crypto.createHmac('sha256', key).update(payload).digest('hex');
}

export function signOAuthState(now = Date.now()): string {
  const payload = `${now}.${crypto.randomBytes(16).toString('hex')}`;
  return `${payload}.${stateMac(payload)}`;
}

export function verifyOAuthState(state: string, now = Date.now()): boolean {
  if (!process.env.GOOGLE_OAUTH_CLIENT_SECRET) return false;
  const i = state.lastIndexOf('.');
  if (i < 0) return false;
  const payload = state.slice(0, i);
  if (!secureEqual(state.slice(i + 1), stateMac(payload))) return false;
  const issued = Number(payload.split('.')[0]);
  const age = now - issued;
  return Number.isFinite(issued) && age > -STATE_SKEW_MS && age < STATE_TTL_MS;
}

export function buildOAuthRedirectUri(origin: string): string {
  return `${origin.replace(/\/$/, '')}/admin-stats/auth/callback`;
}

export function buildAuthUrl(origin: string, state: string): string {
  const params = new URLSearchParams({
    client_id: process.env.GOOGLE_OAUTH_CLIENT_ID!,
    redirect_uri: buildOAuthRedirectUri(origin),
    response_type: 'code',
    scope: SCOPE,
    access_type: 'offline',
    prompt: 'consent',
    state,
  });
  return `${AUTH_URL}?${params.toString()}`;
}

export async function exchangeCodeForTokens(
  code: string,
  origin: string,
): Promise<{ refreshToken: string; accessToken: string; expiresIn: number }> {
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: process.env.GOOGLE_OAUTH_CLIENT_ID!,
      client_secret: process.env.GOOGLE_OAUTH_CLIENT_SECRET!,
      redirect_uri: buildOAuthRedirectUri(origin),
      grant_type: 'authorization_code',
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    throw new Error(`OAuth code exchange failed: ${res.status} ${await res.text()}`);
  }
  const json = (await res.json()) as {
    access_token: string;
    refresh_token?: string;
    expires_in: number;
  };
  if (!json.refresh_token) {
    throw new Error(
      'No refresh_token returned. Re-grant with prompt=consent — Google only returns one on a fresh consent.',
    );
  }
  return {
    refreshToken: json.refresh_token,
    accessToken: json.access_token,
    expiresIn: json.expires_in,
  };
}

/** Look up the email associated with an access token (for display). */
export async function fetchUserEmail(accessToken: string): Promise<string | null> {
  const res = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) return null;
  const json = (await res.json()) as { email?: string };
  return json.email ?? null;
}

async function getAccessTokenFromRefresh(refreshToken: string): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  if (cachedToken && cachedToken.forRefresh === refreshToken && cachedToken.expiresAt - 60 > now) return cachedToken.value;

  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      refresh_token: refreshToken,
      client_id: process.env.GOOGLE_OAUTH_CLIENT_ID!,
      client_secret: process.env.GOOGLE_OAUTH_CLIENT_SECRET!,
      grant_type: 'refresh_token',
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    throw new Error(`OAuth refresh failed: ${res.status} ${await res.text()}`);
  }
  const json = (await res.json()) as { access_token: string; expires_in: number };
  cachedToken = { value: json.access_token, expiresAt: now + json.expires_in, forRefresh: refreshToken };
  return json.access_token;
}

async function readAuth(): Promise<{ refreshToken?: string | null; connectedEmail?: string | null }> {
  const payload = await getPayload({ config });
  return (await payload.findGlobal({ slug: 'gsc-auth', depth: 0 })) as { refreshToken?: string | null; connectedEmail?: string | null };
}

async function getStoredRefreshToken(): Promise<string | null> {
  return (await readAuth()).refreshToken ?? null;
}

/** The Google account the stored token belongs to (for display). */
export async function getConnectedEmail(): Promise<string | null> {
  return (await readAuth()).connectedEmail ?? null;
}

/**
 * Public helper: returns a usable Google access token for any service
 * the connected user has scopes for (currently GSC + GA4). Used by
 * src/lib/ga4.ts so we share refresh + caching logic.
 */
export async function getGoogleAccessToken(): Promise<string> {
  const refreshToken = await getStoredRefreshToken();
  if (!refreshToken) {
    throw new Error('Not connected — visit /admin-stats/auth/connect');
  }
  return getAccessTokenFromRefresh(refreshToken);
}

export async function isGscConnected(): Promise<boolean> {
  if (!isGscOAuthConfigured()) return false;
  const tok = await getStoredRefreshToken();
  return Boolean(tok);
}

/** One more try after a timeout, a rate limit or a Google fault: a scheduled job shouldn't lose its run to a blip. */
async function fetchRetrying(url: string, init: RequestInit): Promise<Response> {
  const attempt = () => fetch(url, { ...init, signal: AbortSignal.timeout(30_000) });
  const first = await attempt().catch(() => null);
  if (first && first.status !== 429 && first.status < 500) return first;
  await new Promise((r) => setTimeout(r, 1500));
  return attempt();
}

export async function gscQuery(args: GscQueryArgs): Promise<GscRow[]> {
  const siteUrl = process.env.GSC_SITE_URL;
  if (!siteUrl) throw new Error('GSC_SITE_URL not set');

  const refreshToken = await getStoredRefreshToken();
  if (!refreshToken) throw new Error('Not connected — visit /admin-stats/auth/connect');

  const token = await getAccessTokenFromRefresh(refreshToken);
  const url = `https://searchconsole.googleapis.com/webmasters/v3/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`;
  const res = await fetchRetrying(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      startDate: args.startDate,
      endDate: args.endDate,
      dimensions: args.dimensions ?? [],
      rowLimit: args.rowLimit ?? 25,
      ...(args.startRow ? { startRow: args.startRow } : {}),
      ...(args.filters?.length
        ? {
            dimensionFilterGroups: [
              {
                filters: args.filters.map((f) => ({
                  dimension: f.dimension,
                  operator: 'equals',
                  expression: f.expression,
                })),
              },
            ],
          }
        : {}),
    }),
  });
  if (!res.ok) {
    throw new Error(`GSC query failed: ${res.status} ${await res.text()}`);
  }
  const json = (await res.json()) as { rows?: GscRow[] };
  return json.rows ?? [];
}

/** The most rows Search Console returns in one call. */
const GSC_MAX_ROWS = 25_000;

/**
 * Every row a query has, a page of 25,000 at a time. Search Console sorts by
 * clicks, so a shorter read loses exactly the searches this is after: shown
 * often, never clicked.
 */
export async function gscQueryAll(args: Omit<GscQueryArgs, 'rowLimit' | 'startRow'>, maxPages = 8): Promise<GscRow[]> {
  const out: GscRow[] = [];
  for (let i = 0; i < maxPages; i++) {
    const rows = await gscQuery({ ...args, rowLimit: GSC_MAX_ROWS, startRow: i * GSC_MAX_ROWS });
    out.push(...rows);
    if (rows.length < GSC_MAX_ROWS) break;
  }
  return out;
}

/**
 * List the Search Console properties the connected account can access, with
 * their exact property strings and permission levels. Used to diagnose the
 * "insufficient permission for site" 403 — the caller can compare these against
 * GSC_SITE_URL (URL-prefix `https://…/` vs domain `sc-domain:…` are different
 * properties).
 */
export async function listSites(): Promise<Array<{ siteUrl: string; permissionLevel: string }>> {
  const token = await getGoogleAccessToken();
  const res = await fetch('https://searchconsole.googleapis.com/webmasters/v3/sites', {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`sites.list failed: ${res.status} ${await res.text()}`);
  const json = (await res.json()) as {
    siteEntry?: Array<{ siteUrl: string; permissionLevel: string }>;
  };
  return json.siteEntry ?? [];
}

/** The configured GSC property string (for diagnostics). */
export function configuredSiteUrl(): string {
  return process.env.GSC_SITE_URL ?? '';
}

/** Search Console's newest days are partial: every window ends this many days ago. */
export const GSC_LAG_DAYS = 3;

/**
 * A window of exactly `days` days ending at the lag, or `back` whole windows
 * before that. Both end dates are included, so 28 days starts 27 before its end.
 */
export function gscWindow(days: number, back = 0): { start: string; end: string } {
  const end = GSC_LAG_DAYS + back * days;
  return { start: isoDaysAgo(end + days - 1), end: isoDaysAgo(end) };
}

/** YYYY-MM-DD, n days before today (UTC). */
export function isoDaysAgo(n: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}
