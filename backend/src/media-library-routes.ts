import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, open, stat, unlink } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { Readable } from 'node:stream';
import { createWriteStream } from 'node:fs';
import { Transform } from 'node:stream';

import { db } from './database';
import { SESSION_COOKIE_NAME } from './session-cookie';
import { validateSession } from './session-service';
import { requireApprovedModerator } from './programme-authorization';
import { withConferenceDatabaseContext } from './conference-db-context';
import {
  MediaProcessingError,
  processUploadedMedia
} from './media-processing';

const MAX_UPLOAD_BYTES = 512 * 1024 * 1024;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const allowedTypes = new Set([
  'audio/mpeg',
  'audio/wav',
  'audio/x-wav',
  'audio/mp4',
  'video/mp4',
  'video/webm',
  'video/quicktime'
]);

export function detectContainer(
  header: Buffer
): 'audio/mpeg' | 'audio/wav' | 'audio/mp4' | 'video/mp4' | 'video/webm' | 'video/quicktime' | null {
  if (
    header.length >= 12 &&
    header.subarray(4, 8).toString('ascii') === 'ftyp'
  ) {
    const brand = header.subarray(8, 12).toString('ascii');
    if (brand === 'M4A ' || brand === 'M4B ') {
      return 'audio/mp4';
    }
    if (brand === 'M4V ' || brand === 'mp42' || brand === 'isom') {
      return 'video/mp4';
    }
  }
  if (header.subarray(0, 4).toString('ascii') === 'RIFF' &&
      header.subarray(8, 12).toString('ascii') === 'WAVE') {
    return 'audio/wav';
  }
  if (header.subarray(0, 3).toString('hex') === '494433' ||
      (
        header[0] === 0xff &&
        header[1] !== undefined &&
        (header[1] & 0xe0) === 0xe0
      )) {
    return 'audio/mpeg';
  }
  if (header.subarray(0, 4).toString('ascii') === '\u001aE\u00df\u00a3') {
    return 'video/webm';
  }
  if (header.subarray(4, 12).toString('ascii') === 'ftypqt  ') {
    return 'video/quicktime';
  }
  return null;
}

async function schemaReady(): Promise<boolean> {
  const result = await db.query<{ ready: boolean }>(
    `SELECT to_regclass('public.media_assets') IS NOT NULL AS ready`
  );
  return result.rows[0]?.ready === true;
}

async function moderator(request: {
  cookies: Record<string, string | undefined>;
}) {
  const session = await validateSession(
    request.cookies[SESSION_COOKIE_NAME]
  );
  if (!session) return null;
  await requireApprovedModerator(session.user.id);
  return session;
}

interface OwnedMediaFile {
  protected_path: string;
  media_kind: string;
  content_type: string;
  byte_size: string;
  upload_status: string;
}

async function findOwnedMediaFile(
  assetId: string,
  userId: string
): Promise<OwnedMediaFile | undefined> {
  const client = await db.connect();
  try {
    return await withConferenceDatabaseContext(
      client,
      { admissionId: null, userId },
      async () => {
        const result = await client.query<OwnedMediaFile>(
          `SELECT protected_path, media_kind, content_type,
                  byte_size::text, upload_status
           FROM public.media_assets
           WHERE id = $1 AND owner_user_id = $2 AND deleted_at IS NULL`,
          [assetId, userId]
        );
        return result.rows[0];
      }
    );
  } finally {
    client.release();
  }
}

function mediaStorageRoot(): string {
  return path.resolve(
    process.env.BCC_MEDIA_STORAGE_PATH ||
    path.join(process.cwd(), 'protected-media')
  );
}

