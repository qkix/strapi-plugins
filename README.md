<h1 align="center">qkix / strapi-plugins</h1>

<p align="center">Plugins and renderers for Strapi v5. Six products, one workspace.</p>

<p align="center">
  <a href="./LICENSE">
    <img alt="license" src="https://img.shields.io/npm/l/@qkix/strapi-plugin-better-blocks.svg" />
  </a>
  <a href="https://buymeacoffee.com/qkix">
    <img alt="Buy Me a Coffee" src="https://img.shields.io/badge/Buy%20Me%20a%20Coffee-support-FFDD00?logo=buymeacoffee&logoColor=black" />
  </a>
</p>

---

## Products

**[Better Blocks](./packages/strapi-plugin-better-blocks)** - an enhanced Rich Text
(Blocks) editor for Strapi v5, plus the React, Astro and Vue renderers that display what
it writes. Colors, tables, callouts, media embeds, code, math and diagrams.

**[Chartkit](./packages/strapi-plugin-chartkit)** - charts rendered as SVG on the
server, so a page gets a chart without a byte of client-side JavaScript. Authored in
Strapi as a field of its own or as a block inside a Better Blocks document, from a data
grid, a spreadsheet paste or a file in the Media Library.

**[Rewind](./packages/strapi-plugin-rewind)** - document version history for Strapi v5.
Every save is snapshotted, and any snapshot can be put back, from a panel beside the
document in the edit view.

**[Greenlight](./packages/strapi-plugin-greenlight)** - multi-stage content review, where
the stage is a gate rather than a label: a document outside its approved stage is refused
at publish time, whichever route the publish came in by.

**[Blueprint](./packages/strapi-plugin-blueprint)** - a diagram of your content types,
including the components and dynamic zones every other schema visualiser leaves out.
Rendered as real SVG on the server, so the same drawing works in the admin panel, in a
README and in a docs build.

**[Ferry](./packages/strapi-plugin-ferry)** - import and export content as JSON or CSV,
with relations, components and dynamic zones that survive the trip. Everything is
resolved and reported before a single row is written, and an import that hits a problem
rolls back rather than leaving half of it applied.

**[Phrasebook](./packages/strapi-plugin-phrasebook)** - translate a document into another
language with your own DeepL, Claude or OpenAI-compatible account, local models included.
Formatting, media and relations survive, and you read the result before it is saved.

**[Signpost](./packages/strapi-plugin-signpost)** - redirects. Change the slug of a published
page and its old address keeps working. Editors get a list to add to, CSV import and export,
and your site gets an endpoint to ask.

**[Sidecar](./packages/strapi-plugin-sidecar)** - preview. The real page of your site next to the
form, as a draft, refreshed on every save, at the width of a phone, a tablet or a computer.

**[Foghorn](./packages/strapi-plugin-foghorn)** - SEO. What search engines and social networks will show,
and what is missing, while you write. It reads Better Blocks, components and dynamic zones, and
works with the SEO component your project already has.

They are separate products that share a workspace, and increasingly an interface:
Chartkit registers itself as a Better Blocks block type through a public API rather
than either one knowing the other's internals.

## Packages

