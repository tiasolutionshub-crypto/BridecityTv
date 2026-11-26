import { spawn } from 'node:child_process';
import { stat } from 'node:fs/promises';
import path from 'node:path';

const MAX_PROCESSING_TIME_MS = 120_000;
const MAX_DURATION_SECONDS = 4 * 60 * 60;
const AUDIO_CODECS = new Set([
  'aac',
  'alac',
  'mp3',
  'opus',
  'pcm_f32le',
  'pcm_f64le',
  'pcm_s16le',
  'pcm_s24le',
  'pcm_s32le',
  'pcm_u8',
  'vorbis'
]);
const VIDEO_CODECS = new Set(['av1', 'h264', 'hevc', 'mpeg4', 'vp8', 'vp9']);

export class MediaProcessingError extends Error {
  constructor(
    readonly code:
      | 'tool-unavailable'
      | 'processing-timeout'
      | 'invalid-media'
      | 'unsupported-codec'
      | 'processing-failed'
  ) {
    super(code);
    this.name = 'MediaProcessingError';
  }
}

interface ProbeStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  duration?: string;
  disposition?: { attached_pic?: number };
}

interface ProbeResult {
  format?: { format_name?: string; duration?: string };
  streams?: ProbeStream[];
}

export interface ProcessedMedia {
  durationSeconds: number;
  width: number | null;
  height: number | null;
  audioCodec: string | null;
  videoCodec: string | null;
  thumbnailPath: string;
  previewPath: string;
}

function executablePath(variableName: string, defaultName: string): string {
  const configured = process.env[variableName]?.trim();
  return configured ? path.resolve(configured) : defaultName;
}

function childEnvironment(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { LANG: 'C', LC_ALL: 'C' };
  if (process.env.PATH) env.PATH = process.env.PATH;
  if (process.platform === 'win32') {
    for (const key of ['SystemRoot', 'WINDIR', 'TEMP', 'TMP']) {
      const value = process.env[key];
      if (value) env[key] = value;
    }
  }
  return env;
}

function runTool(
  executable: string,
  args: string[],
  outputLimit = 1024 * 1024,
  timeoutMs = MAX_PROCESSING_TIME_MS
): Promise<string> {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(executable, args, {
        shell: false,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: childEnvironment()
      });
    } catch {
      reject(new MediaProcessingError('tool-unavailable'));
      return;
    }

    const stdout: Buffer[] = [];
    let stdoutBytes = 0;
    child.stdout.on('data', (chunk: Buffer) => {
      stdoutBytes += chunk.length;
      if (stdoutBytes > outputLimit) {
        child.kill('SIGKILL');
        return;
      }
      stdout.push(chunk);
    });
    child.stderr.resume();

    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, timeoutMs);

    child.once('error', (error: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      reject(new MediaProcessingError(
        error.code === 'ENOENT' ? 'tool-unavailable' : 'processing-failed'
      ));
    });
    child.once('close', (code) => {
      clearTimeout(timer);
      if (timedOut) {
        reject(new MediaProcessingError('processing-timeout'));
      } else if (stdoutBytes > outputLimit || code !== 0) {
        reject(new MediaProcessingError('processing-failed'));
      } else {
        resolve(Buffer.concat(stdout).toString('utf8'));
      }
    });
  });
}

async function probeMedia(
  sourcePath: string,
  timeoutMs: number
): Promise<ProbeResult> {
  const result = await runTool(
    executablePath('BCC_FFPROBE_PATH', 'ffprobe'),
    [
      '-v', 'error',
      '-protocol_whitelist', 'file,pipe',
      '-show_entries',
      'format=format_name,duration:stream=codec_type,codec_name,width,height,duration,disposition',
      '-of', 'json',
      sourcePath
    ],
    1024 * 1024,
    timeoutMs
  );
  try {
    return JSON.parse(result) as ProbeResult;
  } catch {
    throw new MediaProcessingError('invalid-media');
  }
}

