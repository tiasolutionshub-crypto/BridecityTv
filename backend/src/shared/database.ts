import 'dotenv/config';
import { Pool, type PoolClient } from 'pg';

export interface DatabasePool {
  query<T extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    values?: unknown[]
  ): Promise<{ rows: T[]; rowCount: number | null }>;
  connect(): Promise<PoolClient>;
  end(): Promise<void>;
}

const pool = new Pool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT ?? 5432),
  database: process.env.DB_NAME,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  max: 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000
});

export const db: DatabasePool = {
  async query<T extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    values?: unknown[]
  ) {
    const result = await pool.query<T>(text, values);
    return { rows: result.rows, rowCount: result.rowCount };
  },
  connect: () => pool.connect(),
  end: () => pool.end()
};

export async function checkDatabaseConnection() {
  const result = await db.query<{
    current_user: string;
    current_database: string;
  }>(
    'SELECT current_user, current_database()'
  );

  return result.rows[0];
}