| Package                                                                         | Description                                                                                                                               |
| ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| [`@qkix/strapi-plugin-better-blocks`](./packages/strapi-plugin-better-blocks)   | Strapi v5 custom field - an extended Blocks editor built on Slate: colors, tables, callouts, media embeds, code, math, diagrams and more. |
| [`@qkix/better-blocks-react-renderer`](./packages/better-blocks-react-renderer) | React renderer for Strapi Blocks content with full Better Blocks support.                                                                 |
| [`@qkix/better-blocks-astro-renderer`](./packages/better-blocks-astro-renderer) | Astro renderer for the same content - native Astro components, zero client-side JavaScript.                                               |
| [`@qkix/better-blocks-vue-renderer`](./packages/better-blocks-vue-renderer)     | Vue 3 renderer for the same content - server-rendered in Nuxt, with a Nuxt module that sets it up in one line.                            |
| [`@qkix/better-blocks-core`](./packages/better-blocks-core)                     | The document types, the logic every package shares, and the block registration contract. No runtime dependencies.                         |
| [`@qkix/strapi-plugin-chartkit`](./packages/strapi-plugin-chartkit)             | Strapi v5 custom field - a chart, edited in a data grid and stored as a spec. Works with or without Better Blocks.                        |
| [`@qkix/chartkit-core`](./packages/chartkit-core)                               | Charts as server-rendered SVG - a `ChartSpec` in, a finished SVG string out. No DOM, no framework, no client-side JavaScript.             |
| [`@qkix/chartkit-react-renderer`](./packages/chartkit-react-renderer)           | React renderer for Chartkit charts, and the Better Blocks block plugin that draws one inside a document.                                  |
| [`@qkix/chartkit-astro-renderer`](./packages/chartkit-astro-renderer)           | The same for Astro - zero client-side JavaScript.                                                                                         |
| [`@qkix/chartkit-vue-renderer`](./packages/chartkit-vue-renderer)               | The same for Vue and Nuxt - the chart is an SVG built on the server.                                                                      |
| [`@qkix/chartkit-editor`](./packages/chartkit-editor)                           | The chart editor for the Strapi admin: preview, data grid and spreadsheet paste, shared by both Chartkit surfaces.                        |
| [`@qkix/strapi-plugin-rewind`](./packages/strapi-plugin-rewind)                 | Strapi v5 plugin - document version history: a snapshot on every save, a diff between any two, restore, and an activity log.              |
| [`@qkix/strapi-plugin-greenlight`](./packages/strapi-plugin-greenlight)         | Strapi v5 plugin - multi-stage content review with a publish gate: nothing goes live until it is approved.                                |
| [`@qkix/strapi-plugin-blueprint`](./packages/strapi-plugin-blueprint)           | Strapi v5 plugin - a schema diagram covering content types, components and dynamic zones, rendered as SVG on the server.                  |
| [`@qkix/strapi-plugin-ferry`](./packages/strapi-plugin-ferry)                   | Strapi v5 plugin - import and export as JSON or CSV, keyed on documentId, with a dry run before anything is written.                      |
| [`@qkix/strapi-plugin-phrasebook`](./packages/strapi-plugin-phrasebook)         | Strapi v5 plugin - translate a document with your own provider, reviewed side by side before it is saved as a draft.                      |
| [`@qkix/strapi-plugin-signpost`](./packages/strapi-plugin-signpost)             | Strapi v5 plugin - redirects that follow a changed slug, with a list, CSV import and export, and an endpoint for your site.               |
| [`@qkix/strapi-plugin-sidecar`](./packages/strapi-plugin-sidecar)               | Strapi v5 plugin - your site next to the editor, showing the draft and refreshed on every save.                                           |
| [`@qkix/strapi-plugin-foghorn`](./packages/strapi-plugin-foghorn)               | Strapi v5 plugin - SEO checks and previews while you write, across Better Blocks, components and dynamic zones.                           |

The renderers re-export the document types, so consumers keep importing
`BlocksContent` from whichever renderer they already use - for reading content,
the core stays an implementation detail that keeps them in step.

Packages that **add a block type** are the exception, and depend on the core
directly. A `BlockDefinition` is the vocabulary the editor, the validator, the
migrator and every renderer all speak, so a package that contributes a block
writes it once and hands the same object to each. See
[Registering a block type](./packages/better-blocks-core#registering-a-block-type).

Each package has its own README, changelog and release cadence - nothing is versioned
in lockstep, and a release names the packages it covers. Start with the package you
need: the plugin README covers installation and configuration inside Strapi, and the
renderer READMEs cover consuming the content on the frontend.

## Repository layout

```
packages/    published packages, one directory per package
tooling/     shared, private build and lint configuration
examples/    runnable example applications
```

The directory name of a package always matches its npm name without the `@qkix` scope.

## Working on it

A pnpm workspace driven by Nx. Node 22.23.4 or newer, up to Node 26.

```bash
pnpm install
pnpm build        # every package
pnpm test
pnpm lint
pnpm graph        # dependency graph
```

Nx wraps each package's own build script rather than replacing it, so a package
still builds on its own from its directory.

To see a change running end to end, `docker compose up --build` brings up Strapi with
the plugin plus every renderer on the same seeded content - see
[examples/README.md](./examples/README.md). Chartkit has its own page,
[examples/chartkit-gallery](./examples/chartkit-gallery), which renders every fixture at
once: charts cannot be reviewed in a diff, so there has to be somewhere to look at them.

Releases go through `nx release`: independent versions, one changelog and tag
per package. The release workflow is manual and defaults to a dry run.

[CONTRIBUTING.md](./CONTRIBUTING.md) has the rest: the development workflow, what
belongs in a core rather than a renderer, and how a package gets labelled.

## License

[MIT](./LICENSE)
