# starlightweblab-hub

The root site for **starlightweblab.com** — an index of the three free calculators that live on its subdomains.

| Path | What it is | Domain |
| --- | --- | --- |
| `README.md` | This file | |
| `DESIGN.md` | Design system: tokens, components, motion | |
| `index.html` | Hub: hero, three tool cards, how they are built, about, contact | `starlightweblab.com` |
| `privacy.html` | Privacy policy (no cookies, no analytics, no accounts) | |
| `404.html` | Not-found page with the three tool links | |
| `styles.css` | The whole design system, one file, no build step | |
| `llms.txt` | Machine-readable summary for AI answer engines | |
| `robots.txt` | Crawl policy — AI crawlers allowed, sitemap declared | |
| `sitemap.xml` | Two URLs | |
| `CNAME` | `starlightweblab.com` for GitHub Pages | |
| `favicon.svg`, `favicon-32.png`, `favicon-192.png`, `apple-touch-icon.png` | The Starlight mark | |
| `og-image.png` | 1200×630 social card | |

## The subdomains

| Subdomain | Repository | DNS |
| --- | --- | --- |
| `schema.starlightweblab.com` | `shining-startree/ai-schema-generator` | CNAME → `shining-startree.github.io` |
| `ltl.starlightweblab.com` | `shining-startree/ltl-freight-class-calculator` | CNAME → `shining-startree.github.io` |
| `tariff.starlightweblab.com` | `shining-startree/us-tariff-landed-cost-calculator` | CNAME → `shining-startree.github.io` |
| `starlightweblab.com` + `www` | `shining-startree/starlightweblab-hub` (this repo) | 4× A → GitHub Pages, `www` CNAME |

DNS is hosted at Porkbun (account name withheld). The `MX` records `fwd1.porkbun.com` / `fwd2.porkbun.com` carry
`hello@starlightweblab.com` → Gmail forwarding and must not be touched.

## Deploy

Static files on GitHub Pages, `main` branch, root. No build step, no dependencies.

```
git push origin main      # Pages rebuilds in ~40s, CDN cache is up to 10 min
```

After changing `styles.css`, bump `?v=` in the HTML so the CDN serves the new file.

## Contact

hello@starlightweblab.com (receive-only forwarding to a Gmail inbox; no outbound SMTP on this domain).
