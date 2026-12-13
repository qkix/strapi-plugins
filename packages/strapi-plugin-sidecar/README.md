<p align="center">
  <img src="https://raw.githubusercontent.com/qkix/strapi-plugins/main/packages/strapi-plugin-sidecar/docs/logo.png" alt="Sidecar" width="120" />
</p>

<h1 align="center">Sidecar for Strapi</h1>

<p align="center">Your site next to the editor in Strapi v5. <strong>Save, and see the draft on the real page</strong>.</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@qkix/strapi-plugin-sidecar">
    <img alt="npm version" src="https://img.shields.io/npm/v/@qkix/strapi-plugin-sidecar.svg" />
  </a>
  <a href="https://www.npmjs.com/package/@qkix/strapi-plugin-sidecar">
    <img alt="npm downloads" src="https://img.shields.io/npm/dm/@qkix/strapi-plugin-sidecar.svg" />
  </a>
  <a href="https://github.com/qkix/strapi-plugins/blob/main/LICENSE">
    <img alt="license" src="https://img.shields.io/npm/l/@qkix/strapi-plugin-sidecar.svg" />
  </a>
  <a href="https://buymeacoffee.com/qkix">
    <img alt="Buy Me a Coffee" src="https://img.shields.io/badge/Buy%20Me%20a%20Coffee-support-FFDD00?logo=buymeacoffee&logoColor=black" />
  </a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/qkix/strapi-plugins/main/packages/strapi-plugin-sidecar/docs/sidecar.png" alt="An article open in the Strapi edit view, with the same article on the site shown to the right of the form" width="900" />
</p>

- The preview is the real page of your site, not an imitation of it.
- It refreshes after every save, and stays where you scrolled to.
- Look at it as a phone, a tablet or a computer, or drag the edge to any width.
- Put it in its own window on a second screen. It follows you from entry to entry.
- When a site refuses to be shown, Sidecar says why and what to change.

**Sidecar cannot know what your site looks like.** It needs an address for every
entry, and a site that can show a draft at that address. This is the same setup
Strapi's own preview uses, so if you have that, installing Sidecar is enough.

## Install

```bash
npm install @qkix/strapi-plugin-sidecar
```

```ts
// config/plugins.ts
export default {
  sidecar: { enabled: true },
};
```

Rebuild the admin panel, and follow the steps below if your project has no
preview yet.

## Set it up

### 1. Say where entries live

```ts
// config/admin.ts
export default ({ env }) => ({
  // ...
  preview: {
    enabled: true,
    config: {
      // Strapi lets the admin show only the sites listed here.
      allowedOrigins: [env('SITE_URL')],
      async handler(uid, { documentId, locale, status }) {
        if (uid !== 'api::page.page') return null; // no preview for this type

        const page = await strapi.documents(uid).findOne({
          documentId,
          locale,
          status: status as 'draft' | 'published',
        });
        if (!page?.slug) return null;

        const query = new URLSearchParams({
          path: `/${page.slug}`,
          secret: env('PREVIEW_SECRET'),
          status, // 'draft' or 'published'
        });
        return `${env('SITE_URL')}/api/preview?${query}`;
      },
    },
  },
});
```

### 2. Let the site show drafts

Your site loads published content for visitors. For the preview it has to load
the draft, and only for somebody who has the secret. Then it has to refresh when
Strapi says that the entry was saved.

A site that says `previewReady` gets a `strapiUpdate` message after every save,
and loads its data again without losing its place. A site that says nothing is
loaded again from the top.

#### Next.js

```ts
// app/api/preview/route.ts
import { draftMode } from 'next/headers';
import { redirect } from 'next/navigation';

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const path = searchParams.get('path') ?? '/';

  // Only paths on this site, or the address could send people anywhere.
  if (searchParams.get('secret') !== process.env.PREVIEW_SECRET || !/^\/(?![/\\])/.test(path)) {
    return new Response('Not allowed', { status: 401 });
  }

  const draft = await draftMode();
  if (searchParams.get('status') === 'published') draft.disable();
  else draft.enable();

  redirect(path);
}
```

```tsx
// app/preview-refresh.tsx
'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

export default function PreviewRefresh({ strapi }: { strapi: string }) {
  const router = useRouter();

  useEffect(() => {
    const onMessage = ({ origin, data }: MessageEvent) => {
      if (origin === strapi && data?.type === 'strapiUpdate') router.refresh();
    };
    window.addEventListener('message', onMessage);
    (window.opener ?? window.parent).postMessage({ type: 'previewReady' }, strapi);
    return () => window.removeEventListener('message', onMessage);
  }, [router, strapi]);

  return null;
}
```

```tsx
// app/[slug]/page.tsx
const { isEnabled } = await draftMode();
const page = await getPage(slug, isEnabled ? 'draft' : 'published'); // however you load a page

return (
  <>
    <h1>{page.title}</h1>
    {isEnabled && <PreviewRefresh strapi={process.env.STRAPI_URL!} />}
  </>
);
```

