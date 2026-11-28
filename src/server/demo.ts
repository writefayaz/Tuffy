import { randomInt } from 'node:crypto';
import { demoMode } from '@/lib/demo';
import type { Actor } from './actor';
import { one, pool } from './db';
import { AppError } from './errors';
import { createOrg } from './orgs';
import { createSampleProject } from './sample';

const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const randomCode = () => Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join('');

// Two page loads at once must not make two workspaces for one person.
const pending = new Map<string, Promise<string | null>>();

/**
 * In demo mode, gives a person who belongs to no organisation their own, with the sample
 * programme loaded. Returns the organisation's id, or null when there was nothing to do.
 */
export function ensureDemoWorkspace(actor: Actor): Promise<string | null> {
  if (!demoMode()) return Promise.resolve(null);
  const running = pending.get(actor.userId);
  if (running) return running;
  const work = build(actor).finally(() => pending.delete(actor.userId));
  pending.set(actor.userId, work);
  return work;
}

async function build(actor: Actor): Promise<string | null> {
  if (await one(pool(), 'SELECT 1 FROM org_member WHERE user_id = $1 LIMIT 1', [actor.userId])) return null;
  const name = `${actor.name.split(/\s+/)[0] || 'My'}'s workspace`.slice(0, 120);
  let orgId: string | null = null;
  // Short codes are unique across the installation, so pick random ones until one is free.
  for (let attempt = 0; attempt < 8 && !orgId; attempt += 1) {
    try {
      orgId = await createOrg(actor, { name, shortCode: randomCode() }, { demoSetup: true });
    } catch (err) {
      if (!(err instanceof AppError) || err.key !== 'error.shortCodeTaken') throw err;
    }
  }
  if (!orgId) throw new AppError('error.unexpected', 500);
  await createSampleProject(actor, orgId);
  return orgId;
}
