import pg from 'pg';

// Dates come back as 'YYYY-MM-DD' text, not as Date objects, so no time zone can shift them.
pg.types.setTypeParser(1082, (value) => value);
// Times without a time zone (cutover and training sessions) come back as 'YYYY-MM-DDTHH:MM'.
pg.types.setTypeParser(1114, (value) => value.replace(' ', 'T').slice(0, 16));

export type Db = pg.Pool | pg.PoolClient;

const holder = globalThis as unknown as { __tuffyPool?: pg.Pool };

export function pool(): pg.Pool {
  if (!holder.__tuffyPool) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) throw new Error('DATABASE_URL is not set');
    holder.__tuffyPool = new pg.Pool({ connectionString, max: 10 });
  }
  return holder.__tuffyPool;
}

export async function closePool(): Promise<void> {
  if (holder.__tuffyPool) {
    await holder.__tuffyPool.end();
    holder.__tuffyPool = undefined;
  }
}

export async function rows<T>(db: Db, sql: string, params: unknown[] = []): Promise<T[]> {
  const result = await db.query(sql, params);
  return result.rows as T[];
}

export async function one<T>(db: Db, sql: string, params: unknown[] = []): Promise<T | undefined> {
  return (await rows<T>(db, sql, params))[0];
}

/** Runs `fn` in one transaction: every write and its audit rows succeed or fail together. */
export async function tx<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool().connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
