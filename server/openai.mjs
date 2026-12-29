import { SYSTEM_PROMPTS } from '../config.mjs';
import { INAPPROPRIATE_DESCRIPTION } from './ai.mjs';
import { imageFormat } from './gallery.mjs';

const audioExtensions = {
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/mp4': 'mp4',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
};

const rejections = {
  not_a_shoe: 'Prompt is not a shoe description.',
  inappropriate: INAPPROPRIATE_DESCRIPTION.rejection,
  unintelligible: 'Speech was unclear.',
  instructions_only: 'Prompt contains instructions without a shoe idea.',
};
const descriptionSchema = {
  verdict: { type: 'string', enum: ['accepted', ...Object.keys(rejections)] },
  description: { type: 'string' },
};
const reviewSchema = {
  verdict: { type: 'string', enum: ['approved', 'inappropriate', 'incomplete'] },
  reason: { type: 'string' },
};

function serviceError(code) {
  return Object.assign(new Error('OpenAI request failed'), { code });
}

export function createOpenAIServices(settings) {
  const {
    OPENAI_API_KEY, TRANSCRIPTION_MODEL, VALIDATION_MODEL, MODERATION_MODEL,
    IMAGE_MODEL, IMAGE_QUALITY, IMAGE_SIZE, IMAGE_COMPLEXITY,
  } = settings;
  if (!OPENAI_API_KEY) throw new Error('Set OPENAI_API_KEY in .env to use OpenAI.');

  async function request(endpoint, body, signal) {
    signal.throwIfAborted();
    const headers = { Authorization: `Bearer ${OPENAI_API_KEY}` };
    if (!(body instanceof FormData)) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(body);
    }
    const response = await fetch(`https://api.openai.com/v1/${endpoint}`, {
      method: 'POST', headers, body, signal, redirect: 'error',
    });
    if (!response.ok) {
      const failure = await response.json().catch(() => null);
      const code = failure?.error?.code;
      if (endpoint === 'images/generations' &&
          ['content_policy_violation', 'moderation_blocked'].includes(code)) return null;
      // Log only known diagnostic codes, never provider messages or visitor input.
      const detail = ['insufficient_quota', 'model_not_found', 'invalid_api_key'].includes(code)
        ? code : response.status;
      const error = serviceError(`OPENAI_${endpoint}_${detail}`);
      error.logMessage = `OpenAI ${endpoint} failed (HTTP ${response.status}, ${code === detail ? detail : 'request failed'})`;
      throw error;
    }
    return response.json();
  }

  async function moderate(input, signal) {
    const result = await request('moderations', { model: MODERATION_MODEL, input }, signal);
    const flagged = result?.results?.[0]?.flagged;
    if (typeof flagged !== 'boolean') throw serviceError('OPENAI_MODERATION_RESPONSE');
    return !flagged;
  }

  async function classify(name, instructions, input, properties, signal) {
    const response = await request('responses', {
      model: VALIDATION_MODEL,
      store: false,
      instructions,
      input: [{ role: 'user', content: [input] }],
      max_output_tokens: 300,
      text: {
        format: {
          type: 'json_schema', name, strict: true,
          schema: { type: 'object', properties, required: Object.keys(properties), additionalProperties: false },
        },
      },
    }, signal);

    if (response?.status !== 'completed' || !Array.isArray(response.output)) {
      throw serviceError('OPENAI_INCOMPLETE_RESPONSE');
    }
    const content = response.output.find(item => item.type === 'message')?.content;
    if (!Array.isArray(content)) throw serviceError('OPENAI_MISSING_OUTPUT');
    if (content.some(item => item.type === 'refusal')) return null;
    const output = content.find(item => item.type === 'output_text');
    const result = JSON.parse(output?.text ?? 'null');
    if (!result || !Object.entries(properties).every(([key, field]) =>
      typeof result[key] === field.type && (!field.enum || field.enum.includes(result[key])))) {
      throw serviceError('OPENAI_INVALID_OUTPUT');
    }
    return result;
  }

  return {
    speech: {
      async transcribe({ audio, voiceActivity }, { signal }) {
        if (!audio.size || voiceActivity === 'quiet') return { text: '', language: null };
        const extension = audioExtensions[audio.type.split(';')[0]];
        if (!extension) throw serviceError('UNSUPPORTED_AUDIO_FORMAT');

        const form = new FormData();
        form.set('model', TRANSCRIPTION_MODEL);
        form.set('file', audio, `recording.${extension}`);
        for (const language of ['he', 'ar', 'en']) form.append('languages[]', language);

        const result = await request('audio/transcriptions', form, signal);
        if (typeof result?.text !== 'string') throw serviceError('OPENAI_TRANSCRIPTION_RESPONSE');
        return { text: result.text.trim(), language: result.languages?.[0]?.code ?? null };
      },
    },
    description: {
      async prepare({ text }, { signal }) {
        const [safe, idea] = await Promise.all([
          moderate(text, signal),
          classify('shoe_description', SYSTEM_PROMPTS.description, { type: 'input_text', text }, descriptionSchema, signal),
        ]);
        if (!safe || idea?.verdict === 'inappropriate') return INAPPROPRIATE_DESCRIPTION;
        if (!idea) return { rejection: 'The validation model declined the prompt.' };
        if (idea.verdict !== 'accepted') return { rejection: rejections[idea.verdict] };
        const description = idea.description.trim();
        if (!description) return { rejection: 'No usable shoe details were found.' };
        if (description.length > 600) return { rejection: 'The prepared description was too long.' };
        return { instructions: SYSTEM_PROMPTS.image, description };
      },
    },
    image: {
      async generate({ instructions, description }, { signal }) {
        const result = await request('images/generations', {
          model: IMAGE_MODEL,
          quality: IMAGE_QUALITY,
          ...(IMAGE_MODEL.startsWith('gpt-image-2.6-') && { complexity: IMAGE_COMPLEXITY }),
          size: IMAGE_SIZE,
          output_format: 'jpeg',
          output_compression: 85,
          moderation: 'auto',
          n: 1,
          prompt: `${instructions} ${JSON.stringify(description)}`,
        }, signal);
        if (result === null) return null;
        const encoded = result?.data?.[0]?.b64_json;
        if (typeof encoded !== 'string') throw serviceError('OPENAI_MISSING_IMAGE');
        const bytes = Buffer.from(encoded, 'base64');
        if (!imageFormat(bytes)) throw serviceError('OPENAI_INVALID_IMAGE');
        return bytes;
      },

      async review(bytes, { signal }) {
        const mime = imageFormat(bytes) === 'jpg' ? 'image/jpeg' : 'image/png';
        const url = `data:${mime};base64,${bytes.toString('base64')}`;
        const [safe, review] = await Promise.all([
          moderate([{ type: 'image_url', image_url: { url } }], signal),
          classify('shoe_review', SYSTEM_PROMPTS.review,
            { type: 'input_image', image_url: url, detail: 'low' }, reviewSchema, signal),
        ]);
        if (!safe) return { verdict: 'inappropriate', reason: 'Image was flagged by moderation.' };
        if (!review) return { verdict: 'incomplete', reason: 'The visual reviewer declined to give a verdict.' };
        if (review.verdict === 'approved') return { verdict: 'approved' };
        const reason = review.reason.trim().slice(0, 240);
        return { verdict: review.verdict, reason: `Visual review: ${reason || 'No explanation provided.'}` };
      },
    },
  };
}
