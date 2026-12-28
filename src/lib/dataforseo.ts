/**
 * DataForSEO: pay-as-you-go search data (backlinks, keyword volumes).
 * Every call is one "live" task and says what it cost; the caller's budget
 * stops further calls once its limit is reached.
 */

const BASE = 'https://api.dataforseo.com/v3';
const TIMEOUT_MS = 60_000;
const OK = 20000;

export function isDataForSeoConfigured(): boolean {
  return Boolean(process.env.DATAFORSEO_LOGIN && process.env.DATAFORSEO_PASSWORD);
}

export class DataForSeoBudget {
  spent = 0;
  constructor(readonly limitUsd: number) {}
  /** Throws rather than start a call that could take spending past the limit. */
  reserve(worstCaseUsd: number) {
    if (this.spent + worstCaseUsd > this.limitUsd) {
      throw new Error(`spending limit reached ($${this.spent.toFixed(2)} of $${this.limitUsd.toFixed(2)})`);
    }
    this.spent += worstCaseUsd;
  }
  /** Swap a reservation for what the call really cost. */
  settle(worstCaseUsd: number, actualUsd: number) {
    this.spent += actualUsd - worstCaseUsd;
  }
}

type Envelope = {
  status_code?: number;
  status_message?: string;
  cost?: number;
  tasks?: { status_code?: number; status_message?: string; result?: unknown[] | null }[];
};

/** The task's result array from a response, or an error in DataForSEO's own words. */
export function readEnvelope(body: Envelope): unknown[] {
  if (body.status_code !== OK) throw new Error(`DataForSEO ${body.status_code ?? '?'}: ${body.status_message ?? 'no message'}`);
  const task = body.tasks?.[0];
  if (!task) throw new Error('DataForSEO returned no task');
  if (task.status_code !== OK) throw new Error(`DataForSEO ${task.status_code ?? '?'}: ${task.status_message ?? 'no message'}`);
  return task.result ?? [];
}

/**
 * One live call. `worstCaseUsd` is what it could cost at most: held against
 * the budget before the call and kept there if the call fails without saying
 * what it charged.
 */
export async function dataForSeo(
  path: string,
  task: Record<string, unknown>,
  worstCaseUsd: number,
  budget: DataForSeoBudget,
): Promise<unknown[]> {
  const login = process.env.DATAFORSEO_LOGIN;
  const password = process.env.DATAFORSEO_PASSWORD;
  if (!login || !password) throw new Error('DATAFORSEO_LOGIN / DATAFORSEO_PASSWORD are not set');
  budget.reserve(worstCaseUsd);
  const res = await fetch(`${BASE}/${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(`${login}:${password}`).toString('base64')}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify([task]),
    signal: AbortSignal.timeout(TIMEOUT_MS),
    cache: 'no-store',
  });
  const body = (await res.json().catch(() => null)) as Envelope | null;
  if (!body) throw new Error(`DataForSEO HTTP ${res.status}`);
  if (typeof body.cost === 'number') budget.settle(worstCaseUsd, body.cost);
  return readEnvelope(body);
}