export function registerMediaLibraryRoutes(app: FastifyInstance): void {
  app.get<{ Querystring: { kind?: string; search?: string } }>(
    '/api/v1/media-library',
    { config: { rateLimit: { max: 60, timeWindow: '15 minutes' } } },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      const session = await moderator(request);
      if (!session) {
        return reply.code(401).send({ status: 'error', message: 'Authorized moderator account required' });
      }
      if (!(await schemaReady())) {
        return reply.code(503).send({ status: 'error', message: 'Media Library requires database activation' });
      }
      const client = await db.connect();
      let mediaLibrary;
      try {
        mediaLibrary = await withConferenceDatabaseContext(
          client,
          { admissionId: null, userId: session.user.id },
          async () => {
            const result = await client.query(
              `SELECT id::text, media_kind AS "mediaKind", title, category,
                      content_type AS "contentType", byte_size AS "byteSize",
                      duration_seconds AS "durationSeconds", thumbnail_path AS "thumbnailPath",
                      approval_status AS "approvalStatus", upload_status AS "uploadStatus",
                      created_at AS "createdAt"
               FROM public.media_assets
               WHERE owner_user_id = $1 AND deleted_at IS NULL
                 AND ($2::text IS NULL OR media_kind = $2)
                 AND ($3::text IS NULL OR
                      title ILIKE '%' || $3 || '%' OR
                      COALESCE(category, '') ILIKE '%' || $3 || '%')
               ORDER BY created_at DESC
               LIMIT 100`,
              [
                session.user.id,
                request.query.kind === 'audio' || request.query.kind === 'video'
                  ? request.query.kind
                  : null,
                typeof request.query.search === 'string' &&
                  request.query.search.trim()
                  ? request.query.search.trim().slice(0, 100)
                  : null
              ]
            );
            const approval = await client.query<{ can_approve: boolean }>(
              'SELECT public.bcc_can_approve_media($1::uuid) AS can_approve',
              [session.user.id]
            );
            return {
              assets: result.rows,
              canApprove: approval.rows[0]?.can_approve === true
            };
          }
        );
      } finally {
        client.release();
      }
      return reply.code(200).send({ status: 'success', ...mediaLibrary });
    }
  );

  app.post(
    '/api/v1/media-library',
    {
      onRequest: app.csrfProtection,
      config: { rateLimit: { max: 10, timeWindow: '15 minutes' } }
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      let cleanupPaths: string[] = [];
      let persisted = false;
      try {
        const session = await moderator(request);
        if (!session) {
          return reply.code(401).send({ status: 'error', message: 'Authorized moderator account required' });
        }
        if (!(await schemaReady())) {
          return reply.code(503).send({ status: 'error', message: 'Media Library requires database activation' });
        }
        if (!request.isMultipart()) {
          return reply.code(400).send({ status: 'error', message: 'Multipart media upload required' });
        }

        const fields = new Map<string, string>();
        let upload:
          | {
              type: 'file';
              mimetype: string;
              filename: string;
              file: Readable;
            }
          | undefined;

        for await (const part of request.parts({
          limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 20 }
        })) {
          if (part.type === 'file') {
            upload = part;
          } else if (typeof part.value === 'string') {
            fields.set(part.fieldname, part.value);
          }
        }

        if (!upload || upload.type !== 'file') {
          return reply.code(400).send({ status: 'error', message: 'A media file is required' });
        }
        if (!allowedTypes.has(upload.mimetype)) {
          return reply.code(415).send({ status: 'error', message: 'Unsupported media type' });
        }

        const title = fields.get('title')?.trim();
        if (!title || title.length > 200) {
          return reply.code(400).send({ status: 'error', message: 'Media title is required' });
        }

        const root = path.resolve(
          process.env.BCC_MEDIA_STORAGE_PATH ||
          path.join(process.cwd(), 'protected-media')
        );
        await mkdir(root, { recursive: true, mode: 0o700 });
        const assetId = randomUUID();
        const fileName = `${assetId}.media`;
        const protectedPath = path.join(root, fileName);
        cleanupPaths = [protectedPath];
        let byteSize = 0;
        const sizeLimit = new Transform({
          transform(chunk: Buffer, _encoding, callback) {
            byteSize += chunk.length;
            if (byteSize > MAX_UPLOAD_BYTES) {
              callback(Object.assign(
                new Error('Media file exceeds the upload limit'),
                { statusCode: 413 }
              ));
              return;
            }
            callback(null, chunk);
          }
        });
        await pipeline(
          upload.file,
          sizeLimit,
          createWriteStream(protectedPath, { flags: 'wx', mode: 0o600 })
        );
        const fileStat = await stat(protectedPath);
        if (fileStat.size < 1 || fileStat.size > MAX_UPLOAD_BYTES) {
          return reply.code(413).send({ status: 'error', message: 'Media file size is outside allowed limits' });
        }
        const handle = await open(protectedPath, 'r');
        const header = Buffer.alloc(32);
        try {
          await handle.read(header, 0, header.length, 0);
        } finally {
          await handle.close();
        }
        const detectedType = detectContainer(header);
        if (!detectedType || !allowedTypes.has(detectedType)) {
          return reply.code(415).send({ status: 'error', message: 'Media content could not be validated' });
        }
        if (
          (detectedType.startsWith('audio/') && !upload.mimetype.startsWith('audio/')) ||
          (detectedType.startsWith('video/') && !upload.mimetype.startsWith('video/'))
        ) {
          return reply.code(415).send({ status: 'error', message: 'Media MIME type conflicts with file content' });
        }

        const mediaKind = detectedType.startsWith('audio/') ? 'audio' : 'video';
        cleanupPaths = [
          protectedPath,
          path.join(root, `${assetId}.${mediaKind === 'video' ? 'preview.mp4' : 'preview.mp3'}`),
          path.join(root, `${assetId}.jpg`)
        ];
        const processed = await processUploadedMedia(
          protectedPath,
          assetId,
          mediaKind
        );
        cleanupPaths = [
          protectedPath,
          processed.previewPath,
          processed.thumbnailPath
        ];
        const client = await db.connect();
        let asset;
        try {
          asset = await withConferenceDatabaseContext(
            client,
            { admissionId: null, userId: session.user.id },
            async () => {
              const result = await client.query(
                `INSERT INTO public.media_assets (
                   id, owner_user_id, media_kind, original_name, protected_path,
                   content_type, byte_size, duration_seconds, thumbnail_path,
                   category, title, upload_status
                 )
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'ready')
                 RETURNING id::text, title, upload_status AS "uploadStatus"`,
                [
                  assetId,
                  session.user.id,
                  mediaKind,
                  path.basename(upload.filename).slice(0, 255),
                  protectedPath,
                  detectedType,
                  fileStat.size,
                  processed.durationSeconds,
                  processed.thumbnailPath,
                  fields.get('category')?.slice(0, 100) || null,
                  title
                ]
              );
              return result.rows[0];
            }
          );
        } finally {
          client.release();
        }
        persisted = true;
        return reply.code(201).send({ status: 'success', asset });
      } catch (error) {
        if (error instanceof MediaProcessingError) {
          const statusCode = error.code === 'tool-unavailable' ? 503 : 415;
          request.log.warn({ code: error.code }, 'Media processing rejected upload');
          return reply.code(statusCode).send({
            status: 'error',
            message: error.code === 'tool-unavailable'
              ? 'Media processing is not configured on this backend'
              : error.code === 'processing-timeout'
                ? 'Media processing exceeded the allowed time'
                : 'Media could not be validated or processed'
          });
        }
        if (
          typeof error === 'object' &&
          error !== null &&
          'statusCode' in error &&
          error.statusCode === 413
        ) {
          return reply.code(413).send({
            status: 'error',
            message: 'Media file exceeds the 512 MiB upload limit'
          });
        }
        request.log.error(error, 'Media Library upload failed');
        return reply.code(503).send({ status: 'error', message: 'Media upload temporarily unavailable' });
      } finally {
        if (!persisted) {
          await Promise.all(cleanupPaths.map(async filePath => {
            try {
              await unlink(filePath);
            } catch (cleanupError) {
              if ((cleanupError as NodeJS.ErrnoException).code !== 'ENOENT') {
                request.log.error(cleanupError, 'Failed to remove rejected media upload file');
              }
            }
          }));
        }
      }
    }
  );

  app.get<{ Params: { assetId: string } }>(
    '/api/v1/media-library/:assetId/preview',
    async (request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
      try {
        const session = await moderator(request);
        if (!session) {
          return reply.code(401).send({ status: 'error', message: 'Authorized moderator account required' });
        }
        if (!UUID_PATTERN.test(request.params.assetId)) {
          return reply.code(404).send({ status: 'error', message: 'Media asset not found' });
        }
        if (!(await schemaReady())) {
          return reply.code(503).send({ status: 'error', message: 'Media Library requires database activation' });
        }
        const media = await findOwnedMediaFile(request.params.assetId, session.user.id);
        if (!media || media.upload_status !== 'ready') {
          return reply.code(404).send({ status: 'error', message: 'Ready media asset not found' });
        }
        const root = mediaStorageRoot();
        const source = path.resolve(media.protected_path);
        if (source !== root && !source.startsWith(root + path.sep)) {
          request.log.error({ assetId: request.params.assetId }, 'Stored media path is outside protected storage');
          return reply.code(500).send({ status: 'error', message: 'Media storage configuration is invalid' });
        }
        const extension = media.media_kind === 'video' ? 'preview.mp4' : 'preview.mp3';
        const previewPath = path.join(root, `${request.params.assetId}.${extension}`);
        const fileInfo = await stat(previewPath);
        reply.type(media.media_kind === 'video' ? 'video/mp4' : 'audio/mpeg');
        reply.header('Content-Length', fileInfo.size);
        reply.header('X-Content-Type-Options', 'nosniff');
        return reply.send(createReadStream(previewPath));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
          return reply.code(404).send({ status: 'error', message: 'Media preview not found' });
        }
        request.log.error(error, 'Media preview request failed');
        return reply.code(503).send({ status: 'error', message: 'Media preview temporarily unavailable' });
      }
    }
  );

  app.get<{ Params: { assetId: string } }>(
    '/api/v1/media-library/:assetId/thumbnail',
    async (request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
      try {
        const session = await moderator(request);
        if (!session) {
          return reply.code(401).send({ status: 'error', message: 'Authorized moderator account required' });
        }
        if (!UUID_PATTERN.test(request.params.assetId)) {
          return reply.code(404).send({ status: 'error', message: 'Media asset not found' });
        }
        if (!(await schemaReady())) {
          return reply.code(503).send({ status: 'error', message: 'Media Library requires database activation' });
        }
        const media = await findOwnedMediaFile(request.params.assetId, session.user.id);
        if (!media || media.upload_status !== 'ready') {
          return reply.code(404).send({ status: 'error', message: 'Media thumbnail not found' });
        }
        const thumbnailPath = path.join(mediaStorageRoot(), `${request.params.assetId}.jpg`);
        const fileInfo = await stat(thumbnailPath);
        reply.type('image/jpeg');
        reply.header('Content-Length', fileInfo.size);
        reply.header('X-Content-Type-Options', 'nosniff');
        return reply.send(createReadStream(thumbnailPath));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
          return reply.code(404).send({ status: 'error', message: 'Media thumbnail not found' });
        }
        request.log.error(error, 'Media thumbnail request failed');
        return reply.code(503).send({ status: 'error', message: 'Media thumbnail temporarily unavailable' });
      }
    }
  );

  app.get<{ Params: { assetId: string } }>(
    '/api/v1/media-library/:assetId/file',
    async (request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
      reply.header('X-Content-Type-Options', 'nosniff');
      try {
        const session = await moderator(request);
        if (!session) {
          return reply.code(401).send({ status: 'error', message: 'Authorized moderator account required' });
        }
        if (!UUID_PATTERN.test(request.params.assetId)) {
          return reply.code(404).send({ status: 'error', message: 'Media asset not found' });
        }
        if (!(await schemaReady())) {
          return reply.code(503).send({ status: 'error', message: 'Media Library requires database activation' });
        }
        const media = await findOwnedMediaFile(request.params.assetId, session.user.id);
        if (!media || media.upload_status !== 'ready') {
          return reply.code(404).send({ status: 'error', message: 'Ready media asset not found' });
        }
        const root = mediaStorageRoot();
        const source = path.resolve(media.protected_path);
        if (source !== root && !source.startsWith(root + path.sep)) {
          request.log.error({ assetId: request.params.assetId }, 'Stored media path is outside protected storage');
          return reply.code(500).send({ status: 'error', message: 'Media storage configuration is invalid' });
        }
        const fileInfo = await stat(source);
        const range = request.headers.range;
        let start = 0;
        let end = fileInfo.size - 1;
        if (range) {
          const match = /^bytes=(\d*)-(\d*)$/.exec(range);
          if (!match || (!match[1] && !match[2])) {
            reply.header('Content-Range', `bytes */${fileInfo.size}`);
            return reply.code(416).send();
          }
          if (match[1]) {
            start = Number(match[1]);
            if (match[2]) end = Number(match[2]);
          } else {
            const suffixLength = Number(match[2]);
            start = Math.max(0, fileInfo.size - suffixLength);
          }
          if (
            !Number.isSafeInteger(start) ||
            !Number.isSafeInteger(end) ||
            start < 0 ||
            start >= fileInfo.size ||
            end < start
          ) {
            reply.header('Content-Range', `bytes */${fileInfo.size}`);
            return reply.code(416).send();
          }
          end = Math.min(end, fileInfo.size - 1);
          reply.code(206);
          reply.header('Content-Range', `bytes ${start}-${end}/${fileInfo.size}`);
        }
        reply.type(media.content_type);
        reply.header('Accept-Ranges', 'bytes');
        reply.header('Content-Length', end - start + 1);
        return reply.send(createReadStream(source, { start, end }));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
          return reply.code(404).send({ status: 'error', message: 'Media file not found' });
        }
        request.log.error(error, 'Media playback request failed');
        return reply.code(503).send({ status: 'error', message: 'Media playback temporarily unavailable' });
      }
    }
  );

  app.post<{ Params: { assetId: string } }>(
    '/api/v1/media-library/:assetId/approval-request',
    {
      onRequest: app.csrfProtection,
      config: { rateLimit: { max: 20, timeWindow: '15 minutes' } }
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      try {
        const session = await moderator(request);
        if (!session) {
          return reply.code(401).send({ status: 'error', message: 'Authorized moderator account required' });
        }
        if (!UUID_PATTERN.test(request.params.assetId)) {
          return reply.code(404).send({ status: 'error', message: 'Media asset not found' });
        }
        if (!(await schemaReady())) {
          return reply.code(503).send({ status: 'error', message: 'Media Library requires database activation' });
        }
        const client = await db.connect();
        let updated = false;
        try {
          updated = await withConferenceDatabaseContext(
            client,
            { admissionId: null, userId: session.user.id },
            async () => {
              const result = await client.query(
                `UPDATE public.media_assets
                 SET approval_status = 'pending', updated_at = now()
                 WHERE id = $1 AND owner_user_id = $2 AND deleted_at IS NULL
                   AND upload_status = 'ready'
                   AND approval_status IN ('draft','rejected')
                 RETURNING id`,
                [request.params.assetId, session.user.id]
              );
              return (result.rowCount ?? 0) === 1;
            }
          );
        } finally {
          client.release();
        }
        if (!updated) {
          return reply.code(409).send({
            status: 'error',
            message: 'Only ready media owned by this account can be submitted for approval'
          });
        }
        return reply.code(200).send({ status: 'success', approvalStatus: 'pending' });
      } catch (error) {
        request.log.error(error, 'Media approval request failed');
        return reply.code(503).send({ status: 'error', message: 'Media approval request is unavailable' });
      }
    }
  );

  app.patch<{
    Params: { assetId: string };
    Body: { approvalStatus?: unknown };
  }>(
    '/api/v1/media-library/:assetId/approval',
    {
      onRequest: app.csrfProtection,
      config: { rateLimit: { max: 20, timeWindow: '15 minutes' } }
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      try {
        const session = await moderator(request);
        if (!session) {
          return reply.code(401).send({ status: 'error', message: 'Authorized moderator account required' });
        }
        if (!UUID_PATTERN.test(request.params.assetId)) {
          return reply.code(404).send({ status: 'error', message: 'Media asset not found' });
        }
        const approvalStatus = request.body?.approvalStatus;
        if (approvalStatus !== 'approved' && approvalStatus !== 'rejected') {
          return reply.code(400).send({ status: 'error', message: 'Approval status must be approved or rejected' });
        }
        if (!(await schemaReady())) {
          return reply.code(503).send({ status: 'error', message: 'Media Library requires database activation' });
        }
        const client = await db.connect();
        let updated = false;
        try {
          updated = await withConferenceDatabaseContext(
            client,
            { admissionId: null, userId: session.user.id },
            async () => {
              const authorization = await client.query<{ allowed: boolean }>(
                'SELECT public.bcc_can_approve_media($1::uuid) AS allowed',
                [session.user.id]
              );
              if (authorization.rows[0]?.allowed !== true) return false;
              const result = await client.query(
                `UPDATE public.media_assets
                 SET approval_status = $2,
                     approved_by_user_id = CASE WHEN $2 = 'approved' THEN $3 ELSE NULL END,
                     updated_at = now()
                 WHERE id = $1 AND owner_user_id <> $3
                   AND deleted_at IS NULL AND upload_status = 'ready'
                   AND approval_status = 'pending'
                 RETURNING id`,
                [request.params.assetId, approvalStatus, session.user.id]
              );
              return (result.rowCount ?? 0) === 1;
            }
          );
        } finally {
          client.release();
        }
        if (!updated) {
          return reply.code(403).send({
            status: 'error',
            message: 'A different authorized media approver and a pending ready asset are required'
          });
        }
        return reply.code(200).send({ status: 'success', approvalStatus });
      } catch (error) {
        request.log.error(error, 'Media approval update failed');
        return reply.code(503).send({ status: 'error', message: 'Media approval is unavailable' });
      }
    }
  );

  app.get('/api/v1/media-library/playlists', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    try {
      const session = await moderator(request);
      if (!session) {
        return reply.code(401).send({ status: 'error', message: 'Authorized moderator account required' });
      }
      if (!(await schemaReady())) {
        return reply.code(503).send({ status: 'error', message: 'Media Library requires database activation' });
      }
      const client = await db.connect();
      let playlists;
      try {
        playlists = await withConferenceDatabaseContext(
          client,
          { admissionId: null, userId: session.user.id },
          async () => {
            const result = await client.query(
              `SELECT p.id::text, p.title, p.status,
                      COALESCE(
                        json_agg(json_build_object(
                          'id', a.id::text,
                          'title', a.title,
                          'mediaKind', a.media_kind,
                          'durationSeconds', a.duration_seconds,
                          'position', pi.position
                        ) ORDER BY pi.position) FILTER (WHERE a.id IS NOT NULL),
                        '[]'::json
                      ) AS items
               FROM public.media_playlists AS p
               LEFT JOIN public.media_playlist_items AS pi ON pi.playlist_id = p.id
               LEFT JOIN public.media_assets AS a ON a.id = pi.media_asset_id
               WHERE p.owner_user_id = $1
               GROUP BY p.id
               ORDER BY p.created_at DESC
               LIMIT 100`,
              [session.user.id]
            );
            return result.rows;
          }
        );
      } finally {
        client.release();
      }
      return reply.code(200).send({ status: 'success', playlists });
    } catch (error) {
      request.log.error(error, 'Media playlist listing failed');
      return reply.code(503).send({ status: 'error', message: 'Media playlists are unavailable' });
    }
  });

  app.post<{
    Body: { title?: unknown; assetIds?: unknown };
  }>(
    '/api/v1/media-library/playlists',
    {
      onRequest: app.csrfProtection,
      config: { rateLimit: { max: 20, timeWindow: '15 minutes' } }
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      const title = typeof request.body?.title === 'string'
        ? request.body.title.trim()
        : '';
      const assetIds = request.body?.assetIds;
      if (
        !title ||
        title.length > 200 ||
        !Array.isArray(assetIds) ||
        assetIds.length < 1 ||
        assetIds.length > 100 ||
        !assetIds.every(id => typeof id === 'string' && UUID_PATTERN.test(id)) ||
        new Set(assetIds).size !== assetIds.length
      ) {
        return reply.code(400).send({ status: 'error', message: 'A title and an ordered list of unique media assets are required' });
      }
      try {
        const session = await moderator(request);
        if (!session) {
          return reply.code(401).send({ status: 'error', message: 'Authorized moderator account required' });
        }
        if (!(await schemaReady())) {
          return reply.code(503).send({ status: 'error', message: 'Media Library requires database activation' });
        }
        const client = await db.connect();
        const playlistId = randomUUID();
        try {
          await withConferenceDatabaseContext(
            client,
            { admissionId: null, userId: session.user.id },
            async () => {
              await client.query(
                `INSERT INTO public.media_playlists(id, owner_user_id, title)
                 VALUES ($1, $2, $3)`,
                [playlistId, session.user.id, title]
              );
              for (let index = 0; index < assetIds.length; index += 1) {
                const asset = await client.query(
                  `SELECT id FROM public.media_assets
                   WHERE id = $1 AND owner_user_id = $2
                     AND upload_status = 'ready'
                     AND approval_status = 'approved'
                     AND deleted_at IS NULL`,
                  [assetIds[index], session.user.id]
                );
                if (asset.rowCount !== 1) {
                  throw Object.assign(new Error('Playlist media must be approved and owned by this account'), {
                    statusCode: 400
                  });
                }
                await client.query(
                  `INSERT INTO public.media_playlist_items(playlist_id, media_asset_id, position)
                   VALUES ($1, $2, $3)`,
                  [playlistId, assetIds[index], index + 1]
                );
              }
            }
          );
        } finally {
          client.release();
        }
        return reply.code(201).send({
          status: 'success',
          playlist: { id: playlistId, title, status: 'draft' }
        });
      } catch (error) {
        if (
          error instanceof Error &&
          typeof error === 'object' &&
          error !== null &&
          'statusCode' in error &&
          error.statusCode === 400
        ) {
          return reply.code(400).send({ status: 'error', message: error.message });
        }
        request.log.error(error, 'Media playlist creation failed');
        return reply.code(503).send({ status: 'error', message: 'Media playlist creation is unavailable' });
      }
    }
  );

  app.put<{
    Params: { playlistId: string };
    Body: { title?: unknown; assetIds?: unknown };
  }>(
    '/api/v1/media-library/playlists/:playlistId',
    {
      onRequest: app.csrfProtection,
      config: { rateLimit: { max: 20, timeWindow: '15 minutes' } }
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      const title = typeof request.body?.title === 'string'
        ? request.body.title.trim()
        : '';
      const assetIds = request.body?.assetIds;
      if (
        !UUID_PATTERN.test(request.params.playlistId) ||
        !title ||
        title.length > 200 ||
        !Array.isArray(assetIds) ||
        assetIds.length < 1 ||
        assetIds.length > 100 ||
        !assetIds.every(id => typeof id === 'string' && UUID_PATTERN.test(id)) ||
        new Set(assetIds).size !== assetIds.length
      ) {
        return reply.code(400).send({ status: 'error', message: 'A valid title and ordered list of unique media assets are required' });
      }
      try {
        const session = await moderator(request);
        if (!session) {
          return reply.code(401).send({ status: 'error', message: 'Authorized moderator account required' });
        }
        if (!(await schemaReady())) {
          return reply.code(503).send({ status: 'error', message: 'Media Library requires database activation' });
        }
        const client = await db.connect();
        try {
          await withConferenceDatabaseContext(
            client,
            { admissionId: null, userId: session.user.id },
            async () => {
              const playlist = await client.query(
                `SELECT id FROM public.media_playlists
                 WHERE id = $1 AND owner_user_id = $2
                 FOR UPDATE`,
                [request.params.playlistId, session.user.id]
              );
              if (playlist.rowCount !== 1) {
                throw Object.assign(new Error('Playlist not found'), { statusCode: 404 });
              }
              const scheduled = await client.query<{ referenced: boolean }>(
                `SELECT EXISTS(
                   SELECT 1 FROM public.television_schedules
                   WHERE playlist_id = $1
                     AND status IN ('approved','draft')
                     AND (ends_at IS NULL OR ends_at > now())
                 ) AS referenced`,
                [request.params.playlistId]
              );
              if (scheduled.rows[0]?.referenced === true) {
                throw Object.assign(new Error('A scheduled playlist cannot be changed'), {
                  statusCode: 409
                });
              }
              await client.query(
                `UPDATE public.media_playlists
                 SET title = $3, updated_at = now()
                 WHERE id = $1 AND owner_user_id = $2`,
                [request.params.playlistId, session.user.id, title]
              );
              await client.query(
                'DELETE FROM public.media_playlist_items WHERE playlist_id = $1',
                [request.params.playlistId]
              );
              for (let index = 0; index < assetIds.length; index += 1) {
                const asset = await client.query(
                  `SELECT id FROM public.media_assets
                   WHERE id = $1 AND owner_user_id = $2
                     AND upload_status = 'ready'
                     AND approval_status = 'approved'
                     AND deleted_at IS NULL`,
                  [assetIds[index], session.user.id]
                );
                if (asset.rowCount !== 1) {
                  throw Object.assign(new Error('Playlist media must be approved and owned by this account'), {
                    statusCode: 400
                  });
                }
                await client.query(
                  `INSERT INTO public.media_playlist_items(playlist_id, media_asset_id, position)
                   VALUES ($1, $2, $3)`,
                  [request.params.playlistId, assetIds[index], index + 1]
                );
              }
            }
          );
        } finally {
          client.release();
        }
        return reply.code(200).send({ status: 'success', playlistId: request.params.playlistId });
      } catch (error) {
        if (
          error instanceof Error &&
          typeof error === 'object' &&
          error !== null &&
          'statusCode' in error &&
          typeof error.statusCode === 'number'
        ) {
          return reply.code(error.statusCode).send({
            status: 'error',
            message: error.message
          });
        }
        request.log.error(error, 'Media playlist update failed');
        return reply.code(503).send({ status: 'error', message: 'Media playlist update is unavailable' });
      }
    }
  );

  app.get('/api/v1/media-library/schedules', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    try {
      const session = await moderator(request);
      if (!session) {
        return reply.code(401).send({ status: 'error', message: 'Authorized moderator account required' });
      }
      if (!(await schemaReady())) {
        return reply.code(503).send({ status: 'error', message: 'Media Library requires database activation' });
      }
      const client = await db.connect();
      let schedules;
      try {
        schedules = await withConferenceDatabaseContext(
          client,
          { admissionId: null, userId: session.user.id },
          async () => {
            const result = await client.query(
              `SELECT s.id::text, s.media_asset_id::text AS "mediaAssetId",
                      s.starts_at AS "startsAt", s.ends_at AS "endsAt",
                      s.timezone, s.priority, s.status,
                      a.title AS "mediaTitle"
               FROM public.television_schedules AS s
               LEFT JOIN public.media_assets AS a ON a.id = s.media_asset_id
               WHERE s.owner_user_id = $1
               ORDER BY s.starts_at DESC
               LIMIT 100`,
              [session.user.id]
            );
            return result.rows;
          }
        );
      } finally {
        client.release();
      }
      return reply.code(200).send({ status: 'success', schedules });
    } catch (error) {
      request.log.error(error, 'Media schedule listing failed');
      return reply.code(503).send({ status: 'error', message: 'Media schedules are unavailable' });
    }
  });

  app.post<{
    Body: {
      mediaAssetId?: unknown;
      startsAt?: unknown;
      endsAt?: unknown;
      timezone?: unknown;
      priority?: unknown;
    };
  }>(
    '/api/v1/media-library/schedules',
    {
      onRequest: app.csrfProtection,
      config: { rateLimit: { max: 20, timeWindow: '15 minutes' } }
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      const body = request.body;
      const startsAt = typeof body?.startsAt === 'string'
        ? Date.parse(body.startsAt)
        : NaN;
      const endsAt = typeof body?.endsAt === 'string' && body.endsAt
        ? Date.parse(body.endsAt)
        : null;
      const timezone = typeof body?.timezone === 'string' && body.timezone.trim()
        ? body.timezone.trim()
        : 'Africa/Lagos';
      const priority = body?.priority === undefined ? 3 : body.priority;
      if (
        typeof body?.mediaAssetId !== 'string' ||
        !UUID_PATTERN.test(body.mediaAssetId) ||
        !Number.isFinite(startsAt) ||
        startsAt <= Date.now() ||
        (endsAt !== null && (!Number.isFinite(endsAt) || endsAt <= startsAt)) ||
        typeof priority !== 'number' ||
        !Number.isInteger(priority) ||
        priority < 1 ||
        priority > 6
      ) {
        return reply.code(400).send({ status: 'error', message: 'A ready, approved asset and valid future schedule are required' });
      }
      try {
        new Intl.DateTimeFormat('en', { timeZone: timezone });
      } catch {
        return reply.code(400).send({ status: 'error', message: 'A valid IANA timezone is required' });
      }
      try {
        const session = await moderator(request);
        if (!session) {
          return reply.code(401).send({ status: 'error', message: 'Authorized moderator account required' });
        }
        if (!(await schemaReady())) {
          return reply.code(503).send({ status: 'error', message: 'Media Library requires database activation' });
        }
        const client = await db.connect();
        const scheduleId = randomUUID();
        try {
          await withConferenceDatabaseContext(
            client,
            { admissionId: null, userId: session.user.id },
            async () => {
              await client.query(
                `INSERT INTO public.television_schedules(
                   id, owner_user_id, media_asset_id, starts_at, ends_at,
                   timezone, priority, status
                 )
                 VALUES ($1,$2,$3,$4,$5,$6,$7,'draft')`,
                [
                  scheduleId,
                  session.user.id,
                  body.mediaAssetId,
                  new Date(startsAt).toISOString(),
                  endsAt === null ? null : new Date(endsAt).toISOString(),
                  timezone,
                  priority
                ]
              );
            }
          );
        } finally {
          client.release();
        }
        return reply.code(201).send({
          status: 'success',
          schedule: { id: scheduleId, status: 'draft' }
        });
      } catch (error) {
        request.log.error(error, 'Media schedule creation failed');
        return reply.code(503).send({ status: 'error', message: 'Media schedule creation is unavailable' });
      }
    }
  );

  app.delete<{ Params: { assetId: string } }>(
    '/api/v1/media-library/:assetId',
    {
      onRequest: app.csrfProtection,
      config: { rateLimit: { max: 20, timeWindow: '15 minutes' } }
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      try {
        const session = await moderator(request);
        if (!session) {
          return reply.code(401).send({ status: 'error', message: 'Authorized moderator account required' });
        }
        if (!(await schemaReady())) {
          return reply.code(503).send({ status: 'error', message: 'Media Library requires database activation' });
        }
        if (!UUID_PATTERN.test(request.params.assetId)) {
          return reply.code(404).send({ status: 'error', message: 'Media asset not found' });
        }
        const client = await db.connect();
        let protectedAsset:
          | { protected_path: string; media_kind: string }
          | undefined;
        try {
          protectedAsset = await withConferenceDatabaseContext(
            client,
            { admissionId: null, userId: session.user.id },
            async () => {
              const result = await client.query<{
                protected_path: string;
                media_kind: string;
              }>(
                `SELECT protected_path, media_kind
                 FROM public.media_assets
                 WHERE id = $1 AND owner_user_id = $2 AND deleted_at IS NULL
                 FOR UPDATE`,
                [request.params.assetId, session.user.id]
              );
              const asset = result.rows[0];
              if (!asset) return undefined;
              const scheduled = await client.query<{ referenced: boolean }>(
                `SELECT (
                   EXISTS (
                     SELECT 1 FROM public.television_schedules
                     WHERE television_schedules.media_asset_id = $1
                       AND television_schedules.status IN ('approved','draft')
                       AND (television_schedules.ends_at IS NULL OR television_schedules.ends_at > now())
                   )
                   OR EXISTS (
                     SELECT 1 FROM public.media_playlist_items AS pi
                     JOIN public.television_schedules ts
                       ON ts.playlist_id = pi.playlist_id
                     WHERE pi.media_asset_id = $1
                       AND ts.status IN ('approved','draft')
                       AND (ts.ends_at IS NULL OR ts.ends_at > now())
                   )
                 ) AS referenced`,
                [request.params.assetId]
              );
              if (scheduled.rows[0]?.referenced === true) {
                throw Object.assign(new Error(
                  'Scheduled or playlist-referenced media cannot be deleted'
                ), { statusCode: 409 });
              }
              await client.query(
                `UPDATE public.media_assets
                 SET deleted_at = now(), upload_status = 'deleted', updated_at = now()
                 WHERE id = $1 AND owner_user_id = $2 AND deleted_at IS NULL`,
                [request.params.assetId, session.user.id]
              );
              return asset;
            }
          );
        } finally {
          client.release();
        }
        if (!protectedAsset) {
          return reply.code(404).send({ status: 'error', message: 'Media asset not found' });
        }
        const root = mediaStorageRoot();
        const protectedPath = path.resolve(protectedAsset.protected_path);
        if (
          protectedPath !== root &&
          protectedPath.startsWith(root + path.sep)
        ) {
          const extension = protectedAsset.media_kind === 'video' ? 'preview.mp4' : 'preview.mp3';
          const paths = [
            protectedPath,
            path.join(root, `${request.params.assetId}.${extension}`),
            path.join(root, `${request.params.assetId}.jpg`)
          ];
          for (const filePath of paths) {
            try {
              await unlink(filePath);
            } catch (error) {
              if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
                request.log.error(error, 'Media record was deleted but protected-file cleanup failed');
                return reply.code(500).send({
                  status: 'error',
                  message: 'Media was removed from the library, but protected-file cleanup needs operator attention'
                });
              }
            }
          }
        } else {
          request.log.error({ assetId: request.params.assetId }, 'Stored media path is outside protected storage');
          return reply.code(500).send({ status: 'error', message: 'Media storage configuration is invalid' });
        }
        return reply.code(200).send({ status: 'success', deleted: true });
      } catch (error) {
        request.log.error(error, 'Media Library deletion failed');
        if (
          error instanceof Error &&
          typeof (error as Error & { statusCode?: number }).statusCode === 'number'
        ) {
          const statusCode =
            (error as Error & { statusCode: number }).statusCode;
          return reply.code(statusCode).send({
            status: 'error',
            message: error.message
          });
        }
        return reply.code(503).send({ status: 'error', message: 'Media deletion temporarily unavailable' });
      }
    }
  );
}
