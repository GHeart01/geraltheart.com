# geraltheart.com: design

Status: look approved by the owner on 2026-11-28 ("Looks good build it"). Everything
marked **my call** was decided by the builder, not the owner, and can be overturned.

## Intent

Replace the 2026 Three.js portfolio with a site that reads as the work of a mature
software engineer aiming at ML/AI roles. It must be easy for AI systems to read,
let a person or an agent request a meeting, and stay light on weak devices.

The look is a screenprint poster: flat spot inks on warm paper that overprint where
they overlap. Overprinting is also the idea: the site hides a few things in plain
sight, the way steganography does.

## Goals

- A near-textless landing poster (name, six links, one credit line) and quiet reading
  pages: Work, Experience, Contact, Resume.
- Colour fields overlap with `mix-blend-mode: multiply` and breathe.
- One light theme, whatever the visitor's system setting.
- Separate desktop and phone versions, each authored for its device.
- AI systems can read everything without running JavaScript.
- A meeting request form that reaches the owner through Cloudflare email.
- The console easter egg from the 2026 site, improved.
- Poly Haven texture for the paper grain.
- Cheap to run: no WebGL, no canvas, no blur, no layout animation.

## Non-goals

- No blog, CMS, analytics, dark mode, theme switcher, or page transitions.
- No calendar integration. The form proposes times; the owner confirms by email.
- No framework. No client-side routing.
- No deploy from this repo's scripts by the builder. The owner connects Cloudflare.

## Anti-goals

- Private data in the public repo. Only `emailme@geraltheart.com` may appear. No phone
  number, no private inbox, no machine model numbers, internal system names, or
  headcounts from the day job (it is ITAR-regulated).
- A page that needs JavaScript to show its content.
- Anything that heats a phone.

## Approved look

The approved mockup is in `.notes/mock/vault2/` (not committed). The build is a port
of it, not a redesign. Screenshots there (`*-desktop.png`, `*-mobile.png`) are the
reference for visual checks.

- Palette: paper `#f6f1e6`, ink `#1a1c27`, blue, cyan, orange, yellow, plus the cipher
  plate inks. Tokens are in the mockup's `vault.src.css`.
- Type: Encode Sans Variable (width axis, wide-tracked caps) for names, navigation and
  titles; STIX Two Text Variable for prose. Self-hosted, Latin subset only.
- Landing: blue vaults from the top, orange from the bottom, wordmark between, links at
  the cusp tips, credit line in the deepest orange.
- Inner pages: shallow blue strip at the top, orange strip at the bottom, a two-column
  register (narrow column for names and dates, wide column for prose).

## Approaches

1. **Static pages generated from one content file, plus a small Worker** (chosen).
   A build script renders every page, the markdown copy, the JSON-LD and the MCP
   answers from `content/site.ts`. Cheapest to run, nothing to drift, readable with
   no JavaScript.
2. **Vite multi-page app.** Good dev server, but the pages still need generating from
   content before Vite sees them, so it adds a second pipeline for little gain.
3. **Astro or another site framework.** More than five pages need, and one more thing
   between the owner and the HTML.

## Architecture (my call)

- **Build:** TypeScript, run with `tsx`. `scripts/build.ts` renders HTML from
  templates, bundles CSS and client JS with esbuild (minified, content-hashed), copies
  static files, and writes `dist/`. Node 22 or newer.
- **Hosting:** Cloudflare Workers static assets (`dist/`) with a Worker
  (`worker/index.ts`) that runs first only for `/api/*` and `/mcp`.
- **Content:** `content/site.ts` is the single source for people-facing text. Pages,
  `/index.md`, `/llms.txt`, JSON-LD, the resume page and the MCP tools all read it.

### File layout

