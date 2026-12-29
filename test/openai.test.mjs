import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { browserConfig, readConfig } from '../config.mjs';
import { generateShoes } from '../server/ai.mjs';
import { createOpenAIServices } from '../server/openai.mjs';

const settings = readConfig({ OPENAI_API_KEY: 'test-key' });
const audio = new Blob(['test audio'], { type: 'audio/webm;codecs=opus' });
const example = await readFile(new URL('../assets/unicorn-example-shoes.png', import.meta.url));

function run(t, options = {}) {
  const calls = [];
  const messages = [];
  const signal = new AbortController().signal;
  const transcript = options.transcript ?? 'נעליים מעננים עם שרוכים צבעוניים';
  const description = 'Cloud shoes with multicolored laces';
  const response = data => Response.json(data);

  t.mock.method(globalThis, 'fetch', async (url, request) => {
    assert.equal(request.signal, signal);
    assert.equal(request.headers.Authorization, 'Bearer test-key');
    const endpoint = url.replace('https://api.openai.com/v1/', '');
    const body = request.body instanceof FormData ? request.body : JSON.parse(request.body);
    calls.push({ endpoint, body });
    if (endpoint === 'audio/transcriptions') return response({ text: transcript });
    if (endpoint === 'moderations') {
      const flagged = typeof body.input === 'string' ? options.flagText : options.flagImage;
      return response({ results: [{ flagged: flagged ?? false }] });
    }
    if (endpoint === 'images/generations') {
      if (options.blockImage) {
        return Response.json({ error: { code: 'content_policy_violation' } }, { status: 400 });
      }
      return response({ data: [{ b64_json: options.image ?? example.toString('base64') }] });
    }
    assert.equal(endpoint, 'responses');
    const review = body.text.format.name === 'shoe_review';
    const output = review
      ? { verdict: options.reviewVerdict ?? 'approved', reason: options.reason ?? '' }
      : { verdict: options.verdict ?? 'accepted', description };
    const content = options.refuse || (review && options.refuseReview)
      ? { type: 'refusal' } : { type: 'output_text', text: JSON.stringify(output) };
    return response({ status: 'completed', output: [{ type: 'message', content: [content] }] });
  });

  return {
    calls, description, messages,
    result: generateShoes(createOpenAIServices(settings), {
      audio, voiceActivity: options.voiceActivity ?? 'voice',
    }, signal, message => messages.push(message)),
  };
}

test('the key enables live mode and stays out of the browser configuration', () => {
  assert.equal(readConfig({}).MOCK_MODE, true);
  assert.equal(settings.MOCK_MODE, false);
  assert.equal(readConfig({ OPENAI_API_KEY: 'test-key', MOCK_MODE: 'true' }).MOCK_MODE, true);
  assert.throws(() => readConfig({ MOCK_MODE: 'false' }), /OPENAI_API_KEY/);
  assert.throws(() => readConfig({ IMAGE_SIZE: '512x512' }), /IMAGE_SIZE/);
  assert.throws(() => readConfig({ IMAGE_QUALITY: 'bad' }), /IMAGE_QUALITY/);
  assert.doesNotMatch(JSON.stringify(browserConfig(settings, false)), /test-key|OPENAI_API_KEY/);
});

