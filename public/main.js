import { config } from '/runtime-config.js';
import { listenForButton } from './input.js';
import { recordAudio } from './audio.js';
import { createView } from './view.js';

const allowed = {
  welcome: ['recording'],
  recording: ['processing', 'error', 'welcome'],
  processing: ['result', 'invalid', 'error', 'welcome'],
  result: ['recording', 'welcome'],
  invalid: ['recording', 'welcome'],
  error: ['welcome'],
};
const returnDelay = {
  result: config.RESULT_TIMEOUT_SECONDS,
  invalid: config.INVALID_TIMEOUT_SECONDS,
  error: config.ERROR_TIMEOUT_SECONDS,
};

const view = createView(config.MOCK_MODE);
let state = 'welcome';
let currentSession;
let resetTimer;
let galleryRequest;
let entries = [];
const mockOutcome = config.DEVELOPMENT ? new URLSearchParams(location.search).get('outcome') : null;

async function refreshGallery() {
  galleryRequest?.abort();
  const request = new AbortController();
  galleryRequest = request;
  try {
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(5000)]);
    const response = await fetch('/api/gallery', { signal });
    if (!response.ok) throw new Error(`Gallery response ${response.status}`);
    const updated = await response.json();
    if (request.signal.aborted) return;
    entries = updated;
    view.setGallery(entries);
  } catch (error) {
    if (!request.signal.aborted) console.warn('[AI Shoes] Could not refresh gallery', error.message);
  }
}

function transition(next, image) {
  if (!allowed[state].includes(next)) throw new Error(`Invalid transition ${state} → ${next}`);
  clearTimeout(resetTimer);
  state = next;
  view.show(state, image);
  if (returnDelay[state]) {
    resetTimer = setTimeout(() => transition('welcome'), returnDelay[state] * 1000);
  }
  if (state === 'welcome') void refreshGallery();
}

function cancelSession() {
  if (!currentSession) return;
  clearTimeout(currentSession.timer);
  const session = currentSession;
  currentSession = null;
  session.controller.abort();
}

async function requestShoes({ audio, voiceActivity }, signal) {
  const endpoint = new URL('/api/creations', location.origin);
  if (mockOutcome) endpoint.searchParams.set('outcome', mockOutcome);
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': audio.type, 'X-Voice-Activity': voiceActivity },
    body: audio,
    signal,
  });
  if (!response.ok) throw new Error(`Generation response ${response.status}`);
  return response.json();
}

async function loadResultImage(url, signal) {
  signal.throwIfAborted();
  const image = new Image();
  const stopLoading = () => image.removeAttribute('src');
  signal.addEventListener('abort', stopLoading, { once: true });
  try {
    image.src = url;
    await image.decode();
    return image;
  } finally {
    signal.removeEventListener('abort', stopLoading);
  }
}

async function startSession() {
  if (!allowed[state].includes('recording')) return;
  const session = { controller: new AbortController() };
  currentSession = session;
  const { signal } = session.controller;
  const active = () => currentSession === session && !signal.aborted;

  function recover(error) {
    if (!active()) return;
    console.warn('[AI Shoes] Visitor session failed', error.name, error.message);
    cancelSession();
    transition('error');
  }

  transition('recording');
  try {
    const recording = await recordAudio({
      durationMs: config.RECORDING_DURATION_SECONDS * 1000,
      microphoneTimeoutMs: config.MICROPHONE_TIMEOUT_SECONDS * 1000,
      signal,
      onStart: () => view.startRecording(config.RECORDING_DURATION_SECONDS),
      onTick: view.updateRecording,
      onFinish: () => {
        if (!active()) return;
        transition('processing');
        session.timer = setTimeout(() => {
          recover(new DOMException('Generation timed out', 'TimeoutError'));
        }, config.GENERATION_TIMEOUT_SECONDS * 1000);
      },
    });

    if (!active()) return;
    const result = await requestShoes(recording, signal);
    if (!active()) return;
    if (result.kind === 'invalid') {
      transition('invalid');
      return;
    }
    if (result.kind !== 'success') throw new Error('Unexpected generation response');

    const image = await loadResultImage(result.entry.url, signal);
    if (!active()) return;
    galleryRequest?.abort();
    entries = [result.entry, ...entries.filter(entry => entry.id !== result.entry.id)];
    view.setGallery(entries);
    transition('result', { ...result.entry, image });
    void refreshGallery();
  } catch (error) {
    recover(error);
  } finally {
    if (currentSession === session) cancelSession();
  }
}

listenForButton({
  key: config.BUTTON_KEY,
  debounceMs: config.BUTTON_DEBOUNCE_MS,
  onPress: startSession,
});

function interruptSession() {
  if (currentSession) {
    cancelSession();
    transition('welcome');
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) interruptSession();
});
window.addEventListener('pagehide', interruptSession);
view.show('welcome');
void refreshGallery();
