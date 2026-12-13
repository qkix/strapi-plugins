<p align="center">
  <img src="https://raw.githubusercontent.com/qkix/strapi-plugins/main/packages/strapi-plugin-phrasebook/docs/logo.png" alt="Phrasebook" width="120" />
</p>

<h1 align="center">Phrasebook for Strapi</h1>

<p align="center">Translate a document into another language with <strong>your own provider</strong> - and read it before it is saved.</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@qkix/strapi-plugin-phrasebook">
    <img alt="npm version" src="https://img.shields.io/npm/v/@qkix/strapi-plugin-phrasebook.svg" />
  </a>
  <a href="https://www.npmjs.com/package/@qkix/strapi-plugin-phrasebook">
    <img alt="npm downloads" src="https://img.shields.io/npm/dm/@qkix/strapi-plugin-phrasebook.svg" />
  </a>
  <a href="https://github.com/qkix/strapi-plugins/blob/main/LICENSE">
    <img alt="license" src="https://img.shields.io/npm/l/@qkix/strapi-plugin-phrasebook.svg" />
  </a>
  <a href="https://buymeacoffee.com/qkix">
    <img alt="Buy Me a Coffee" src="https://img.shields.io/badge/Buy%20Me%20a%20Coffee-support-FFDD00?logo=buymeacoffee&logoColor=black" />
  </a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/qkix/strapi-plugins/main/packages/strapi-plugin-phrasebook/docs/preview.png" alt="The Phrasebook preview in the Strapi edit view: each field of a page in English on the left and Polish on the right, with a checkbox per field, a note that one linked entry will be left out, and a Save as draft button" width="900" />
</p>

Open a document, pick a language, press **Translate**. You see the original and
the translation side by side, choose which fields to keep, and they are saved as
a draft in the other locale. Nothing is ever published for you.

It works on the free edition of Strapi 5, with an account you already have:
DeepL, Claude, or any API that speaks the OpenAI format - including a model
running on your own machine.

## Where your text goes

**The text of the document is sent to the provider you configure**, and to nobody
else. Phrasebook has no default provider, so until you name one nothing leaves
your server.

- Only prose is sent. Addresses, code samples, numbers, media and relations stay.
- Fields the person cannot read in the Content Manager are not sent either.
- The API key lives in the server configuration. It is never stored in the
  database or sent to the browser.

If the content may not leave your own network, use a
[local model](#a-local-model).

## Install

```sh
npm install @qkix/strapi-plugin-phrasebook
```

Turn on internationalization for the content types and fields you want to
translate, and add the languages under **Settings > Internationalization**. Then
choose a provider.

### DeepL

```ts
// config/plugins.ts
export default ({ env }) => ({
  phrasebook: {
    enabled: true,
    config: {
      provider: 'deepl',
      apiKey: env('DEEPL_API_KEY'),
    },
  },
});
```

Free and Pro keys both work; the right address follows from the key.

### Claude

```ts
config: {
  provider: 'anthropic',
  apiKey: env('ANTHROPIC_API_KEY'),
  // Optional. This is the default; a smaller model costs less.
  model: 'claude-opus-5-5',
}
```

### OpenAI, or anything compatible

```ts
config: {
  provider: 'openai',
  apiKey: env('OPENAI_API_KEY'),
  model: 'the-model-you-use',
}
```

The model has to support structured output (`response_format: json_schema`).

### A local model

The same provider, pointed at your own machine. With
[Ollama](https://ollama.com):

```ts
config: {
  provider: 'openai',
  baseUrl: 'http://localhost:11434/v1',
  model: 'the-model-you-pulled',
}
```

Small models lose formatting more often. When that happens Phrasebook says so
and saves nothing.

## What is translated

| Field                              | What happens                                                     |
| ---------------------------------- | ---------------------------------------------------------------- |
| Short and long text                | Translated, unless the whole line is a link, path or email       |
| Rich text                          | Translated; markdown and HTML around the words stay as they were |
| Blocks                             | Translated; formatting, links and inline code are kept           |
| [Better Blocks][bb]                | The same, plus captions, alt text, button labels and table cells |
| Components and dynamic zones       | Translated at any depth                                          |
| Media, numbers, dates, slugs, JSON | Copied as they are when the language is new                      |
| Relations                          | Carried over when the other entry exists in that language        |
| Fields that are not localized      | Left to Strapi, which shares them between languages              |

A language that already has text is treated with care: fields with something in
them start **unticked** and are marked _Replaces existing text_. Only the fields
you tick are written.

A relation that cannot be carried over is named in the preview. That is the case
when the linked entry has no version in the target language, and when it can
belong to only one entry at a time, so that moving it would take it away from the
original.

## Configuration

| Option         | Default | Meaning                                                                                   |
| -------------- | ------- | ----------------------------------------------------------------------------------------- |
| `provider`     | none    | `'deepl'`, `'anthropic'` or `'openai'`.                                                   |
| `apiKey`       | none    | Required for DeepL and Claude.                                                            |
| `model`        |         | Required for `openai`. Not used by DeepL.                                                 |
| `baseUrl`      |         | Another address for the same API: a gateway, a proxy or a local model.                    |
| `glossary`     | `[]`    | Names to keep exactly as written in every language.                                       |
| `instructions` | none    | Tone and terminology in plain words, for Claude and OpenAI-compatible models.             |
| `skipFields`   | `[]`    | Fields to copy instead of translating, as `uid.field`. A component's uid works too.       |
| `localeNames`  | `{}`    | What to call a locale when the code says too little, such as `{ en: 'EN-GB' }` for DeepL. |

```ts
config: {
  provider: 'anthropic',
  apiKey: env('ANTHROPIC_API_KEY'),
  glossary: ['Acme', 'Better Blocks'],
  instructions: 'Address the reader informally. A "cart" is a "koszyk", never a "wózek".',
  skipFields: ['api::product.product.sku', 'shared.seo.keywords'],
}
```

A glossary term is matched as a whole word and copied letter for letter, so in a
language with cases it will not be inflected.

## Permissions

**Settings > Roles > Plugins > Phrasebook > Translate content.** It is separate
from editing because every press costs money and sends text to another company.

It adds nothing to what the role can already do. A person who may not read a
field, or may not write a language, cannot do so through Phrasebook.

## How it avoids breaking the document

The provider never sees the document. It gets one paragraph at a time, with
everything that is not prose replaced by a numbered tag:

```text
stored   [{ "text": "a " }, { "text": "very", "bold": true }, { "text": " bad idea" }]
sent     a <g id="1">very</g> bad idea
```

Sending whole sentences gives a better translation than sending fragments, and
the tags make the answer checkable. If a tag, a link or a glossary term does not
come back, Phrasebook asks once more for that paragraph, and after that reports
an error. There is no partial save.

## Good to know

- It translates the **last saved draft**. Save first if you have just typed
  something.
- If the original changes between the preview and saving, you are asked to
  translate it again.
- Content types without draft and publish have no drafts, so saving is public at
  once. The preview says so.
- Slugs are copied. Adjust them by hand if your addresses are translated.
- Alternative text set in the Media Library belongs to the file and is shared by
  all languages, so it is not touched.
- HTML attributes such as `alt` and `title` inside rich text are not translated.
- One document and one language at a time.

## License

MIT

[bb]: https://github.com/qkix/strapi-plugins/tree/main/packages/strapi-plugin-better-blocks