```
content/site.ts          all text: profile, links, projects, roles, education, skills, form wording
content/types.ts         types for the above
src/render/              page templates: layout, landing, work, experience, contact, resume,
                         notfound (404.html); and what they share: parts (register rows, cipher
                         plate), html (escaping template tag), assets (built file names), index
                         (page table)
src/render/ai/           markdown (/index.md), llms.txt, json-ld, robots, sitemap; agents (the
                         addresses and sentences /index.md and /llms.txt share)
src/styles/site.css      tokens, type, shared rules, breathing, paper grain, cipher plate
src/styles/desktop.css   desktop layout only
src/styles/phone.css     phone layout only
src/styles/print.css     resume print rules
src/client/boot.ts       the one script a page links: starts the shared code, then fetches the
                         other files below only where they are used
src/client/shared/       in boot: motion (rests fields nobody can see), cipher (Decode button),
                         form (the meeting form's controls). Fetched on the contact page only:
                         meeting (validation, sending, fallback) and webmcp (the WebMCP tool, only
                         in a browser that has the API)
src/client/desktop.ts    desktop behaviour (pointer-following lens), fetched on the Work page
src/client/phone.ts      phone behaviour: none in the approved look (Decode button, no lens),
                         so the file is empty and is not loaded
src/client/console/      easter egg, fetched when the browser is idle: index (the plate, the
                         boxes, the commands), data (a copy of the few facts it prints and of the
                         plate's pixels; a test compares it with content/ and with plate-art.ts)
shared/                  code used by both the page and the Worker: meeting (types, limits,
                         validation, the email text and mailto), ics (calendar files), time (zones)
worker/index.ts          router
worker/meeting.ts        POST /api/meeting, and submitMeetingRequest(), which /mcp also calls
worker/mcp.ts            /mcp: joins the two files below to the Worker
worker/mcp/              server (the protocol, stateless), tools (the six tools and the resource),
                         schema (checks arguments against the published JSON Schema)
scripts/                 build.ts, geometry.ts (the vault shapes), lint-content.ts, check-budget.ts;
                         payload.ts (makes public/plate.png; `--check` compares it with the file);
                         plate-art.ts (the same drawing at 60 by 20, for the console);
                         chrome.ts and render-public.ts (local only, need Chrome: they make the
                         resume PDF, the share image and the icons in public/)
public/                  files copied as-is: favicons, share image (og.png), resume PDF,
                         grain.webp (paper grain tile), plate.png (the image with the hidden
                         message), _headers, site.webmanifest
tests/                   vitest; the files that drive a browser skip themselves without Chrome
```

Also in the root: `package.json`, `wrangler.jsonc`, `.nvmrc`, `.dev.vars.example`,
`vitest.config.ts`, and one `tsconfig.json` each for the build code (root), the browser code
(`src/client/`) and the Worker (`worker/`). The deploy steps are in `README.md` and in the
comment at the top of `wrangler.jsonc`.

### Routes

| Path | What |
| --- | --- |
| `/` | landing poster |
| `/work/` | four projects and the cipher plate |
| `/experience/` | roles, education, skills |
| `/contact/` | meeting request form |
| `/resume/` | everything on one printable page, plus a PDF |
| `/index.md` | the whole profile as markdown |
| `/llms.txt`, `/robots.txt`, `/sitemap.xml` | for crawlers |
| `/plate.png` | the image with the hidden message |
| `/api/meeting` | Worker: meeting request |
| `/mcp` | Worker: MCP server |

## Desktop and phone versions (my call)

One URL and one HTML document per page, so links, crawlers and no-JavaScript visitors
always work. On top of that, two separately authored versions:

- `phone.css` loads with `media="(max-width: 640px)"` and `desktop.css` with the exact
  opposite, `media="not all and (max-width: 640px)"`, so one of the two always applies.
  (`(min-width: 641px)` left a gap: a zoomed desktop browser can report a width such as
  640.6px, which matched neither.) The breakpoint is the one in the approved mockup.
- `boot.ts` holds the code both devices share (Decode button, meeting form controls),
  so every control works after one request. It then evaluates the same query once
  at load and imports the device bundle. Only the desktop has one (`desktop.js`, the
  lens); the approved look gives the phone no behaviour of its own, so `phone.ts` is
  empty and not loaded. It does not switch on resize.
- Phone: fewer, deeper vaults; four fields instead of six (the two side vaults of a
  colour are one field); stacked wordmark; single-column pages; tap targets of at least
  44px, form controls of 48px (the sizes in the approved mockup). The two links inside the
  sentence under the cipher plate get their 44px from padding that grows away from each
  other, so neither covers the other's letters.
- Tablets in portrait (wider than 640px) get the desktop version in its narrow form.
- A reader's own larger text size must not push anything off a phone screen, because the
  page does not scroll sideways: the navigation wraps, long words and addresses break,
  and the wordmark is capped to the screen width. Checked at a doubled default size on a
  390px screen; on a 320px screen at that size the landing labels still touch the edge.
- Contrast themes (forced colours): the Send button and the current-page bar are drawn
  with borders, which such a theme keeps; the pressed Decode button uses the theme's
  highlight colours; the note under the plate is hidden until it is decoded, because the
  pattern that hides it is dropped.

## Motion and performance budget

- Animate `transform` only. Shapes are `clip-path` on bounded boxes.
- Blended fields are direct children of one `.plate` with `isolation: isolate` and an
  opaque background. No transform, opacity, filter, `will-change`, `z-index`,
  `contain` or `content-visibility` on a plate or its ancestors.
- At most six fields per plate. On a phone the poster moves all four of its fields and
  the strips of the inner pages hold still.
