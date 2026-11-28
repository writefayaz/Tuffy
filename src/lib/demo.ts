// Demo mode: for a public "come and try it" installation. Each person who registers gets
// their own organisation with the sample programme in it, and may add one project of their own.

/** How many projects an organisation may hold in demo mode: the sample and one of the visitor's own. */
export const DEMO_PROJECT_LIMIT = 2;

export function demoMode(env: Record<string, string | undefined> = process.env): boolean {
  return env.DEMO_MODE === 'true';
}
