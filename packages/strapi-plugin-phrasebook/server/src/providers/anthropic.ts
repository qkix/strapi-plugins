import Anthropic from '@anthropic-ai/sdk';

import type { PhrasebookConfig, Provider } from '../types';
import { explainStatus, ProviderError } from './errors';
import { ANSWER_SCHEMA, buildSystemPrompt, buildUserMessage, readAnswer } from './prompt';

const DEFAULT_MODEL = 'claude-opus-5-5';

/**
 * Models that can hand a declined request to another one within the same call.
 * Safety classifiers have false positives, and an article about medicine or
 * security is exactly the sort of content that meets them.
 */
const HAS_FALLBACK = /^claude-(?:opus-5|sonnet-5-5|fable-5-[12])/;

export const createAnthropic = (config: PhrasebookConfig): Provider => {
  const client = new Anthropic({ apiKey: config.apiKey, baseURL: config.baseUrl });
  const model = config.model ?? DEFAULT_MODEL;

  return async (request) => {
    let message: Anthropic.Beta.BetaMessage;
    try {
      message = await client.beta.messages
        .stream({
          model,
          max_tokens: 64_000,
          system: buildSystemPrompt(request, config),
          messages: [{ role: 'user', content: buildUserMessage(request.segments) }],
          output_config: { format: { type: 'json_schema', schema: ANSWER_SCHEMA } },
          ...(HAS_FALLBACK.test(model)
            ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const }
            : {}),
        })
        .finalMessage();
    } catch (cause) {
      if (cause instanceof Anthropic.APIError) {
        throw new ProviderError(explainStatus(cause.status), { cause });
      }
      throw cause;
    }

    if (message.stop_reason === 'refusal') {
      throw new ProviderError('Claude declined to translate this text.');
    }
    if (message.stop_reason === 'max_tokens') {
      throw new ProviderError('The translation was cut off because it is too long.');
    }

    const answer = message.content
      .map((block) => (block.type === 'text' ? block.text : ''))
      .join('');
    return readAnswer(answer, request.segments.length);
  };
};
