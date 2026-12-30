# Search and AI answer visibility plan (SEO / AEO / GEO)

Written 2026-12-29. Goal: Tendril is found on Google and Bing and named by AI assistants (ChatGPT, Claude, Perplexity, Gemini, AI Overviews).

## What is realistic

Nobody can guarantee a ranking. "AI app builder" and "best AI app builder" are held by large, well-linked sites and by vendors publishing many comparison pages. A new domain should not expect page 1 for those within a year.

Page 1 is a reasonable aim for narrower searches where Tendril has something specific to say: React Native / Expo, running on your own phone by QR, APK output, rupee pricing and UPI/Razorpay, India. Win those first, then move up.

## Where we are today (checked 2026-12-29)

| Finding | Effect |
|---|---|
| `tendril.co.in` and `www` serve a Hostinger parked page with `noindex` and `robots.txt: Disallow: /` | The brand domain tells every crawler to stay out. Fix first |
| `app.tendril.co.in/robots.txt`, `/sitemap.xml`, `/llms.txt` return 404 | No crawl guidance or page list |
| No canonical, Open Graph, structured data or `metadataBase` | Weak snippets and link previews, unclear preferred URL |
| Indexable content is the home page plus privacy, terms, refund | Almost nothing to rank |
| Home title and description do not mention React Native, Expo, APK, no-code, Android or price | Misses the searches we could win |
| Community gallery is loaded in the browser | Crawlers are unlikely to find `/p/[slug]` links |
| "Tendril" is used by several software companies, including [tendrilapp.ai](https://tendrilapp.ai/), an AI app builder that states a trademark | Brand searches and AI answers can confuse the two, and there may be a legal risk |

Already good: the home page headline and sections are in the server HTML.

## Decisions (2026-12-30)

The name stays Tendril for now, and the site moves to `https://tendril.co.in`. The reasoning, for later:

1. **Name.** Check the trademark position (India and US) before spending on brand building. Keeping "Tendril" means always pairing it with a descriptor ("Tendril, the AI mobile app builder from India"). Renaming gets more expensive with every link earned.
2. **Canonical domain.** Recommended: `https://tendril.co.in` serves the site, and page requests to `app.tendril.co.in` redirect to it with a 301. `/api/*` must keep answering on `app.` because OAuth callbacks, webhooks and exported apps use it. The move also touches `FRONTEND_URL`, the Supabase redirect URLs, the GitHub OAuth app and the backend origin check. It is cheapest now, while there is little to lose.
3. **A `.com`.** `.co.in` leans Google towards India. That is right if India is the first market. If the US and global users matter equally, choose the `.com` now, not later.

## Status (2026-12-30)

Live on `https://tendril.co.in`: the Phase 1 code and, from Phase 2, `/pricing`, `/features/react-native`, `/features/apk`, `/features/export`, `/india`, `/about` and `/templates`. The go-live steps below are done; the sitemap is submitted in Search Console and Bing.

Also live: the first two guides (`/guides/make-android-app-with-ai`, `/guides/app-cost-in-india`) and Vercel Web Analytics. It reports public pages only and drops one-time codes from addresses (`frontend/lib/analytics.ts`).

Held back: `/features/payments` (payments in generated apps are not yet checked in production), use-case pages, more guides and comparisons.

**PageSpeed, mobile, 2026-12-30:** home 100, templates 100, pricing 99, guide 98, a template page 87 (Total Blocking Time 400 ms, Speed Index 4.9 s: the live app preview loads with the page).

**The domain has a past.** A previous owner used it for gambling spam in 2024. On 2026-12-30 Google showed no manual action or security issue, and the 15 old sitemaps were removed. Check the Pages and Links reports for leftovers.

### Go-live steps, in this order

1. **Vercel → project → Domains:** add `tendril.co.in`, and `www.tendril.co.in` redirecting to it. Keep `app.tendril.co.in`. Do not use Vercel's own redirect for `app.`; it would also redirect `/api`.
2. **Hostinger → DNS:** replace the parked-page records for the root and `www` with the values Vercel shows. Leave `app`, `api` and any mail (MX, TXT) records alone, or support email stops.
3. **Supabase (production) → Authentication → URL Configuration:** add `https://tendril.co.in/auth/callback` and `https://tendril.co.in/auth/reset` to the redirect list. Keep the `app.` ones.
4. When `https://tendril.co.in` shows the site, on the VPS set `FRONTEND_URL=https://tendril.co.in` in `backend/.env`. **Leave `NEXT_PUBLIC_APP_URL` as `https://app.tendril.co.in`:** the GitHub and Supabase callbacks and apps already built use it. `GITHUB_REDIRECT_URI` must be a public address registered on production's own GitHub OAuth app, never the local one, and `COOKIE_DOMAIN=tendril.co.in` must be set, or connecting GitHub or Supabase fails on the way back. Deploy the backend.
5. Deploy the frontend. If it went out before the backend, `/templates` can be empty for up to an hour.
6. On `tendril.co.in`: sign in with Google, open a project, connect GitHub from Integrations. All three must work before the next step.
7. **Vercel → Environment Variables:** `REDIRECT_APP_HOST=1` for Production, then redeploy. Check that `app.tendril.co.in/pricing` moves to `tendril.co.in/pricing`. Browsers remember this redirect, so don't turn it on early.
8. **Search Console** and **Bing Webmaster Tools:** verify `tendril.co.in` and submit `https://tendril.co.in/sitemap.xml`.

## Phase 1: make the site crawlable (week 1)

Operations:
- Point `tendril.co.in` and `www` at Vercel and remove the parked page.
- Verify the domain in Google Search Console and Bing Webmaster Tools (Bing also feeds some AI assistants). Submit the sitemap.
- In Search Console, confirm the site is included in Search generative AI features.
- Check that Vercel's firewall and bot settings do not block search or AI crawlers.

Code (all in `frontend/`):
- `app/robots.ts`: allow all, point to the sitemap. Allow `Googlebot`, `Bingbot`, `OAI-SearchBot`, `ChatGPT-User`, `Claude-SearchBot`, `Claude-User`, `PerplexityBot`. `GPTBot`, `ClaudeBot` and `Google-Extended` are training controls; allowing them is a choice (recommended, so models learn the product exists).
- `app/sitemap.ts`: public pages only.
- `app/layout.tsx`: `metadataBase`, title template, Open Graph and Twitter defaults, an `opengraph-image`.
- Canonical URL on each public page.
- `noindex` on `/workspace`, `/admin`, `/auth/callback`, `/credits`, `/integrations`. Do not also block them in `robots.txt`, or the `noindex` is never read.
- JSON-LD: `Organization` and `WebSite` on the home page; `SoftwareApplication` with the free offer on home and pricing. Google's software-app rich result also needs a real rating or review, so do not expect stars until real reviews exist, and never invent them.
- New home title, for example: "Tendril: AI mobile app builder for React Native and Android". Description states the output, the QR test and the free starting credits (30 today).
- Analytics that records referrer and sign-up, so we can tell which pages and assistants bring users.
- Run PageSpeed Insights on mobile and fix what fails Core Web Vitals.

## Phase 2: pages worth ranking (weeks 2 to 8)

Each page answers one search, opens with a direct two or three sentence answer, then shows proof: screenshots, the prompt used, the resulting app, honest limits.

**Core pages**

| URL | Target searches |
|---|---|
| `/` | AI mobile app builder |
| `/pricing` (server-rendered, real rupee prices) | AI app builder price India, free AI app builder |
| `/features/react-native` | AI React Native app generator, AI Expo app builder |
| `/features/apk` | make APK with AI, prompt to APK |
| `/features/export` | AI app builder with source code export |
| `/features/payments` | app builder with Razorpay / UPI |
| `/india` | AI app builder India, make an app without coding in India |
| `/about` | who builds Tendril (trust signal) |

**Use-case pages** (only where we have built and tested a real app): habit tracker, gym or class booking, shop ordering, expense tracker, society or tuition management. Six good ones beat fifty templated ones; mass-produced pages risk a spam penalty.

**Guides**, in this order (from the keyword check below). "How to make an Android app with AI" is live.
1. What it costs to make an app in India (written 2026-12-30, `/guides/app-cost-in-india`; re-check the agency prices and fees every few months)
2. How to make an app without coding (written 2026-12-30, `/guides/make-app-without-coding`; re-check the tool prices with the ones above)
3. Free AI app builders: what free really gets you
4. How to publish an app on the Play Store
5. Website to APK: wrapper or real app (Tendril does not convert websites, so say so at the top)

Dropped as separate guides, too few searches: testing an Expo app by QR code, React Native versus web wrappers.

**Comparisons** (`/compare/...`): Tendril and Rork, FlutterFlow, Lovable, Replit. Date them, cite the other product's own pages, and say where they are better.

**Original data**, the strongest thing to be cited for: publish results from our own build tests (first-pass success rate, build time, cost per app, common failures).

Claim only what works in production. Store submission is hidden and untested, so no "one-click publish". Check iPhone and payments in production before writing their pages.

### Keyword check (Google Keyword Planner, 2026-12-30)

India, all languages, average monthly searches, Dec 2025 to Nov 2026. The account runs no ads, so Google shows only broad ranges. "Low" and "Medium" are competition between advertisers, not how hard it is to rank.

| Searches a month | Phrases |
|---|---|
| 10K to 100K | ai app builder, app maker free |
| 1K to 10K, Low | app development cost, how to make an app, website to apk |
| 1K to 10K, Medium | ai app maker, ai app generator (falling), free ai app builder, how to make an android app, no code app builder, rork ai (falling) |
| 100 to 1K, Low | app development cost in india, mobile app development cost in india, how to publish app on play store (rising), lovable mobile app, ecommerce app builder |
| 100 to 1K, Medium | ai mobile app builder, ai apk builder, apk maker, android app maker, create app with ai, prompt to app, text to app, how to make an app without coding, make app without coding, lovable alternative (falling) |
| 10 to 100 | ai react native app builder, react native app builder, expo app builder, prompt to apk, app builder india, how much does it cost to make an app (rising), how to create an app for business, restaurant app builder, flutterflow alternative, rork alternative |

"Rising" and "falling" mean a move to another range within the last three months or against a year ago. Re-prioritise monthly from Search Console queries.

## Phase 3: AEO and GEO (from week 3, ongoing)

Google says its AI features use normal Search ranking, so Phases 1 and 2 are most of the work ([guide](https://developers.google.com/search/docs/fundamentals/ai-optimization-guide)). It needs no special markup and ignores `llms.txt`, and FAQ rich results are no longer shown.

- Use question headings with short, self-contained answers where readers really ask them.
- State facts plainly and identically everywhere: what Tendril is, what it outputs, price, limits.
- Put pricing and features in HTML text, not images or client-only widgets, so agents can read them.
- Optional and cheap: `/llms.txt` for non-Google agents. Expect little.
- Show a real author and a "last updated" date on guides.

## Phase 4: get mentioned elsewhere (from week 3, ongoing)

AI assistants and Google both lean on what third parties say. This will probably decide the outcome more than on-page work.

- Profiles with the same one-line description: LinkedIn, Crunchbase, X, YouTube, GitHub.
- Launches: Product Hunt, Peerlist, Show HN, relevant Indian startup communities.
- Directories: G2, Capterra India, AlternativeTo, AI tool directories.
- YouTube: short "prompt to app on my phone" videos, titled as the search. Reuse the launch video.
- Ask comparison-article authors to test Tendril. Offer free credits, not payment for placement.
- Participate honestly on Reddit, Quora and Dev.to, disclosing the connection.
- "Built with Tendril" link on public preview pages.

No bought links, fake reviews or planted mentions.

## Public app pages (`/p/[slug]`)

These are user content and mostly thin. Keep them `noindex` by default. Index only apps that are curated, described, and whose owner agreed; render a showcase list on the server so they are reachable.

## Measuring

Monthly:
- Search Console: indexed pages, impressions, clicks, average position per target search.
- Sign-ups and first successful builds by source.
- A fixed set of about 20 questions ("best AI app builder in India", "how to make an APK with AI", "what is Tendril") asked in ChatGPT, Claude, Perplexity and Google AI Mode. Record whether we are named, cited and described correctly.

## Goals (targets, not forecasts)

| By | Goal |
|---|---|
| Month 1 | Domain live, core pages indexed, brand search shows our site |
| Month 3 | 20+ useful pages; page 1 for a few very narrow searches |
| Month 6 | Page 1 for several long-tail searches; named by at least one assistant for narrow questions |
| Month 12 | Competing for "AI mobile app builder India" and similar |

Review at month 3: if pages are indexed but get no impressions, the keywords are wrong; impressions without clicks, the titles; clicks without sign-ups, the pages or the product.
