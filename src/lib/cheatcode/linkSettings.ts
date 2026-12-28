import { normaliseLinkSettings, type LinkSettings } from './linkTargets';
import type { Payload } from './persist';

/** The Cheatcode settings global; defaults (and a note) if it can't be read. */
export async function readLinkSettings(payload: Payload, errors?: string[]): Promise<LinkSettings> {
  try {
    const raw = (await payload.findGlobal({ slug: 'cheatcode-settings', depth: 0 })) as unknown as Record<string, unknown>;
    return normaliseLinkSettings(raw);
  } catch (err) {
    errors?.push(`Cheatcode settings unreadable, using defaults: ${err instanceof Error ? err.message : String(err)}`);
    return normaliseLinkSettings(null);
  }
}
