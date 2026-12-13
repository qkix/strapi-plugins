# Signpost roadmap

What would make Signpost better, in rough order of how much it would help.
Nothing here is a promise or a date.

Ideas and disagreement welcome at
[qkix/strapi-plugins/issues](https://github.com/qkix/strapi-plugins/issues).

## Next

### Links that lead nowhere

Signpost knows where pages live and where they went. Better Blocks knows every
link in a document. Together they can list the links in your content that point to
a page that moved or never existed.

### Whole sections at once

Moving `/blog/*` to `/articles/*` takes one line per page today.

## Later

### Choosing an entry instead of typing its address

In the redirect dialog, and in the link dialog of Better Blocks.

### Addresses made of related entries

`/{category.slug}/{slug}` is common. The hard part is the other direction: a
category that is renamed moves every article in it.

## Considered, and not planned

### Redirecting visitors from Strapi itself

Strapi runs on a different address than the site, so the request for an old page
never reaches it.

### Counting visits

It would mean a database write for every visitor who follows an old link, and
your site's analytics already knows.
