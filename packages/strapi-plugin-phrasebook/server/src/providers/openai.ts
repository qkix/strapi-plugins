import type { PhrasebookConfig, Provider } from '../types';
import { ProviderError } from './errors';
import { postJson } from './http';
import { ANSWER_SCHEMA, buildSystemPrompt, buildUserMessage, readAnswer } from './prompt';

/**
 * Anything that speaks the chat completions API: OpenAI itself, a gateway, or
 * a model on your own machine through Ollama or LM Studio - which is the one
 * option here where the text never leaves the building.
 */
export const createOpenAi = (config: PhrasebookConfig): Provider => {
  const baseUrl = (config.baseUrl ?? 'https://api.openai.com/v1').replace(/\/+$/, '');

  return async (request) => {
    const answer = await postJson(
      `${baseUrl}/chat/completions`,
      config.apiKey ? { authorization: `Bearer ${config.apiKey}` } : {},
      {
        model: config.model,
        messages: [
          { role: 'system', content: buildSystemPrompt(request, config) },
          { role: 'user', content: buildUserMessage(request.segments) },
        ],
        response_format: {
          type: 'json_schema',
          json_schema: { name: 'translations', strict: true, schema: ANSWER_SCHEMA },
        },
      }
    );

    const choice = answer?.choices?.[0];
    if (choice?.message?.refusal) {
      throw new ProviderError('The model declined to translate this text.');
    }
    if (choice?.finish_reason === 'length') {
      throw new ProviderError('The translation was cut off because it is too long.');
    }
    return readAnswer(choice?.message?.content ?? '', request.segments.length);
  };
};
