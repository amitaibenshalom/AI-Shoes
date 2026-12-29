import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

// Edit these defaults for the installation, or override them with environment variables.
const defaults = {
  RECORDING_DURATION_SECONDS: 10,
  RESULT_TIMEOUT_SECONDS: 30,
  INVALID_TIMEOUT_SECONDS: 6,
  ERROR_TIMEOUT_SECONDS: 5,
  MICROPHONE_TIMEOUT_SECONDS: 12,
  GENERATION_TIMEOUT_SECONDS: 60,
  MOCK_GENERATION_DELAY_SECONDS: 4,
  BUTTON_KEY: '1',
  BUTTON_DEBOUNCE_MS: 300,
  MAX_GALLERY_IMAGES: 100,
  MOCK_MODE: true,
  TRANSCRIPTION_MODEL: 'gpt-transcribe',
  VALIDATION_MODEL: 'gpt-5.4-nano',
  MODERATION_MODEL: 'omni-moderation-latest',
  IMAGE_MODEL: 'gpt-image-2.5-flare',
  IMAGE_QUALITY: 'low',
  IMAGE_COMPLEXITY: 'low', // GPT Image 2.6 only
  IMAGE_SIZE: '1024x1024',
  PORT: 4173,
};

function environment() {
  let local = {};
  try {
    local = parseEnv(readFileSync(new URL('./.env', import.meta.url), 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  // Keep file-based credentials out of the environment inherited by Chromium.
  return { ...local, ...process.env };
}

function validImageSize(size) {
  if (size === 'auto') return true;
  const dimensions = /^(\d{1,4})x(\d{1,4})$/.exec(size);
  if (!dimensions) return false;
  const width = Number(dimensions[1]);
  const height = Number(dimensions[2]);
  return width % 16 === 0 && height % 16 === 0 &&
    Math.max(width, height) <= 3840 && Math.max(width, height) <= 3 * Math.min(width, height) &&
    width * height >= 655_360 && width * height <= 8_294_400;
}

export function readConfig(env = environment()) {
  const settings = Object.fromEntries(Object.entries(defaults).map(([key, value]) => {
    const override = env[key];
    if (override === undefined) return [key, value];

    if (typeof value === 'number') {
      const number = Number(override);
      const zeroAllowed = key === 'MOCK_GENERATION_DELAY_SECONDS' || key === 'BUTTON_DEBOUNCE_MS';
      if (!/^\d+$/.test(override) || !Number.isSafeInteger(number) ||
          number < (zeroAllowed ? 0 : 1)) {
        throw new Error(`Invalid value for ${key}`);
      }
      return [key, number];
    }

    if (typeof value === 'boolean') {
      if (override !== 'true' && override !== 'false') throw new Error(`Invalid value for ${key}`);
      return [key, override === 'true'];
    }

    if (!override.trim()) throw new Error(`Invalid value for ${key}`);
    return [key, override.trim()];
  }));

  if (settings.PORT > 65_535) throw new Error('Invalid value for PORT');
  if (!['low', 'medium', 'high', 'xhigh', 'max', 'auto'].includes(settings.IMAGE_QUALITY)) {
    throw new Error('Invalid IMAGE_QUALITY');
  }
  if (!['low', 'medium', 'high'].includes(settings.IMAGE_COMPLEXITY)) {
    throw new Error('Invalid IMAGE_COMPLEXITY');
  }
  if (!validImageSize(settings.IMAGE_SIZE)) throw new Error('Invalid IMAGE_SIZE');

  const apiKey = env.OPENAI_API_KEY?.trim();
  if (env.MOCK_MODE === undefined && apiKey) settings.MOCK_MODE = false;
  if (!settings.MOCK_MODE) {
    if (!apiKey) throw new Error('Set OPENAI_API_KEY in .env to use OpenAI.');
    settings.OPENAI_API_KEY = apiKey;
  }
  return settings;
}

export function browserConfig(settings, development) {
  const {
    RECORDING_DURATION_SECONDS, RESULT_TIMEOUT_SECONDS, INVALID_TIMEOUT_SECONDS,
    ERROR_TIMEOUT_SECONDS, MICROPHONE_TIMEOUT_SECONDS, GENERATION_TIMEOUT_SECONDS,
    BUTTON_KEY, BUTTON_DEBOUNCE_MS, MOCK_MODE,
  } = settings;

  return {
    RECORDING_DURATION_SECONDS, RESULT_TIMEOUT_SECONDS, INVALID_TIMEOUT_SECONDS,
    ERROR_TIMEOUT_SECONDS, MICROPHONE_TIMEOUT_SECONDS, GENERATION_TIMEOUT_SECONDS,
    BUTTON_KEY, BUTTON_DEBOUNCE_MS, MOCK_MODE, DEVELOPMENT: development,
  };
}
