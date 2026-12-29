import { createServer } from 'node:http';
import { open } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { browserConfig, readConfig } from '../config.mjs';
import { createMockServices, generateShoes, MOCK_OUTCOMES } from './ai.mjs';
import { openGallery, saveRejectedImage } from './gallery.mjs';
import { createOpenAIServices } from './openai.mjs';
import { createLogger } from './log.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const host = '127.0.0.1';
const maxAudioBytes = 12 * 1024 * 1024;
const audioType = /^audio\/(webm|ogg|mp4|mpeg|wav|x-wav)(?:;[\x20-\x7e]*)?$/i;
const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.woff': 'font/woff',
};
const recordingErrors = {
  NotAllowedError: 'Microphone permission denied.',
  NotFoundError: 'No microphone found.',
  NotReadableError: 'Microphone unavailable or disconnected.',
  TimeoutError: 'Recording timed out.',
  AbortError: 'Recording cancelled.',
};
const headers = {
  'Content-Security-Policy': "default-src 'self'; style-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
  'Permissions-Policy': 'microphone=(self), camera=()',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
};

function send(response, status, body, type = 'application/json; charset=utf-8') {
  response.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  response.end(typeof body === 'string' ? body : JSON.stringify(body));
}

async function fileResponse(response, path, method, cacheControl) {
  const handle = await open(path);
  let streaming = false;
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) return send(response, 404, { error: 'not_found' });
    response.writeHead(200, {
      'Content-Type': types[extname(path)],
      'Content-Length': stat.size,
      'Cache-Control': cacheControl,
    });

    if (method === 'HEAD') {
      response.end();
      return;
    }

    const stream = handle.createReadStream();
    streaming = true;
    response.once('close', () => stream.destroy());
    stream.on('error', error => response.destroy(error));
    stream.pipe(response);
  } finally {
    if (!streaming) await handle.close();
  }
}

function receiveAudio(request, signal) {
  return new Promise((resolveAudio, reject) => {
    let chunks = [];
    let size = 0;
    const cleanup = () => {
      request.off('data', onData).off('end', onEnd).off('error', onError).off('close', onClose);
      signal.removeEventListener('abort', onAbort);
      chunks = [];
    };

    function onError(error) {
      cleanup();
      reject(error);
    }

    function onClose() {
      onError(new DOMException('Request closed', 'AbortError'));
    }

    function onData(chunk) {
      size += chunk.length;
      if (size > maxAudioBytes) {
        onError(Object.assign(new Error('Recording too large'), { code: 'BODY_TOO_LARGE' }));
        request.resume();
        return;
      }
      chunks.push(chunk);
    }

    function onEnd() {
      const audio = new Blob(chunks, { type: request.headers['content-type'] });
      cleanup();
      resolveAudio(audio);
    }

    function onAbort() {
      onError(signal.reason);
      request.resume();
    }

    if (signal.aborted) return onAbort();
    signal.addEventListener('abort', onAbort, { once: true });
    request.on('data', onData).once('end', onEnd).once('error', onError).once('close', onClose);
  });
}