Load the page with `cache: 'no-store'` while draft mode is on. `STRAPI_URL` has to
be the address people open the admin panel at, without a path.

#### Nuxt

Have the handler return the address of the page itself, with `secret` and
`status` in the query. The page asks a route on the Nuxt server, which checks the
secret, so that the Strapi token never reaches the browser:

```ts
// server/routes/content/[slug].get.ts
export default defineEventHandler(async (event) => {
  const { secret, status } = getQuery(event);
  const { previewSecret, strapiUrl, strapiToken } = useRuntimeConfig();
  const isPreview = Boolean(previewSecret) && secret === previewSecret;

  return $fetch(`${strapiUrl}/api/pages`, {
    query: {
      'filters[slug]': getRouterParam(event, 'slug'),
      status: isPreview && status !== 'published' ? 'draft' : 'published',
    },
    headers: { Authorization: `Bearer ${strapiToken}` },
  });
});
```

```vue
<!-- pages/[slug].vue -->
<script setup lang="ts">
const route = useRoute();
const { secret, status } = route.query;
const { data } = await useFetch(`/content/${route.params.slug}`, { query: { secret, status } });
</script>
```

```ts
// plugins/preview.client.ts
export default defineNuxtPlugin(() => {
  const admin = window.opener ?? window.parent;
  if (admin === window) return; // a visitor

  const strapi = 'https://cms.example.com';
  window.addEventListener('message', ({ origin, data }) => {
    if (origin === strapi && data?.type === 'strapiUpdate') refreshNuxtData();
  });
  admin.postMessage({ type: 'previewReady' }, strapi);
});
```

#### Astro

For pages rendered on demand. As with Nuxt, the handler returns the address of
the page with `secret` and `status` in the query:

```astro
---
// src/pages/[slug].astro
export const prerender = false;

const { searchParams } = Astro.url;
const secret = import.meta.env.PREVIEW_SECRET;
const isPreview = Boolean(secret) && searchParams.get('secret') === secret;
const isDraft = isPreview && searchParams.get('status') !== 'published';
const page = await getPage(Astro.params.slug, isDraft ? 'draft' : 'published');
---

<h1>{page.title}</h1>

{
  isPreview && (
    <script is:inline>
      const admin = window.opener ?? window.parent;
      window.addEventListener('message', ({ source, data }) => {
        if (source === admin && data?.type === 'strapiUpdate') location.reload();
      });
      admin.postMessage({ type: 'previewReady' }, '*');
    </script>
  )
}
```

The browser keeps the place on the page when a page reloads itself.

### 3. Let the site be framed

Many sites tell browsers not to show them inside another page. Allow the address
of your admin panel:

```
Content-Security-Policy: frame-ancestors 'self' https://cms.example.com
```

`X-Frame-Options` cannot name another site. Browsers ignore it once
`frame-ancestors` is there.

## When nothing shows

Press **Check** above the preview. Strapi then visits the page and says what it
found:

| Message                             | What to do                                                                                             |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------ |
| The site does not allow the admin   | Step 3. This one appears without pressing Check.                                                       |
| Strapi's security settings          | Add the site to `allowedOrigins` in step 1. This one appears by itself too.                            |
| The site answers with an error      | Open it in a new window to see the page. 401 usually means that the secrets differ.                    |
| Strapi could not reach the site     | Fine if the site runs on your computer and Strapi does not. The browser loads the page, not Strapi.    |
| The preview shows published content | The site did not open its draft mode. Browsers that block third-party cookies need both on one domain. |

The last one is about sites that remember draft mode in a cookie, as Next.js
does. `www.example.com` and `cms.example.com` share a domain. Two different
domains do not, and then Safari drops the cookie. The preview also has to be
served over HTTPS if the admin panel is.

## Who can see it

Anybody who may read the entry. The address, with the secret in it, is given only
to them, in the languages and under the conditions of their role.

The preview is a whole page. Somebody whose role hides a field in the form still
sees it here if the page shows it.

Opening the preview shows what is **saved**. Text that is still being typed is
not on the page until you press Save.

## Limits

- **Beside the form only in a window at least 1080 px wide.** Below that Strapi
  moves its own side panel into a drawer, and there is room for one column. The
  separate window works at any width.
- **The list of content types is hidden** while the preview is open, to make room
  for the form.
- **Saving a related entry** does not refresh the preview. The reload button does.
- **Strapi has no official place for a second column**, so Sidecar adjusts the
  layout of the edit view. If a new version of Strapi changes that view, the form
  may be drawn narrower than it should be until Sidecar catches up.

## Requirements

Strapi 5 with the preview feature, Node 20 to 26.

## Roadmap

What is worth building next, and what is not planned:
[ROADMAP.md](https://github.com/qkix/strapi-plugins/blob/main/packages/strapi-plugin-sidecar/ROADMAP.md).

## License

MIT.
