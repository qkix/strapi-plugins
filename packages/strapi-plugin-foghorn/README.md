<p align="center">
  <img src="https://raw.githubusercontent.com/qkix/strapi-plugins/main/packages/strapi-plugin-foghorn/docs/logo.png" alt="Foghorn" width="120" />
</p>

<h1 align="center">Foghorn for Strapi</h1>

<p align="center">SEO in Strapi v5. <strong>See what search engines and social networks will show, while you write</strong>.</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@qkix/strapi-plugin-foghorn">
    <img alt="npm version" src="https://img.shields.io/npm/v/@qkix/strapi-plugin-foghorn.svg" />
  </a>
  <a href="https://www.npmjs.com/package/@qkix/strapi-plugin-foghorn">
    <img alt="npm downloads" src="https://img.shields.io/npm/dm/@qkix/strapi-plugin-foghorn.svg" />
  </a>
  <a href="https://github.com/qkix/strapi-plugins/blob/main/LICENSE">
    <img alt="license" src="https://img.shields.io/npm/l/@qkix/strapi-plugin-foghorn.svg" />
  </a>
  <a href="https://buymeacoffee.com/qkix">
    <img alt="Buy Me a Coffee" src="https://img.shields.io/badge/Buy%20Me%20a%20Coffee-support-FFDD00?logo=buymeacoffee&logoColor=black" />
  </a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/qkix/strapi-plugins/main/packages/strapi-plugin-foghorn/docs/foghorn.png" alt="The preview of an article as a search result and as a shared link, with a list of things to improve next to the form" width="900" />
</p>

- A panel next to the form lists what is missing or wrong. It changes as you type,
  before anything is saved.
- It reads the whole page: Better Blocks, Strapi's Blocks, markdown, HTML,
  components and dynamic zones.
- A missing title or description can be filled in from the entry with one click.
- The page is shown as a search result and as a shared link.
- It works with the `shared.seo` component that your project may already have.

Foghorn gives advice. It never blocks saving or publishing, and it gives no score:
nobody outside the search engines knows one.

## Install

```bash
npm install @qkix/strapi-plugin-foghorn
```

```ts
// config/plugins.ts
export default {
  foghorn: {
    enabled: true,
    config: {
      site: 'https://www.example.com',
    },
  },
};
```

Rebuild the admin panel. The **SEO** panel appears on every content type that has
somewhere to keep a title and a description for search engines.

## Where the title and description live

### In a component

Foghorn recognises a component by its fields, `metaTitle` and `metaDescription`,
whatever the component is called. It may be on the content type itself or inside a
dynamic zone. If the project has none, this is enough to start with:

```json
// src/components/shared/seo.json
{
  "collectionName": "components_shared_seos",
  "info": { "displayName": "seo", "icon": "search" },
  "attributes": {
    "metaTitle": { "type": "string" },
    "metaDescription": { "type": "text" },
    "metaImage": { "type": "media", "multiple": false, "allowedTypes": ["images"] },
    "metaRobots": { "type": "string" },
    "canonicalURL": { "type": "string" }
  }
}
```

Then add it to a content type as a single component, not a repeatable one.

| Field                              | What Foghorn does with it                                          |
| ---------------------------------- | ------------------------------------------------------------------ |
| `metaTitle`, `metaDescription`     | Required. Checks and shows them.                                   |
| `metaImage`                        | The image of a shared link.                                        |
| `metaRobots`                       | Warns when the page is hidden with `noindex` or `none`.            |
| `canonicalURL`                     | Checks that it is a whole address, and shows it in the preview.    |
| `openGraph`, with `ogTitle` in it  | Shown for shared links instead of the title, description or image. |
| `metaSocial`, with `socialNetwork` | The same, for projects that still have the older shape.            |

### In ordinary fields

A content type without such a component can say which of its fields do the job:

```ts
config: {
  fields: {
    'api::article.article': { title: 'title', description: 'excerpt', image: 'cover' },
  },
}
```

## What it checks

| What               | When it says something                                                   |
| ------------------ | ------------------------------------------------------------------------ |
| Title              | Missing, wider than a search result shows, or shorter than 20 characters |
| Description        | Missing, longer than 160 characters, or shorter than 50                  |
| Image for sharing  | Missing, or narrower than 600 px                                         |
| Visibility         | `noindex` is on                                                          |
| Canonical address  | Not a whole address                                                      |
| Images in the text | No alternative text                                                      |
| Headings           | Empty ones, skipped levels, more than one of level 1                     |

Search engines do not publish limits for length. These are the places where
results are cut off today.

An image without alternative text can be right, when it is only decoration. Foghorn
cannot tell, so it lists them and leaves the decision to you.

## Settings

All of them are optional.

| Option      | What it is                                                                                     |
| ----------- | ---------------------------------------------------------------------------------------------- |
| `site`      | The address of your site, for the previews                                                     |
| `siteName`  | The name shown above the address in a search result. The domain, when left out                 |
| `addresses` | Where entries live on the site, e.g. `{ 'api::page.page': '/{locale}/{slug}' }`                |
| `fields`    | Which fields hold the title, description and image, for content types without an SEO component |

In `addresses`, any field of the entry can stand in braces, and `{locale}` is the
language being edited.

## Coming from another SEO plugin

`@strapi/plugin-seo`, `@strapi-community/plugin-seo` and
`@notum-cz/strapi-plugin-seo` keep their data in the `shared.seo` component, which
belongs to your project and not to them. Remove the plugin, install Foghorn, and
leave the component where it is. There is nothing to migrate.

## Who can see it

Anybody who may open the entry. Foghorn reads the form in the browser and asks the
server only for the settings above, so it shows nobody a field that their role
hides. A hidden title or description is left out of the checks.

Nothing is sent anywhere. Foghorn calls no outside service.

## Limits

- **Your site still has to use the fields.** Strapi stores the title and
  description, and the site puts them in the page.
- **Foghorn sees the entry, not the finished page.** Headings and images that a
  template of your site adds are unknown to it, and so are related entries.
- **Custom blocks** added to Better Blocks are searched for nested blocks, but
  fields of their own are not understood.
- The previews are approximations. Search engines often choose another title or
  description.

## Requirements

Strapi 5, Node 20 to 26.

## Roadmap

What is worth building next, and what is not planned:
[ROADMAP.md](https://github.com/qkix/strapi-plugins/blob/main/packages/strapi-plugin-foghorn/ROADMAP.md).

## License

MIT.