export async function startServer({ development = false, settings = readConfig() } = {}) {
  const services = settings.MOCK_MODE
    ? createMockServices({
      examplePath: resolve(root, 'assets/unicorn-example-shoes.png'),
      delayMs: settings.MOCK_GENERATION_DELAY_SECONDS * 1000,
    })
    : createOpenAIServices(settings);
  const mockControls = development && settings.MOCK_MODE;

  const dataDirectory = resolve(process.env.AI_SHOES_DATA_DIR || resolve(root, 'data'));
  const log = createLogger(resolve(process.env.AI_SHOES_DATA_DIR || root, 'logs'));
  const gallery = await openGallery(resolve(dataDirectory, 'gallery'), settings.MAX_GALLERY_IMAGES);
  const rejectedDirectory = resolve(dataDirectory, 'rejected-images');
  const authority = `${host}:${settings.PORT}`;
  const origin = `http://${authority}`;
  const runtime = `export const config = Object.freeze(${JSON.stringify(browserConfig(settings, mockControls))});`;

  async function create(request, response, url) {
    if (request.headers.origin !== origin) return send(response, 403, { error: 'origin' });
    const scenario = url.searchParams.get('outcome') || 'auto';
    if (!MOCK_OUTCOMES.has(scenario) || (!mockControls && scenario !== 'auto')) {
      return send(response, 400, { error: 'outcome' });
    }

    const now = Date.now();
    const pressed = Number(request.headers['x-session-started-at']);
    const maxAge = (settings.MICROPHONE_TIMEOUT_SECONDS + settings.RECORDING_DURATION_SECONDS +
      settings.GENERATION_TIMEOUT_SECONDS) * 1000;
    const startedAt = Number.isSafeInteger(pressed) && pressed <= now && now - pressed <= maxAge
      ? pressed : now;
    log(`Session started${settings.MOCK_MODE ? ' (offline mock)' : ''}.`, startedAt, { separator: true });

    const disconnect = new AbortController();
    const onClose = () => disconnect.abort();
    response.once('close', onClose);
    const deadline = new AbortController();
    const timer = setTimeout(() => {
      deadline.abort(new DOMException('Generation timed out', 'TimeoutError'));
    }, settings.GENERATION_TIMEOUT_SECONDS * 1000);
    const signal = AbortSignal.any([disconnect.signal, deadline.signal]);

    try {
      const recordingError = request.headers['x-recording-error'];
      if (recordingError) {
        const message = Object.hasOwn(recordingErrors, recordingError)
          ? recordingErrors[recordingError] : 'Could not record audio.';
        log(`Error: ${message}`);
        return send(response, 204, '');
      }
      if (!audioType.test(request.headers['content-type'] || '')) {
        log('Error: Unsupported audio format.');
        return send(response, 415, { error: 'audio_type' });
      }
      if (Number(request.headers['content-length']) > maxAudioBytes) {
        log('Error: Recording exceeded the size limit.');
        return send(response, 413, { error: 'audio_size' });
      }
      const audio = await receiveAudio(request, signal);
      const voiceActivity = request.headers['x-voice-activity'];
      const result = await generateShoes(services, { audio, voiceActivity, scenario }, signal, log);
      if (result.kind === 'rejected') {
        const name = await saveRejectedImage(rejectedDirectory, result.bytes, signal, startedAt);
        log(`Saved rejected image as rejected-images/${name}.`);
        return send(response, 200, { kind: result.retry });
      }
      if (result.kind !== 'approved') return send(response, 200, result);

      const entry = await gallery.save(result.bytes, signal, startedAt);
      log(`Saved image as ${entry.url.slice('/gallery/'.length)}.`);
      if (!disconnect.signal.aborted) {
        console.info('[AI Shoes] Gallery image saved', entry.id);
        send(response, 201, { kind: 'success', entry });
      }
    } catch (error) {
      if (disconnect.signal.aborted) {
        log('Error: The browser disconnected or cancelled the session.');
        return;
      }
      if (deadline.signal.aborted) {
        log('Error: Generation timed out.');
        console.warn('[AI Shoes] Generation timed out');
        return send(response, 504, { error: 'generation_timeout' });
      }
      if (error.code === 'BODY_TOO_LARGE') {
        log('Error: Recording exceeded the size limit.');
        return send(response, 413, { error: 'audio_size' });
      }
      const detail = error.logMessage || (error.code === 'MOCK_FAILURE'
        ? 'Simulated AI service failure' : error.code || error.name);
      log(`Error: ${detail}.`);
      throw error;
    } finally {
      clearTimeout(timer);
      deadline.abort();
      response.off('close', onClose);
      await log('Session ended.');
    }
  }

  const server = createServer(async (request, response) => {
    for (const [key, value] of Object.entries(headers)) response.setHeader(key, value);
    try {
      if (request.headers.host !== authority) return send(response, 403, { error: 'host' });

      const url = new URL(request.url, origin);
      const path = url.pathname;
      if (request.method === 'POST' && path === '/api/creations') {
        await create(request, response, url);
        return;
      }
      const method = request.method;
      if (method !== 'GET' && method !== 'HEAD') {
        return send(response, 405, { error: 'method' });
      }

      if (path === '/runtime-config.js') return send(response, 200, runtime, types['.js']);
      if (path === '/api/gallery') return send(response, 200, gallery.list());
      if (path.startsWith('/gallery/')) {
        const image = gallery.pathFor(path.slice('/gallery/'.length));
        if (image) await fileResponse(response, image, method, 'private, max-age=3600, immutable');
        else send(response, 404, { error: 'not_found' });
        return;
      }

      const localPath = path === '/' ? '/index.html' : path;
      const directory = localPath.startsWith('/assets/') ? root : resolve(root, 'public');
      if (!/^\/(?:[\w-]+\/)*[\w-]+\.(?:html|js|css|woff|png)$/.test(localPath)) {
        return send(response, 404, { error: 'not_found' });
      }
      const file = resolve(directory, `.${localPath}`);
      await fileResponse(response, file, method, 'no-cache');
    } catch (error) {
      if (response.destroyed) return;
      if (response.headersSent) return response.destroy();
      if (error.code === 'ENOENT') return send(response, 404, { error: 'not_found' });

      console.error('[AI Shoes] Local request failed', error.code || error.name);
      send(response, 500, { error: 'exhibit_error' });
    }
  });

  await new Promise((listening, reject) => {
    server.once('error', reject);
    server.listen(settings.PORT, host, () => {
      server.off('error', reject);
      listening();
    });
  });
  console.info(`[AI Shoes] ${settings.MOCK_MODE ? 'Offline mock' : 'OpenAI'} running at ${origin}`);
  return { url: origin, server, dataDirectory };
}

if (process.argv[1] &&
    resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const development = process.argv.includes('--development');
  startServer({ development }).catch(error => {
    console.error('[AI Shoes]', error.message);
    process.exitCode = 1;
  });
}