- The fields move by CSS alone, with or without JavaScript. Motion stops under
  `prefers-reduced-motion`; a small script also rests it while the tab is hidden or the
  plate is off screen.
- The paper grain is one small tile, blended into the paper colour as a background
  layer (Poly Haven "White Stucco", CC0). No extra element.
- Per page, compressed: CSS 12 KB, JavaScript 15 KB, two font files 80 KB total, grain
  tile 30 KB. No third-party requests. `npm run check:budget` enforces it.

## Hidden layers

1. **Overprint.** The visual language itself.
2. **Cipher plate** on the Work page: a note printed under a pattern, revealed by
   sliding a coloured sheet across it. Pure CSS blending; the note is real text for
   assistive technology once revealed. The note is in the markup once; the copy on the
   sheet is drawn by the stylesheet from an attribute, so a program reading the page's
   text finds the sentence once. This is the one piece of text a visitor does not see
   at rest: it is the puzzle, not content written for crawlers.
3. **LSB payload.** `/plate.png`, linked from the Work page, carries a message in its
   least significant bits, readable by the owner's own Steganography Decoder. Generated
   by `scripts/payload.ts`, committed, served byte-for-byte (`_headers` asks Cloudflare
   not to transform it).
4. **Console.** The easter egg, as the owner asked for it on 2026-11-29: the plate drawn
   in coloured cells (60 by 10, two pixels to a cell, on its own paper so it looks the same
   in a light and a dark console), then who this is, the contact list and the commands in
   the titled double-line boxes of the 2026 site. Seven commands, each a property of one
   `gh` object and also a bare word; there is no help command, because the list is printed
   on load. Everything asks for a fixed-width font: Safari's console prints in a
   proportional one. The box characters are the one place the content lint's symbol rule is
   set aside, and they are written as escapes in the code.

## AI readability

WebMCP alone does not help systems that scan sites, because most fetchers do not run
JavaScript. So:

- Every page's content is in its HTML. The landing page is deliberately sparse, so it
  carries a meta description, crawlable links, JSON-LD, and
  `<link rel="alternate" type="text/markdown" href="/index.md">`.
  Every page has `<link rel="describedby" href="/llms.txt">`.
- Every page has a markdown copy at its path plus `index.md` (`/index.md` for the landing
  page and the resume), named by its `rel="alternate"` link. A request to a page that
  prefers `text/markdown` to `text/html` gets that copy from the Worker, with `Vary: Accept`.
  Browsers never send such a header, so they see no change.
- `/resume/` and `/index.md` hold the whole profile in one place.
- JSON-LD states only what the page shows: a `ProfilePage` with the `Person` on the
  landing, Experience and Resume pages, a `CollectionPage` listing the projects on Work,
  and a `ContactPage` on Contact. `alumniOf` lists finished degrees only; a degree the
  page marks "(expected)" is left to the page's own row.
- `/llms.txt`, `/robots.txt` (allow all, sitemap), `/sitemap.xml`, canonical URLs,
  Open Graph tags.
- `/mcp`: a small read-mostly MCP server over stateless Streamable HTTP, written
  without a library: `get_profile`, `list_projects`, `get_project`, `get_experience`,
  `get_resume`, and `request_meeting`, which sends through the same function as the
  form. It also serves `/index.md` as a resource. A plain GET returns a short description
  of the endpoint; a GET asking for an event stream gets 405.
- Discovery before connecting: an MCP Server Card at `/mcp/server-card` (copied at
  `/.well-known/mcp/server-card.json`) and an AI Catalog at `/.well-known/ai-catalog.json`
  that links to it. `robots.txt` names `llms.txt`, `/mcp` and the card in comments.
- WebMCP on the meeting form only, feature-detected, no polyfill.

No hidden text for crawlers.

## Meeting scheduler

- Form fields: name, email, topic, length, up to three proposed times with the
  visitor's time zone, optional note, and a honeypot field.
- `POST /api/meeting` validates, rate-limits, and emails the owner through the
  Worker's `send_email` binding. The visitor's address is the Reply-To. Each proposed
  time is attached as a tentative `.ics`.
- Two rate limits, both bindings: 3 a minute for one caller (an IPv4 address, or the
  first 64 bits of an IPv6 address, since one connection usually holds a whole /64), and
  10 a minute for all callers together. The form, the API and the `/mcp` tool share both.
  A limiter that fails does not block (**my call**: the mail only ever goes to the owner).
- Text fields refuse control characters, half surrogate pairs and invisible formatting
  characters (direction overrides, zero-width spaces), so nothing can disguise how the
  mail's subject reads. Nothing after the send can fail the request.
- A browser's own post is recognised by `Sec-Fetch-Site` where the browser sends it
  (`same-origin` or `none`), and by `Origin` otherwise. A browser posting the form is
  always answered with a page, refusals included, never with raw JSON.
