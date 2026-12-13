import type { PhrasebookConfig } from '../types';

const PROVIDERS = ['deepl', 'anthropic', 'openai'];

const isStringList = (value: unknown): boolean =>
  Array.isArray(value) && value.every((entry) => typeof entry === 'string');

export default {
  default: {
    /**
     * Who does the translating. Left out on purpose: text leaves the building,
     * so a project has to say where it goes. Until then the panel explains what
     * is missing and nothing is sent anywhere.
     */
    provider: undefined,
    /** Read it from the environment. It is never sent to the admin panel. */
    apiKey: undefined,
    model: undefined,
    baseUrl: undefined,

    /** Names that stay as they are in every language. */
    glossary: [],
    /** Tone and terminology, in plain words. DeepL does not take this. */
    instructions: undefined,
    /**
     * Fields to carry across untranslated, as `uid.field`. A component's uid
     * works too, and then it applies wherever that component is used.
     *
     *   skipFields: ['api::product.product.sku', 'shared.seo.keywords']
     */
    skipFields: [],
    /**
     * What to call a locale when talking to the provider, where the Strapi code
     * says too little: `{ en: 'EN-GB' }` for DeepL.
     */
    localeNames: {},
  } as PhrasebookConfig,

  validator(config: Partial<Record<keyof PhrasebookConfig, unknown>>) {
    if (config.provider !== undefined && !PROVIDERS.includes(config.provider as string)) {
      throw new Error(`[phrasebook] \`provider\` must be one of: ${PROVIDERS.join(', ')}.`);
    }
    if (config.provider === 'openai' && !config.model) {
      throw new Error('[phrasebook] the `openai` provider needs a `model`.');
    }
    if (config.provider === 'deepl' && config.instructions) {
      throw new Error('[phrasebook] DeepL does not take `instructions`. Use `glossary` instead.');
    }
    for (const key of ['glossary', 'skipFields'] as const) {
      if (config[key] !== undefined && !isStringList(config[key])) {
        throw new Error(`[phrasebook] \`${key}\` must be an array of strings.`);
      }
    }
  },
};
