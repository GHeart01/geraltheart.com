# geraltheart.com

The personal site of Geralt Heart, a software engineer in Austin, TX. It looks like a
screenprint poster: flat spot inks on warm paper that darken where they overlap. The overprint
is also the idea. The same way two inks make a third colour that neither holds alone, the site
keeps a few things in plain sight for anyone who looks closely, as a nod to steganography and
to the Steganography Decoder listed on the Work page. This file does not spell them out.

It is a static site with a small Cloudflare Worker behind it. There is no framework, no
client-side routing, no analytics and no third-party request. Every page is complete HTML and
reads the same with scripts off.

The full specification, with the reasons for each decision, is in `docs/design.md`.

## What is in it

### Pages

| Path | What |
| --- | --- |
| `/` | landing poster: name, six links, one credit line |
| `/work/` | four projects and the cipher plate |
| `/experience/` | roles, education, skills |
| `/contact/` | meeting request form |
| `/resume/` | the whole profile on one printable page, with a PDF as a secondary link |

Unknown paths get a styled 404 page.

### Outputs for AI systems

Most programs that read sites do not run JavaScript, so everything is in the HTML, and the
same content is published in forms that are easier to parse. All of it is generated from one
file, `content/site.ts`, so the copies cannot drift apart.

- `/index.md`: the whole profile as one markdown file, and the markdown copy of the landing
  page. `/resume/index.md` is the same file.
- A markdown copy of every other page beside its HTML: `/work/index.md`, `/experience/index.md`,
  `/contact/index.md`. Each page names its copy with `<link rel="alternate" type="text/markdown">`.
- Content negotiation: a request to one of the five pages whose `Accept` header prefers
  `text/markdown` to `text/html` gets the markdown copy, with `Vary: Accept` and a `Link` header
  naming the HTML page as canonical. Browsers, and `*/*`, get the HTML as before.
- `/llms.txt`: a short index of the site, the markdown copies, the MCP endpoint and the meeting
  API.
- `/robots.txt` (allow all) and `/sitemap.xml`. Comment lines at the top of `robots.txt` name
  `llms.txt`, `/mcp` and the server card, for agents that read nothing else.
- JSON-LD on each of the five pages, stating only what the page shows.
- `/mcp`: a Model Context Protocol server over stateless Streamable HTTP, written without a
  library. Calls by POST, no authentication. It has six tools (`get_profile`, `list_projects`,
  `get_project`, `get_experience`, `get_resume`, `request_meeting`) and serves `/index.md` as a
  resource. A plain GET (a person, or a crawler) gets a short description of the endpoint, as
  markdown or as HTML for a browser; a GET asking for `text/event-stream` still gets 405, as the
  transport requires.
- MCP Server Card (SEP-2127) at `/mcp/server-card`, the place the extension recommends, and the
  same card at `/.well-known/mcp/server-card.json`, where the earlier draft put it. It names the
  server, its version, its one streamable-HTTP remote and the protocol revisions it serves.