- The owner's inbox is a Worker secret (`OWNER_INBOX`). It is never in the repo.
- No email is sent to the visitor, so the form cannot be used to send spam.
- **My calls:** no CAPTCHA, so agents can use it; rate limiting by binding only, no
  Durable Object.
- Fallback: if the API is missing, unconfigured or failing, the page offers a prefilled
  `mailto:emailme@geraltheart.com` link and the `.ics` as a download. This path
  needs no secrets. The downloaded file is for the visitor's own calendar (an email
  link cannot carry it), so its event is titled with the owner's name, not the visitor's.
- With scripts off the browser posts the form itself and the Worker answers with the
  contact page, the result in place of the form.

## Resume

Owner's requirement: the resume must be readable on the site itself, without
downloading anything. Every Resume link goes to the `/resume/` page. The PDF is a
secondary link on that page, never the destination. The phone number and private
email are left out of the page (owner's requirement) and out of the PDF (my call: it
is just as public). The contact line shows `emailme@geraltheart.com` instead.

My call on the source: the existing resume file has a phone number, a private email and internal details, so
it cannot be published. `/resume/` is generated from `content/site.ts` with print
styles, and a PDF made from it is committed to `public/`. `npm run render:public`
makes the PDF (and the share image and icons) with a local Chrome; run it again after
the resume content or `print.css` changes. The PDF is printed with static cuts of the
two type families (development dependencies, never served): Chrome embeds a variable
font in a way Apple's PDF reader cannot map back to text, which broke search and copy.
The PDF also carries a fingerprint of the page and stylesheet it was printed from, and
`tests/resume-pdf.test.ts` fails when it has fallen behind them.

## Security headers

Defence in depth; the site has no inline script and makes no third-party request.
`public/_headers` gives every static file a Content-Security-Policy (`default-src
'none'`, then this origin only for scripts, styles, images, fonts, fetches and form
posts, plus `data:` images for the select arrow), `X-Content-Type-Options`,
`X-Frame-Options`, `Referrer-Policy: strict-origin-when-cross-origin`,
`Cross-Origin-Opener-Policy` and a `Permissions-Policy`. Cloudflare does not apply that
file to what a Worker answers, so `worker/meeting.ts` sets the same headers on the page
it returns, and the JSON answers of `/api/*` and `/mcp` carry `nosniff`.

- The site has two inline styles: the `<noscript>` block of every page and the style of
  the Worker's bare fallback page. The policy allows each by the hash of its exact text;
  `tests/headers.test.ts` computes both hashes and fails when the policy falls behind.
- `Referrer-Policy` must never be `no-referrer`: with it a browser posts the contact
  form with `Origin: null`.
- Not set: `Strict-Transport-Security` (the owner's decision; it can also be turned on
  in the Cloudflare dashboard).

## Deploy

The owner connects the repo to Cloudflare (Workers Builds) and moves the domain. The
comment at the top of `wrangler.jsonc` lists the steps: build command, the
`OWNER_INBOX` secret, the email setup, the bot and AI-crawler settings that decide
whether programs can read the site and post to `/api/meeting` and `/mcp`, moving the
domain, the checks to run from outside afterwards, and turning off the `workers.dev`
address last.

- Repo: `GHeart01/geraltheart.com` (**my call**; `Portfolio2027` is the rejected attempt).
- Worker name: `geraltheart-com`.

## Left to the builder

Exact template markup, test layout, console command set, the wording of the hidden
note, and the choice of Poly Haven texture, within the budget above.

## Owner change, 2026-11-28: no pause control

The owner asked for the "Pause motion" control to be removed; the motion is to be
tuned until it is right instead. No page has the control or a script for it. Motion
still stops under `prefers-reduced-motion`, when the tab is hidden, and when a plate is
off screen. Because nothing can pause it, a plate's animation is CSS-only and does not
depend on JavaScript to run.

## Owner changes, 2026-11-28 (later)

- **Motion:** strong, fast breathing. Every arc scales about its own cusp tip, so the
  tips stay put. All three arcs of a colour family breathe in the same direction on
  every layout (the owner tried opposite directions first, then chose this). Strength
  and speed on the landing page are two custom properties the owner tuned by hand:
  `--breath` and `--speed` on `.poster`, under "TUNE HERE" in `site.css`.
  Inner-page strips: calm. The two families are out of step, as in the tuned mockup:
  orange reaches each end of a breath 0.7 s / `--speed` before blue (1.4 s on the
  landing page, about a sixth of the 8.8 s cycle).
- **No debug panel.** One existed in the mockup for tuning; the owner had it removed.
- **Contact page:** the intro sentence is removed, and the heading, rule and form are
  one centred column.