export async function processUploadedMedia(
  sourcePath: string,
  assetId: string,
  mediaKind: 'audio' | 'video',
  options: { timeoutMs?: number } = {}
): Promise<ProcessedMedia> {
  const timeoutMs = Math.max(
    50,
    Math.min(options.timeoutMs ?? MAX_PROCESSING_TIME_MS, MAX_PROCESSING_TIME_MS)
  );
  const probe = await probeMedia(sourcePath, timeoutMs);
  const streams = probe.streams ?? [];
  const audioStreams = streams.filter(stream => stream.codec_type === 'audio');
  const videoStreams = streams.filter(
    stream => stream.codec_type === 'video' && stream.disposition?.attached_pic !== 1
  );
  const audioCodec = audioStreams[0]?.codec_name ?? null;
  const videoCodec = videoStreams[0]?.codec_name ?? null;

  if (
    (mediaKind === 'audio' && audioStreams.length === 0) ||
    audioStreams.some(stream =>
      !stream.codec_name || !AUDIO_CODECS.has(stream.codec_name)
    )
  ) {
    throw new MediaProcessingError('unsupported-codec');
  }
  if (mediaKind === 'audio' && videoStreams.length > 0) {
    throw new MediaProcessingError('invalid-media');
  }
  if (mediaKind === 'video' && (
    videoStreams.length === 0 ||
    videoStreams.some(stream =>
      !stream.codec_name || !VIDEO_CODECS.has(stream.codec_name)
    )
  )) {
    throw new MediaProcessingError(
      videoStreams.length === 0 ? 'invalid-media' : 'unsupported-codec'
    );
  }

  const duration = Number(probe.format?.duration ??
    audioStreams[0]?.duration ??
    videoStreams[0]?.duration);
  if (!Number.isFinite(duration) || duration <= 0 || duration > MAX_DURATION_SECONDS) {
    throw new MediaProcessingError('invalid-media');
  }

  const video = videoStreams[0];
  const width = video?.width ?? null;
  const height = video?.height ?? null;
  if (
    mediaKind === 'video' &&
    (!width || !height || width > 8192 || height > 8192)
  ) {
    throw new MediaProcessingError('invalid-media');
  }

  const directory = path.dirname(sourcePath);
  const thumbnailPath = path.join(directory, `${assetId}.jpg`);
  const previewPath = path.join(
    directory,
    `${assetId}.${mediaKind === 'video' ? 'preview.mp4' : 'preview.mp3'}`
  );
  const ffmpeg = executablePath('BCC_FFMPEG_PATH', 'ffmpeg');
  const commonArgs = [
    '-nostdin',
    '-hide_banner',
    '-loglevel', 'error',
    '-protocol_whitelist', 'file,pipe',
    '-i', sourcePath,
    '-t', '30'
  ];

  await runTool(ffmpeg, mediaKind === 'video'
    ? [
      '-nostdin',
      '-hide_banner',
      '-loglevel', 'error',
      '-protocol_whitelist', 'file,pipe',
      '-ss', String(Math.min(1, duration / 10)),
      '-i', sourcePath,
      '-frames:v', '1',
      '-vf', "scale='min(640,iw)':-2",
      '-threads', '2',
      '-y', thumbnailPath
    ]
    : [
        '-nostdin',
        '-hide_banner',
        '-loglevel', 'error',
        '-protocol_whitelist', 'file,pipe',
        '-i', sourcePath,
        '-t', '30',
        '-vf', 'showwavespic=s=640x160:colors=0xd8b44a',
        '-frames:v', '1',
        '-threads', '2',
        '-y', thumbnailPath
      ], 1024 * 1024, timeoutMs);

  await runTool(ffmpeg, mediaKind === 'video'
    ? [
        ...commonArgs,
        '-map', '0:v:0',
        '-map', '0:a:0?',
        '-vf', 'scale=1280:-2:force_original_aspect_ratio=decrease',
        '-c:v', 'libx264',
        '-preset', 'ultrafast',
        '-crf', '28',
        '-threads', '2',
        '-c:a', 'aac',
        '-b:a', '128k',
        '-movflags', '+faststart',
        '-f', 'mp4',
        '-y', previewPath
      ]
    : [
        ...commonArgs,
        '-map', '0:a:0',
        '-vn',
        '-c:a', 'libmp3lame',
        '-b:a', '128k',
        '-f', 'mp3',
        '-y', previewPath
      ], 1024 * 1024, timeoutMs);

  for (const generatedPath of [thumbnailPath, previewPath]) {
    if ((await stat(generatedPath)).size < 1) {
      throw new MediaProcessingError('processing-failed');
    }
  }

  return {
    durationSeconds: Math.round(duration * 1000) / 1000,
    width,
    height,
    audioCodec,
    videoCodec,
    thumbnailPath,
    previewPath
  };
}
