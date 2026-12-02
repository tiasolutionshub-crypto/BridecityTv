export interface ConferenceContextClient {
  query<T extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    values?: unknown[]
  ): Promise<{ rows: T[] }>;
}

export interface ConferenceDatabaseIdentity {
  admissionId: string | null;
  userId: string | null;
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function validateIdentity(identity: ConferenceDatabaseIdentity): void {
  if (
    (identity.admissionId === null && identity.userId === null) ||
    (identity.admissionId !== null &&
      !UUID_PATTERN.test(identity.admissionId)) ||
    (identity.userId !== null && !UUID_PATTERN.test(identity.userId))
  ) {
    throw new TypeError('A valid conference actor identity is required');
  }
}

export async function withConferenceDatabaseContext<T>(
  client: ConferenceContextClient,
  identity: ConferenceDatabaseIdentity,
  operation: () => Promise<T>
): Promise<T> {
  validateIdentity(identity);

  await client.query('BEGIN');

  try {
    await client.query(
      `SELECT
         set_config('bcc.conference_admission_id', $1, true),
         set_config('bcc.conference_user_id', $2, true)`,
      [identity.admissionId ?? '', identity.userId ?? '']
    );

    const result = await operation();
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      throw new AggregateError(
        [error, rollbackError],
        'Conference transaction and rollback both failed'
      );
    }

    throw error;
  }
}
