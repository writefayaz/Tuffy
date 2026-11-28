import { NextResponse } from 'next/server';
import { pool } from '@/server/db';

export const dynamic = 'force-dynamic';

/** Used by Docker and load balancers: 200 when the app can reach its database. */
export async function GET() {
  try {
    await pool().query('SELECT 1');
    return NextResponse.json({ status: 'ok' });
  } catch {
    return NextResponse.json({ status: 'database unavailable' }, { status: 503 });
  }
}
