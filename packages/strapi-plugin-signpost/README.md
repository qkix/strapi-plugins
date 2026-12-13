<p align="center">
  <img src="https://raw.githubusercontent.com/qkix/strapi-plugins/main/packages/strapi-plugin-signpost/docs/logo.png" alt="Signpost" width="120" />
</p>

<h1 align="center">Signpost for Strapi</h1>

<p align="center">Redirects for Strapi v5. Change a slug, and <strong>the old address keeps working</strong>.</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@qkix/strapi-plugin-signpost">
    <img alt="npm version" src="https://img.shields.io/npm/v/@qkix/strapi-plugin-signpost.svg" />
  </a>
  <a href="https://www.npmjs.com/package/@qkix/strapi-plugin-signpost">
    <img alt="npm downloads" src="https://img.shields.io/npm/dm/@qkix/strapi-plugin-signpost.svg" />
  </a>
  <a href="https://github.com/qkix/strapi-plugins/blob/main/LICENSE">
    <img alt="license" src="https://img.shields.io/npm/l/@qkix/strapi-plugin-signpost.svg" />
  </a>
  <a href="https://buymeacoffee.com/qkix">
    <img alt="Buy Me a Coffee" src="https://img.shields.io/badge/Buy%20Me%20a%20Coffee-support-FFDD00?logo=buymeacoffee&logoColor=black" />
  </a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/qkix/strapi-plugins/main/packages/strapi-plugin-signpost/docs/redirects.png" alt="The list of redirects: old address, new address, permanent or temporary, whether it was added by hand, imported or made when a page moved, and a switch for each" width="900" />
</p>

- A published page that gets a new slug leaves a redirect behind.
- Editors add, change and switch off redirects under **Redirects**.
- A whole list comes in from a CSV file, after a preview.
- Circles are refused, and a page that moved three times is one jump away.

