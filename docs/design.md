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
- Colour fields overlap with `mix-blend-mode: multiply` and breathe slightly.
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
content/site.ts          all text: profile, links, projects, roles, education, skills
content/types.ts         types for the above
src/render/              page templates: layout, landing, work, experience, contact, resume,
                         notfound (404.html); and what they share: parts (register rows),
                         html (escaping template tag), assets (built file names), index (page table)
src/render/ai/           markdown, llms.txt, json-ld, robots, sitemap
src/styles/site.css      tokens, type, shared rules, cipher plate
src/styles/desktop.css   desktop layout only
src/styles/phone.css     phone layout only
src/styles/print.css     resume print rules
src/client/boot.ts       the one script a page links: starts the shared code, then picks the
                         device bundle once, at load
src/client/shared/       motion control, cipher plate, meeting form
src/client/desktop.ts    desktop behaviour (pointer-following lens)
src/client/phone.ts      phone behaviour: none in the approved look (Decode button, no lens),
                         so the file is empty and is not loaded
src/client/console/      easter egg, loaded when idle (pending: empty for now)
shared/                  code used by both client and Worker: meeting types now; validation and
                         .ics are pending (scheduler)
worker/index.ts          router
worker/meeting.ts        POST /api/meeting (pending: answers 503 until the scheduler)
worker/mcp.ts            /mcp (pending: answers 501)
scripts/                 build.ts, geometry.ts, lint-content.ts, check-budget.ts;
                         chrome.ts and render-public.ts (local only, need Chrome: they make the
                         resume PDF, the share image and the icons in public/);
                         pending: payload.ts, textures.ts
public/                  files copied as-is: favicons, share image (og.png), resume PDF,
                         _headers, site.webmanifest; pending: grain tile, payload PNG
tests/                   vitest
README                   pending: the deploy steps (see Deploy)
```

Also in the root: `package.json`, `wrangler.jsonc`, `.nvmrc`, `vitest.config.ts`, and one
`tsconfig.json` each for the build code (root), the browser code (`src/client/`) and the Worker
(`worker/`). Items marked pending belong to later phases.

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
| `/api/meeting` | Worker: meeting request |
| `/mcp` | Worker: MCP server |

## Desktop and phone versions (my call)

One URL and one HTML document per page, so links, crawlers and no-JavaScript visitors
always work. On top of that, two separately authored versions:

- `desktop.css` loads with `media="(min-width: 641px)"`, `phone.css` with
  `media="(max-width: 640px)"`. The breakpoint is the one in the approved mockup.
- `boot.ts` holds the code both devices share (pause control, Decode button, meeting
  form), so every control works after one request. It then evaluates the same query once
  at load and imports the device bundle. Only the desktop has one (`desktop.js`, the
  lens); the approved look gives the phone no behaviour of its own, so `phone.ts` is
  empty and not loaded. It does not switch on resize.
- Phone: fewer, deeper vaults; two moving fields instead of six; stacked wordmark;
  single-column pages; tap targets of at least 44px, form controls of 48px (the sizes
  in the approved mockup).
- Tablets in portrait (641px and up) get the desktop version in its narrow form.

## Motion and performance budget

- Animate `transform` only. Shapes are `clip-path` on bounded boxes.
- Blended fields are direct children of one `.plate` with `isolation: isolate` and an
  opaque background. No transform, opacity, filter, `will-change`, `z-index`,
  `contain` or `content-visibility` on a plate or its ancestors.
- At most six fields per plate; at most two moving on touch devices.
- Motion stops under `prefers-reduced-motion`, when the tab is hidden, when the plate
  is off screen, with the pause control, and when JavaScript is off (the pause control
  cannot work then, so a `noscript` rule holds the fields still).
- Per page, compressed: CSS 12 KB, JavaScript 15 KB, two font files 80 KB total, grain
  tile 30 KB. No third-party requests.

## Hidden layers

1. **Overprint.** The visual language itself.
2. **Cipher plate** on the Work page: a note printed under a pattern, revealed by
   sliding a coloured sheet across it. Pure CSS blending; the note is real text for
   assistive technology once revealed.
3. **LSB payload.** A PNG on the Work page carries a message in its least significant
   bits, readable by the owner's own Steganography Decoder. Generated by
   `scripts/payload.ts`, committed, served byte-for-byte.
4. **Console.** The easter egg: a banner and a few commands.

## AI readability

WebMCP alone does not help systems that scan sites, because most fetchers do not run
JavaScript. So:

- Every page's content is in its HTML. The landing page is deliberately sparse, so it
  carries a meta description, crawlable links, JSON-LD, and
  `<link rel="alternate" type="text/markdown" href="/index.md">`.
- `/resume/` and `/index.md` hold the whole profile in one place.
- JSON-LD (`ProfilePage` and `Person`) states only what the page shows.
- `/llms.txt`, `/robots.txt` (allow all, sitemap), `/sitemap.xml`, canonical URLs,
  Open Graph tags.
- `/mcp`: a small read-mostly MCP server (profile, projects, experience, and
  `request_meeting`).
- WebMCP on the meeting form only, feature-detected, no polyfill.

No hidden text for crawlers.

## Meeting scheduler

- Form fields: name, email, topic, length, up to three proposed times with the
  visitor's time zone, optional note, and a honeypot field.
- `POST /api/meeting` validates, rate-limits, and emails the owner through the
  Worker's `send_email` binding. The visitor's address is the Reply-To. Each proposed
  time is attached as a tentative `.ics`.
- The owner's inbox is a Worker secret (`OWNER_INBOX`). It is never in the repo.
- No email is sent to the visitor, so the form cannot be used to send spam.
- **My calls:** no CAPTCHA, so agents can use it; rate limiting by binding only, no
  Durable Object.
- Fallback: if the API is missing, unconfigured or failing, the page opens a prefilled
  `mailto:emailme@geraltheart.com` and offers the `.ics` as a download. This path
  needs no secrets.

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
the resume content or `print.css` changes.

## Deploy

The owner connects the repo to Cloudflare (Workers Builds) and moves the domain. The
README lists the steps: build command, the `OWNER_INBOX` secret, Email Routing
destination verification, and the bot settings that affect AI crawlers.

- Repo: `GHeart01/geraltheart.com` (**my call**; `Portfolio2027` is the rejected attempt).
- Worker name: `geraltheart-com`.

## Left to the builder

Exact template markup, test layout, console command set, the wording of the hidden
note, and the choice of Poly Haven texture, within the budget above.

## Owner change, 2026-11-28: no pause control

The owner asked for the "Pause motion" control to be removed; the motion is to be
tuned until it is right instead. Remove the control and its script from every page.
This overrides any mention of a pause control above. Motion still stops under
`prefers-reduced-motion`, when the tab is hidden, and when a plate is off screen.
Because nothing can pause it, a plate's animation must also be CSS-only and must not
depend on JavaScript to run or stop.
