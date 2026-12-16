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
  PORT: 4173,
};

export function readConfig(env = process.env) {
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
    return [key, override];
  }));

  if (settings.PORT > 65_535) throw new Error('Invalid value for PORT');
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