**Strapi does not serve your website, so it cannot redirect your visitors.**
Signpost keeps the list, and [your site asks it](#connect-your-site) where an
address went. Until you add those few lines, nothing happens on the site.

## Install

```bash
npm install @qkix/strapi-plugin-signpost
```

```ts
// config/plugins.ts
export default {
  signpost: {
    enabled: true,
    config: {
      addresses: {
        'api::page.page': '/{slug}',
        'api::article.article': '/{locale}/blog/{slug}',
      },
    },
  },
};
```

`addresses` says where the entries of a content type live on your site. It is
what lets Signpost notice that one has moved. Without it you still have the list,
and add to it by hand.

Put any field of the entry between braces, or use a function when a pattern is
not enough:

```ts
addresses: {
  // The default language has no prefix.
  'api::page.page': ({ locale, slug }) => (locale === 'en' ? `/${slug}` : `/${locale}/${slug}`),
},
```

Return `null` for an entry that has no page of its own.

## Connect your site

Ask Signpost when a page is **not found**. Pages that exist then cost nothing
extra, and a redirect can never hide one.

```
GET /api/signpost/lookup?path=/old-page

{ "data": { "target": "/new-page", "status": 301 } }
```

`data` is `null` when the address has not moved. The endpoint is open: it tells
nothing that a visitor to the site could not find out.

### Next.js

```tsx
// app/[...path]/page.tsx
import { notFound, permanentRedirect, redirect } from 'next/navigation';

export default async function Page({ params }: { params: Promise<{ path: string[] }> }) {
  const path = `/${(await params).path.join('/')}`;
  const page = await getPage(path); // however you load a page

  if (!page) {
    const answer = await fetch(
      `${process.env.STRAPI_URL}/api/signpost/lookup?path=${encodeURIComponent(path)}`,
      { cache: 'no-store' }
    );
    const { data: moved } = await answer.json();
    if (!moved) notFound();
    if (moved.status === 301) permanentRedirect(moved.target);
    redirect(moved.target);
  }

  return <h1>{page.title}</h1>;
}
```

Next.js answers with 308 and 307, which search engines treat like 301 and 302.

### Nuxt

```vue
<!-- pages/[...path].vue -->
<script setup lang="ts">
const { strapiUrl } = useRuntimeConfig().public;
const route = useRoute();
const page = await getPage(route.path); // however you load a page

if (!page) {
  const { data } = await useFetch<{ data: { target: string; status: 301 | 302 } | null }>(
    `${strapiUrl}/api/signpost/lookup`,
    { query: { path: route.path } }
  );
  const moved = data.value?.data;
  if (!moved) throw createError({ statusCode: 404, statusMessage: 'Not found', fatal: true });
  await navigateTo(moved.target, { redirectCode: moved.status, external: true });
}
</script>
```

### Astro

For pages rendered on demand:

```astro
---
// src/pages/[...path].astro
export const prerender = false;

const page = await getPage(Astro.url.pathname); // however you load a page

if (!page) {
  const answer = await fetch(
    `${import.meta.env.STRAPI_URL}/api/signpost/lookup?path=${encodeURIComponent(Astro.url.pathname)}`
  );
  const { data: moved } = await answer.json();
  if (moved) return Astro.redirect(moved.target, moved.status);
  return new Response('Not found', { status: 404 });
}
---

<h1>{page.title}</h1>
```

### Sites built ahead of time

A static site needs the whole list while it is being built:

```
GET /api/signpost/redirects

{ "data": [{ "source": "/old-page", "target": "/new-page", "status": 301 }] }
```

This one is not open, because the full list can give away pages you have not
announced. Use an API token, or allow it for a role under _Settings > Users &
Permissions_. With Astro:

```js
// astro.config.mjs
const answer = await fetch(`${process.env.STRAPI_URL}/api/signpost/redirects`, {
  headers: { Authorization: `Bearer ${process.env.STRAPI_TOKEN}` },
});
const { data } = await answer.json();

export default defineConfig({
  redirects: Object.fromEntries(
    data.map(({ source, target, status }) => [decodeURI(source), { status, destination: target }])
  ),
});
```

New redirects then work from the next build on.

## When a page moves

Signpost compares the published address before and after you publish. Saving a
draft changes nothing. For a content type without drafts, saving is publishing.

- **The old address** gets a permanent redirect to the new one, and every older
  address is pointed straight at it.
- **The new address** belongs to the page now. If there was an automatic redirect
  on it, it is deleted. One that was added by hand or imported is switched off,
  and stays in the list.
- **A redirect somebody added by hand for the old address** is left as it is.
- **Languages** are followed separately.

## Addresses

- Only the path counts. `/old`, `/old/` and `/old?utm_source=x` are one address.
  Upper and lower case are not the same.
- The old address can be pasted as a full URL; its path is kept.
- The new address is a path, or a full `http(s)` address on any site.
- A redirect to another redirect works. The site is told where it ends, so a
  visitor makes one jump.

## CSV

```csv
source,target,status,enabled
/old-page,/new-page,301,true
/sale,https://shop.example.com,302,true
```

Only the first two columns are needed. `from` and `to`, `old url` and `new url`
work as names too, as do files with semicolons, and files without a header. 308
and 307 are read as 301 and 302.

You see what an import would do before it does it. Lines with a mistake are
listed and left out, the rest goes in, and an old address that already has a
redirect gets the one from the file. A file can hold up to 10,000 lines, and up
to 1 MB unless you raise `jsonLimit` of Strapi's `strapi::body` middleware.

## Permissions

Under _Settings > Roles > Plugins > Signpost_:

- **See redirects** - the list, and the CSV export.
- **Change redirects** - everything else.

Redirects for pages that move need neither. They appear whoever publishes.

## For AI clients

Strapi has a built-in [MCP server](https://docs.strapi.io/cms/features/strapi-mcp-server),
which lets a client such as Claude work in your project as one of your admin
users. It needs Strapi 5.47 or newer. When it is on, Signpost adds three tools to it:

| Tool                       | What it does                                                        |
| -------------------------- | ------------------------------------------------------------------- |
| `signpost_list_redirects`  | The list, a page at a time, with search and the same filters.       |
| `signpost_lookup_redirect` | Where a visitor who asks for one path ends up. What your site gets. |
| `signpost_add_redirect`    | Adds one redirect.                                                  |

```ts
// config/server.ts
export default ({ env }) => ({
  // ...
  mcp: { enabled: true },
});
```

The client signs in with an **admin token**. There is nothing to configure in
Signpost. The tools follow the two [permissions](#permissions) above: a token
with _See redirects_ gets the first two, a token with _Change redirects_ gets
the third. A token with neither is not offered any of them.

A client can do less here than a person in the admin panel:

- Adding goes through the same checks as the dialog. An old address that already
  has a redirect is refused, and so is one that would send visitors round in
  circles. The client is told why.
- There is no tool to change, switch off or delete a redirect, and none to import
  a file. A redirect a client got wrong is fixed by a person.

## Limits

- **Exact addresses only.** There are no patterns such as `/blog/*` yet.
- **Only fields of the entry itself** can be part of its address, not those of a
  related entry. A category that changes its slug does not move its articles.
- **An entry that is unpublished, renamed and published again** leaves no
  redirect, because it had no address in between.
- **Writes that bypass the Document Service**, such as `strapi.db.query()`, are
  not seen.

## Requirements

Strapi 5, Node 20 to 26.

## Roadmap

What is worth building next, and what is not planned:
[ROADMAP.md](https://github.com/qkix/strapi-plugins/blob/main/packages/strapi-plugin-signpost/ROADMAP.md).

## License

MIT.
