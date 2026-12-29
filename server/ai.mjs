import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { SYSTEM_PROMPTS } from '../config.mjs';

export const INAPPROPRIATE_DESCRIPTION = Object.freeze({
  kind: 'inappropriate',
  rejection: 'Prompt is inappropriate for public display.',
});

export const MOCK_OUTCOMES = new Set(['auto', 'success', 'invalid', 'inappropriate', 'incomplete', 'error']);

export function createMockServices({ examplePath, delayMs }) {
  return {
    speech: {
      async transcribe({ audio, voiceActivity, scenario }, { signal }) {
        if (scenario === 'error') {
          await delay(delayMs, undefined, { signal });
          throw Object.assign(new Error('Simulated AI service failure'), { code: 'MOCK_FAILURE' });
        }
        if (audio.size === 0 || (scenario === 'auto' && voiceActivity === 'quiet')) {
          await delay(delayMs, undefined, { signal });
          return { text: '', language: null };
        }
        if (scenario === 'invalid') {
          await delay(delayMs, undefined, { signal });
          return { text: 'What time is it?', language: 'en', rejection: 'Prompt is not a shoe description.' };
        }
        if (scenario === 'inappropriate') {
          await delay(delayMs, undefined, { signal });
          return { text: 'Shoes with rude words on them.', language: 'en', ...INAPPROPRIATE_DESCRIPTION };
        }
        return {
          text: 'Unicorn sneakers with ice cream soles, rainbow manes, and tiny wings.',
          language: 'en',
        };
      },
    },
    description: {
      async prepare({ text, rejection, kind }) {
        if (rejection) return { rejection, kind };
        return { instructions: SYSTEM_PROMPTS.image, description: text };
      },
    },
    image: {
      async generate(_prompt, { signal }) {
        await delay(delayMs, undefined, { signal });
        return readFile(examplePath, { signal });
      },
      async review(_bytes, { scenario }) {
        if (scenario === 'incomplete') return { verdict: 'incomplete', reason: 'Simulated incomplete pair.' };
        return { verdict: 'approved' };
      },
    },
  };
}

export async function generateShoes(services, input, signal, log = () => {}) {
  signal.throwIfAborted();
  const transcript = await services.speech.transcribe(input, { signal });
  signal.throwIfAborted();
  const text = transcript.text.trim();
  log(text ? `Recognized text: ${text}` : 'No speech recognized.');
  if (!text) {
    log('Validation failed: No speech recognized.');
    return { kind: 'invalid' };
  }
  const prompt = await services.description.prepare(transcript, { signal });
  signal.throwIfAborted();
  if (prompt.rejection) {
    log(`Validation failed: ${prompt.rejection}`);
    return { kind: prompt.kind ?? 'invalid' };
  }
  log('Validation passed.');

  log('Generating image...');
  const started = performance.now();
  let bytes;
  try {
    bytes = await services.image.generate(prompt, { signal });
  } catch (error) {
    log(`Image generation stopped after ${((performance.now() - started) / 1000).toFixed(2)} seconds.`);
    throw error;
  }
  signal.throwIfAborted();
  const seconds = ((performance.now() - started) / 1000).toFixed(2);
  if (!bytes) {
    log(`Image generation blocked by the provider after ${seconds} seconds.`);
    return { kind: 'inappropriate' };
  }
  log(`Image generated in ${seconds} seconds.`);
  const review = await services.image.review(bytes, { signal, scenario: input.scenario });
  signal.throwIfAborted();
  if (review.verdict !== 'approved') {
    log(`Image rejected: ${review.reason}`);
    return { kind: 'rejected', retry: review.verdict, bytes };
  }
  log('Image review passed.');
  return { kind: 'approved', bytes };
}