test('the pipeline transcribes, validates, generates, and approves the image', async t => {
  const { calls, result, description, messages } = run(t);
  assert.deepEqual(await result, { kind: 'approved', bytes: example });
  assert.deepEqual(calls.map(call => call.endpoint), [
    'audio/transcriptions', 'moderations', 'responses', 'images/generations', 'moderations', 'responses',
  ]);
  const [speech, textCheck, validation, image, imageCheck, review] = calls.map(call => call.body);
  assert.equal(speech.get('model'), settings.TRANSCRIPTION_MODEL);
  assert.equal(speech.get('file').name, 'recording.webm');
  assert.deepEqual(speech.getAll('languages[]'), ['he', 'ar', 'en']);
  assert.equal(validation.input[0].content[0].text, textCheck.input);
  assert.equal(validation.store, false);
  assert.equal(review.store, false);
  assert.deepEqual(review.text.format.schema.required, ['verdict', 'reason']);
  assert.equal(image.model, settings.IMAGE_MODEL);
  assert.equal(image.model, 'gpt-image-2.5-flare');
  assert.ok(!('complexity' in image));
  assert.equal(image.quality, 'low');
  assert.equal(image.size, '1024x1024');
  assert.equal(image.output_format, 'jpeg');
  assert.ok(image.prompt.includes(description));
  assert.ok(!image.prompt.includes(textCheck.input));
  assert.equal(review.input[0].content[0].image_url, imageCheck.input[0].image_url.url);
  assert.deepEqual(messages.slice(0, 3), [
    'Recognized text: נעליים מעננים עם שרוכים צבעוניים', 'Validation passed.', 'Generating image...',
  ]);
  assert.match(messages[3], /^Image generated in \d+\.\d{2} seconds\.$/);
  assert.equal(messages[4], 'Image review passed.');
});

test('quiet input, unrelated speech and refusals use the regular retry screen', async t => {
  for (const [options, reason] of [
    [{ voiceActivity: 'quiet' }, 'No speech recognized.'],
    [{ transcript: '  ' }, 'No speech recognized.'],
    [{ verdict: 'not_a_shoe' }, 'Prompt is not a shoe description.'],
    [{ verdict: 'unintelligible' }, 'Speech was unclear.'],
    [{ refuse: true }, 'The validation model declined the prompt.'],
  ]) {
    const { calls, result, messages } = run(t, options);
    assert.deepEqual(await result, { kind: 'invalid' });
    assert.equal(messages.at(-1), `Validation failed: ${reason}`);
    assert.ok(!calls.some(call => call.endpoint === 'images/generations'));
    if (options.voiceActivity === 'quiet') assert.equal(calls.length, 0);
    t.mock.restoreAll();
  }
});

test('inappropriate descriptions use the family-friendly retry screen without generating an image', async t => {
  for (const options of [{ verdict: 'inappropriate' }, { flagText: true }]) {
    const { calls, result, messages } = run(t, options);
    assert.deepEqual(await result, { kind: 'inappropriate' });
    assert.equal(messages.at(-1), 'Validation failed: Prompt is inappropriate for public display.');
    assert.deepEqual(calls.map(call => call.endpoint), ['audio/transcriptions', 'moderations', 'responses']);
    t.mock.restoreAll();
  }
});

test('provider blocks use the family-friendly retry without a file or further API calls', async t => {
  const { result, calls } = run(t, { blockImage: true });
  assert.deepEqual(await result, { kind: 'inappropriate' });
  assert.deepEqual(calls.map(call => call.endpoint), ['audio/transcriptions', 'moderations', 'responses', 'images/generations']);
});

test('malformed images and unknown review verdicts fail closed', async t => {
  await assert.rejects(run(t, { image: 'bad' }).result, { code: 'OPENAI_INVALID_IMAGE' });
  t.mock.restoreAll();
  await assert.rejects(run(t, { reviewVerdict: 'unknown' }).result, { code: 'OPENAI_INVALID_OUTPUT' });
});

test('review rejections select the retry screen and log their reason in the existing call', async t => {
  for (const [options, retry, reason] of [
    [{ reviewVerdict: 'incomplete', reason: '  Only one shoe is visible.  ' }, 'incomplete', 'Visual review: Only one shoe is visible.'],
    [{ reviewVerdict: 'inappropriate', reason: '  ' }, 'inappropriate', 'Visual review: No explanation provided.'],
    [{ refuseReview: true }, 'incomplete', 'The visual reviewer declined to give a verdict.'],
    [{ flagImage: true, reviewVerdict: 'incomplete' }, 'inappropriate', 'Image was flagged by moderation.'],
  ]) {
    const { result, messages, calls } = run(t, options);
    assert.deepEqual(await result, { kind: 'rejected', retry, bytes: example });
    assert.equal(messages.at(-1), `Image rejected: ${reason}`);
    assert.equal(calls.length, 6);
    assert.equal(calls.filter(call => call.body.text?.format?.name === 'shoe_review').length, 1);
    t.mock.restoreAll();
  }
});
