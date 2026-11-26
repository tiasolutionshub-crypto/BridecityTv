import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmod, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  MediaProcessingError,
  processUploadedMedia
} from '../src/media-processing';

const toolsAvailable =
  spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0 &&
  spawnSync('ffprobe', ['-version'], { stdio: 'ignore' }).status === 0;

async function createFixture(
  directory: string,
  name: string,
  args: string[]
): Promise<string> {
  const filePath = path.join(directory, name);
  const result = spawnSync(
    'ffmpeg',
    ['-nostdin', '-hide_banner', '-loglevel', 'error', ...args, '-y', filePath],
    { stdio: 'ignore', shell: false }
  );
  assert.equal(result.status, 0, 'FFmpeg should generate the media test fixture');
  return filePath;
}

test('FFmpeg processing verifies audio and video metadata and creates protected previews', {
  skip: !toolsAvailable && 'FFmpeg and FFprobe are not installed in this runtime'
}, async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'bcc-media-'));
  try {
    const audio = await createFixture(directory, 'audio.wav', [
      '-f', 'lavfi', '-i', 'sine=frequency=880:duration=2',
      '-c:a', 'pcm_s16le'
    ]);
    const audioResult = await processUploadedMedia(audio, 'audio-fixture', 'audio');
    assert.ok(audioResult.durationSeconds >= 1.9 && audioResult.durationSeconds <= 2.1);
    assert.equal(audioResult.audioCodec, 'pcm_s16le');
    assert.equal(audioResult.videoCodec, null);
    assert.equal(audioResult.thumbnailPath, null);
    assert.ok((await stat(audioResult.previewPath)).size > 0);

    const video = await createFixture(directory, 'video.mp4', [
      '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=15',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
      '-t', '2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac'
    ]);
    const videoResult = await processUploadedMedia(video, 'video-fixture', 'video');
    assert.ok(videoResult.durationSeconds >= 1.9 && videoResult.durationSeconds <= 2.1);
    assert.equal(videoResult.width, 320);
    assert.equal(videoResult.height, 240);
    assert.equal(videoResult.videoCodec, 'h264');
    assert.equal(videoResult.audioCodec, 'aac');
    assert.ok(videoResult.thumbnailPath);
    assert.ok((await stat(videoResult.thumbnailPath)).size > 0);
    assert.ok((await stat(videoResult.previewPath)).size > 0);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('corrupt media is rejected without producing a preview', {
  skip: !toolsAvailable && 'FFmpeg and FFprobe are not installed in this runtime'
}, async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'bcc-media-corrupt-'));
  const source = path.join(directory, 'corrupt.mp4');
  try {
    await writeFile(source, 'not a media container');
    await assert.rejects(
      processUploadedMedia(source, 'corrupt-fixture', 'video'),
      error => error instanceof MediaProcessingError &&
        ['invalid-media', 'processing-failed'].includes(error.code)
    );
    await assert.rejects(stat(path.join(directory, 'corrupt-fixture.preview.mp4')));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('media processing stops when the probe tool exceeds its deadline', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'bcc-media-timeout-'));
  const script = path.join(directory, 'slow-ffprobe');
  const previous = process.env.BCC_FFPROBE_PATH;
  try {
    await writeFile(script, '#!/bin/sh\nexec /bin/sleep 5\n');
    await chmod(script, 0o700);
    process.env.BCC_FFPROBE_PATH = script;
    await assert.rejects(
      processUploadedMedia(path.join(directory, 'unused'), 'timeout-fixture', 'audio', {
        timeoutMs: 100
      }),
      error => error instanceof MediaProcessingError &&
        error.code === 'processing-timeout'
    );
  } finally {
    if (previous === undefined) delete process.env.BCC_FFPROBE_PATH;
    else process.env.BCC_FFPROBE_PATH = previous;
    await rm(directory, { recursive: true, force: true });
  }
});