- AI Catalog at `/.well-known/ai-catalog.json` (spec v0.9), with one entry linking to the card.
- WebMCP: on the contact page, a browser that has the WebMCP API (`document.modelContext`, or
  `navigator.modelContext` in the first builds of Chrome's origin trial) is offered the meeting
  form as one tool. It is feature-detected and has no polyfill; other browsers never download it.

An example call against the local server:

```sh
curl -s -X POST http://localhost:8917/mcp \
  -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_projects","arguments":{}}}'
```

The answer is a JSON-RPC result whose `content` holds the projects as text. `tools/list`
returns the six tools with their input schemas.

### Meeting requests

The form on `/contact/` takes a name, an email address, a topic, a length and up to three
proposed times. `POST /api/meeting` validates the request, rate-limits it and sends it to the
owner as one email through Cloudflare Email Sending. The visitor's address is the Reply-To,
and each proposed time is attached as a tentative calendar file. Nothing is ever mailed to the
visitor, so the form cannot be used to send mail to anyone else. The `/mcp` tool
`request_meeting` goes through the same function and the same limits: 3 requests a minute for
one caller and 10 a minute for all callers together.

Fallback: when the API is missing, not configured or failing, the page offers a prefilled
email to `emailme@geraltheart.com` and the first proposed time as a calendar file to download.
That path needs no secret. With scripts off, the browser posts the form itself and the Worker
answers with the contact page, the result in place of the form.

### Desktop and phone versions

One URL and one HTML document per page, with two separately authored stylesheets. `phone.css`
applies up to 640px wide and `desktop.css` above that, as exact opposites, so one of the two
always applies. The phone layout has fewer and deeper vaults, a stacked wordmark, single-column
pages and tap targets of at least 44px. The cipher plate's Decode button works on
both; the pointer-following lens on the Work page is desktop only.

### Performance budget

No WebGL, no canvas, no blur and no backdrop filter. Only `transform` is animated, the motion
is CSS alone, and it stops under `prefers-reduced-motion`.

`npm run check:budget` measures every built page and fails when one is over. Sizes in KB,
compressed (HTML, CSS and JS as gzip, fonts and the grain tile as file sizes), measured on
2026-11-29:

| Page | HTML | CSS | JS | Fonts | Grain |
| --- | --- | --- | --- | --- | --- |
| Budget | | 12.00 | 15.00 | 80.00 | 30.00 |
| `/` | 1.34 | 9.80 | 9.98 | 71.44 | 11.25 |
| `/work/` | 2.98 | 9.80 | 9.98 | 71.44 | 11.25 |
| `/experience/` | 2.93 | 9.80 | 9.98 | 71.44 | 11.25 |
| `/contact/` | 2.52 | 9.80 | 9.98 | 71.44 | 11.25 |
| `/resume/` | 4.45 | 10.42 | 9.98 | 71.44 | 11.25 |
| 404 | 0.98 | 9.80 | 9.98 | 71.44 | 11.25 |

The script counts on the cautious side: both device stylesheets, every script chunk a page
could ever load, and both font files, for every page. A real visit downloads less. The landing
and contact pages, for example, use only the sans.

## Run it locally

Node 22.12 or newer (`.nvmrc` says 22).

```sh
npm ci
npm run build          # writes dist/
npm run dev            # builds dist/ again, then serves it with the Worker at http://localhost:8917
```

`npm run dev` has its port fixed in `package.json`. For another port, call wrangler directly:
`npx wrangler dev --port 8787`.

The checks:

```sh
npm run typecheck      # the build code, the browser code and the Worker
npm test               # vitest; builds dist/ first
npm run lint:content   # privacy and wording rules, see below
npm run check:budget   # the table above; run npm run build first
```

The test files that drive a browser look for Chrome in `CHROME_PATH` and then in the usual
install locations, and skip themselves when there is none.

`npm run lint:content` fails on a phone number, on any email address other than
`emailme@geraltheart.com`, and on em dashes and decorative symbols. In prose (the content file,
markdown and the text of the built pages) it also fails on anything shaped like a model or part
number and on a count of people or machines. It can also check a list of
forbidden terms from a `.content-denylist` file in the repository root, one term per line.
That file is git-ignored and is not part of this repository; without it the lint skips that
rule and says so.

### Without secrets

Everything works with no secret set, except email delivery. Without `OWNER_INBOX`,
`POST /api/meeting` answers 503 with `{"ok":false,"error":"not_configured"}` and the contact
page falls back to the prefilled email described above.

To try the sending path locally, copy `.dev.vars.example` to `.dev.vars` (git-ignored) and
restart `npm run dev`. Under `wrangler dev` no mail leaves the machine: the message and its
attachments are written under `.wrangler/tmp/` and the paths are printed in the terminal.

## Project layout

```
content/site.ts      all people-facing text; content/types.ts holds its types
src/render/          page templates; src/render/ai/ makes index.md, llms.txt, JSON-LD, robots, sitemap
src/styles/          site.css (shared), desktop.css, phone.css, print.css (resume)
src/client/          boot.ts and the scripts it loads only where they are used
shared/              code used by both the page and the Worker: meeting validation, calendar files, time zones
worker/              index.ts (router), meeting.ts (POST /api/meeting), mcp.ts and mcp/ (the MCP server)
scripts/             build, vault geometry, content lint, budget check, plate image, resume PDF
public/              files copied as they are: icons, share image, resume PDF, grain.webp, plate.png, _headers
tests/               vitest
docs/design.md       the specification
wrangler.jsonc       Cloudflare configuration, with the deploy steps in its opening comment
```

Cloudflare serves the files in `dist/` without running the Worker, except for the paths listed
in `run_worker_first` in `wrangler.jsonc`: `/api/*`, `/mcp`, the server card and the AI Catalog,
and the five pages (for the markdown negotiation, `worker/pages.ts`). A page view therefore counts
as one Worker request; assets, fonts and the markdown files themselves do not.

## Deploy

For the owner. The site is deployed by Cloudflare Workers Builds from the GitHub repository;
nothing in this repository deploys by itself. The opening comment of `wrangler.jsonc` has the
same ten steps with more detail. The domain keeps serving the old site until step 8.

1. **Destination address.** In the Cloudflare dashboard, Compute > Email Service > Email
   Routing > Destination Addresses: check that the private inbox is listed as verified. If it
   is not, add it and follow the link in the verification email. On the Workers Free plan,
   Email Sending delivers only to verified destination addresses.
2. **Email Sending onboarding.** Compute > Email Service > Email Sending > Onboard Domain:
   choose `geraltheart.com`. The Worker sends from `emailme@geraltheart.com`, and the sender
   must be on an onboarded domain. This step adds a `_dmarc` record if the domain has none;
   look at it first if another service also sends mail from the domain.
3. **Create the Worker.** Workers & Pages > Create application > GitHub: choose the
   repository. The project name must be `geraltheart-com`, the `name` in `wrangler.jsonc`, or
   the build fails. Build command: `npm run build`. Deploy command: leave it as
   `npx wrangler deploy`. Save and Deploy. Workers Builds ignores the `build` key in
   `wrangler.jsonc`, so the build command has to be set here.
4. **Open the workers.dev address** the deploy prints. The pages load, and the form already
   works by falling back to email, because no secret is set yet.
5. **Set the secret.** Worker > Settings > Variables and Secrets > Add, type Secret, name
   `OWNER_INBOX`, value the verified inbox from step 1, then Deploy. Or run
   `npx wrangler secret put OWNER_INBOX`. The address is never written in this repository.
6. **Send one request** from the workers.dev address. Check the inbox, check that Reply
   addresses the visitor, and open the attached calendar files. Email Sending > Activity log
   shows the send. The Email Routing summary lists Worker mail as "dropped" even when it
   arrived.
7. **Bot and AI crawler settings** on the domain: Security > Settings, filter "Bot traffic".
   These decide whether AI systems and other programs can reach the site at all.
   - AI crawler and agent access: set Search, Agent and Training to "Allow (do not block)".
     Any other choice also makes Cloudflare put its own lines above the site's `robots.txt`.
   - AI Labyrinth: off. It adds hidden links to the pages.
   - Bot Fight Mode: off, or programs that post to `/api/meeting` and `/mcp` are challenged.
   - Then AI Crawl Control > Crawlers: no crawler set to Block.
8. **Move the domain.** `wrangler.jsonc` sets no route on purpose, so that a deploy never
   moves the live domain.
   - Old site on Pages: DNS > Records, delete the CNAME that points at `pages.dev`; then the
     Pages project > Custom domains > Remove domain.
   - Old site on a Worker: that Worker > Settings > Domains & Routes, remove the domain.
   - Then this Worker > Settings > Domains & Routes > Add > Custom Domain: `geraltheart.com`.
     Do the same for `www`, or add a redirect rule for it. The site is unreachable for a short
     time between removing and adding.
9. **Check from outside**, on the real domain. The settings of step 7 do not apply on the
   workers.dev address, so a test there proves nothing about them.

   ```sh
   # the site's own file, with no "# BEGIN Cloudflare" block above it
   curl -s https://geraltheart.com/robots.txt

   # the page and the headers of public/_headers, not a challenge page
   curl -si https://geraltheart.com/

   # expect {"jsonrpc":"2.0","id":1,"result":{}}
   curl -si -X POST https://geraltheart.com/mcp \
     -H 'content-type: application/json' \
     -d '{"jsonrpc":"2.0","id":1,"method":"ping"}'

   # expect 400 and a list of field errors; reaches the Worker and sends no mail
   curl -si -X POST https://geraltheart.com/api/meeting \
     -H 'content-type: application/json' \
     -d '{}'
   ```

   A complete request sends a real email to the owner and counts toward the limit of 3 a
   minute. Replace the time with one in the next 90 days:

   ```sh
   curl -si -X POST https://geraltheart.com/api/meeting \
     -H 'content-type: application/json' \
     -d '{"name":"Deploy check","email":"emailme@geraltheart.com","topic":"Something else","lengthMinutes":15,"timeZone":"America/Chicago","times":["2027-01-12T15:00:00-06:00"]}'
   ```

   It answers 200 with `{"ok":true}` once the secret is set, and 503 with
   `"error":"not_configured"` before that. Then send one more request from the form. Also look
   once, under Speed and Scrape Shield, for features that add scripts to pages (Rocket Loader,
   Email Address Obfuscation, Web Analytics): the Content-Security-Policy in `public/_headers`
   allows scripts from this site only.
10. **Turn off the workers.dev address** last, once the domain serves the site: add
    `"workers_dev": false` to `wrangler.jsonc` and deploy. Steps 4 and 6 need that address, so
    do not turn it off earlier.

## Get found by AI search

Many agents search the web first and read pages second, so being in the search indexes matters
as much as anything on the site. None of this is done by the build; the owner does it once,
after step 9 of the deploy.

1. **Check the crawlers get through.** From any machine outside Cloudflare:

   ```sh
   curl -s -o /dev/null -w '%{http_code}\n' -A 'Mozilla/5.0 (compatible; ClaudeBot/1.0)' https://geraltheart.com/
   ```

   ```sh
   curl -s -o /dev/null -w '%{http_code}\n' -A 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)' https://geraltheart.com/
   ```

   Both should print 200. A 403, or a 200 whose body is a challenge page, means a setting of
   step 7 is still blocking them. Also check the markdown path:

   ```sh
   curl -si -H 'Accept: text/markdown' https://geraltheart.com/work/
   ```

2. **Google Search Console** (search.google.com/search-console): add the domain property,
   verify it with the DNS record it gives, and submit `https://geraltheart.com/sitemap.xml`.
3. **Bing Webmaster Tools** (bing.com/webmasters): import the site from Search Console, or add it
   and submit the same sitemap. Several AI search products use Bing's index.
4. **MCP Registry** (registry.modelcontextprotocol.io): publish the server so MCP clients can find
   it without visiting the site. Install `mcp-publisher` as its documentation says, run
   `mcp-publisher init` in an empty folder, and fill the generated `server.json` from the server
   card (`/mcp/server-card`): the same `name` (`com.geraltheart/profile`), `description`,
   `version` and `remotes`. The `com.geraltheart` namespace is proved by DNS: run
   `mcp-publisher login dns --domain geraltheart.com`, add the TXT record it prints, then
   `mcp-publisher publish`. Publish again when the server's version changes.

## Edit the content

All text is in `content/site.ts`: profile, links, projects, roles, education, skills and the
wording of the form. Pages, `/index.md`, `/llms.txt`, JSON-LD, the resume and the MCP answers
are generated from it. After a change:

```sh
npm test
npm run lint:content
```

Two small copies of facts from that file exist so the browser does not download all of it:
`src/client/console/data.ts`, and the topic and length lists in `shared/meeting.ts`. Tests
compare both with `content/site.ts` and fail when they differ.

**Resume PDF, share image and icons.** `public/geralt-heart-resume.pdf` is printed from the
`/resume/` page with a local Chrome. It is not made by the build, because Cloudflare's build
image has no Chrome. After changing the resume content or `src/styles/print.css`, run:

```sh
npm run render:public
```

and commit the changed files in `public/`. The same command also redraws the share image
(`og.png`) from the landing page and the icons from `public/favicon.svg`. The PDF carries a
fingerprint of the page it was printed from, and `tests/resume-pdf.test.ts` fails when it has
fallen behind.

**Plate image.** `public/plate.png` is written, byte for byte, by `scripts/payload.ts`:

```sh
npx tsx scripts/payload.ts            # writes public/plate.png
npx tsx scripts/payload.ts --check    # writes nothing; exits 1 unless the file matches the script
```

`tests/payload.test.ts` makes the same comparison.

The console easter egg prints the same drawing at 60 by 20 pixels. `scripts/plate-art.ts` makes
that copy, and `tests/console.test.ts` fails when `src/client/console/data.ts` no longer matches
it. After changing the plate's drawing, paste the new value in:

```sh
npx tsx scripts/plate-art.ts          # prints the `art` value for src/client/console/data.ts
```

**Paper grain.** `public/grain.webp` is a 384px seamless grayscale tile made from the diffuse
map of the Poly Haven texture credited below. The script that made it is not in this
repository. Three things are tied to the exact tile, so change them together when replacing
it: the version in the tile's address in `src/styles/site.css` (`/grain.webp?v=1`; the file is
cached for a year under that address), the colour `--paper-under-grain` in the same file (the
paper colour divided by the tile's mean brightness), and the checksum and mean in
`tests/css.test.ts`. The budget for the tile is 30 KB.

## Credits

- Paper grain derived from "White Stucco" (`white_stucco`) by Amal Kumar, Poly Haven, CC0:
  https://polyhaven.com/a/white_stucco
- Encode Sans, by The Encode Project Authors, SIL Open Font License 1.1. Served as a variable
  font from `@fontsource-variable/encode-sans`. The PDF is printed with the static cuts in
  `@fontsource/encode-sans-expanded` and `@fontsource/encode-sans-semi-expanded`.
- STIX Two Text, by The STIX Fonts Project Authors, SIL Open Font License 1.1. Served as a
  variable font from `@fontsource-variable/stix-two-text`. The PDF is printed with the static
  cuts in `@fontsource/stix-two-text`.

The font packages are development dependencies. The build copies the two Latin-subset variable
files into `dist/`; the static cuts are never served. Licence text: https://openfontlicense.org

MakinoMCP, one of the projects listed on the Work page, is not made or endorsed by Makino.
