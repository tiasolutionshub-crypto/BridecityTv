import { db } from '../../shared/database';

export async function synchronizeConferenceLifecycle(): Promise<{
  opened: number;
  ended: number;
}> {
  const client = await db.connect();

  try {
    await client.query('BEGIN');

    const opened = await client.query(
      `WITH eligible AS (
         SELECT cr.id AS room_id,
                ps.id AS session_id
         FROM public.conference_rooms cr
         JOIN public.programmes p
           ON p.id = cr.programme_id
         JOIN public.programme_sessions ps
           ON ps.id = cr.programme_session_id
         WHERE p.status = 'published'
           AND cr.status = 'closed'
           AND ps.status = 'scheduled'
           AND ps.starts_at <= NOW()
           AND ps.ends_at > NOW()
         FOR UPDATE OF cr, ps
       ),
       updated_sessions AS (
         UPDATE public.programme_sessions ps
         SET status = 'live',
             updated_at = NOW()
         FROM eligible e
         WHERE ps.id = e.session_id
         RETURNING ps.id
       )
       UPDATE public.conference_rooms cr
       SET status = 'open',
           opened_at = NOW()
       FROM eligible e
       JOIN updated_sessions us
         ON us.id = e.session_id
       WHERE cr.id = e.room_id
       RETURNING cr.id`
    );

    const ended = await client.query(
      `WITH expired AS (
         SELECT cr.id AS room_id,
                ps.id AS session_id
         FROM public.conference_rooms cr
         JOIN public.programmes p
           ON p.id = cr.programme_id
         JOIN public.programme_sessions ps
           ON ps.id = cr.programme_session_id
         WHERE p.status = 'published'
           AND ps.ends_at <= NOW()
           AND cr.status IN ('closed', 'open')
           AND ps.status IN ('scheduled', 'live')
         FOR UPDATE OF cr, ps
       ),
       updated_sessions AS (
         UPDATE public.programme_sessions ps
         SET status = 'ended',
             updated_at = NOW()
         FROM expired e
         WHERE ps.id = e.session_id
         RETURNING ps.id
       )
       UPDATE public.conference_rooms cr
       SET status = 'ended'
       FROM expired e
       JOIN updated_sessions us
         ON us.id = e.session_id
       WHERE cr.id = e.room_id
       RETURNING cr.id`
    );

    await client.query('COMMIT');

    return {
      opened: opened.rowCount ?? 0,
      ended: ended.rowCount ?? 0
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
