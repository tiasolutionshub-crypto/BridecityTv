import { Pool } from 'pg';

const workerEnabled = process.env.BCC_RETENTION_WORKER_ENABLED === 'true';
const intervalMs = 60_000;

function createWorkerPool(): Pool {
  const host = process.env.BCC_RETENTION_DB_HOST;
  const database = process.env.BCC_RETENTION_DB_NAME;
  const password = process.env.BCC_RETENTION_DB_PASSWORD;
  const port = Number(process.env.BCC_RETENTION_DB_PORT ?? 5432);

  if (
    !host ||
    !database ||
    !password ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535
  ) {
    throw new Error('Retention worker database configuration is incomplete');
  }

  return new Pool({
    host,
    port,
    database,
    user: 'bcc_retention_worker',
    password,
    max: 1,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    application_name: 'bcc-retention-worker'
  });
}

async function runWorker(): Promise<void> {
  if (!workerEnabled) {
    throw new Error('Set BCC_RETENTION_WORKER_ENABLED=true to activate the worker');
  }

  const pool = createWorkerPool();
  let running = false;
  let stopping = false;

  const runBatch = async () => {
    if (running || stopping) return;
    running = true;
    try {
      const result = await pool.query<{ deleted_count: number }>(
        'SELECT public.bcc_retention_cleanup() AS deleted_count'
      );
      console.info(JSON.stringify({
        event: 'retention_batch_completed',
        deletedCount: result.rows[0]?.deleted_count ?? 0
      }));
    } catch (error) {
      console.error(JSON.stringify({
        event: 'retention_batch_failed',
        errorName: error instanceof Error ? error.name : 'UnknownError'
      }));
    } finally {
      running = false;
    }
  };

  const timer = setInterval(() => { void runBatch(); }, intervalMs);
  timer.unref();
  await runBatch();

  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    clearInterval(timer);
    if (running) {
      await new Promise<void>(resolve => {
        const wait = setInterval(() => {
          if (!running) {
            clearInterval(wait);
            resolve();
          }
        }, 25);
        wait.unref();
      });
    }
    await pool.end();
  };

  process.once('SIGINT', () => { void shutdown(); });
  process.once('SIGTERM', () => { void shutdown(); });
}

if (require.main === module) {
  void runWorker().catch(error => {
    console.error(JSON.stringify({
      event: 'retention_worker_start_failed',
      errorName: error instanceof Error ? error.name : 'UnknownError'
    }));
    process.exitCode = 1;
  });
}
