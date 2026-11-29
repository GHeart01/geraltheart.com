/**
 * Content safety check. This repository is public and the day job is in a regulated environment,
 * so nothing private or internal may reach it: no phone number, no email address other than the
 * public one, no internal system names, no machine model numbers, no headcounts.
 *
 *   npm run lint:content     scans content/, src/, worker/, shared/, public/ and dist/ (if built),
 *                            plus docs/, scripts/, tests/ and the text files in the repository root
 *
 * Rules:
 *   phone-number     anything shaped like a phone number, in every scanned file; in prose, a
 *                    bare run of ten or eleven digits counts too
 *   unlisted-email   any address other than the public one, in every scanned file
 *   denylist         specific internal names and model numbers. The terms are NOT in this
 *                    repository in any form, hashed or otherwise: a short name can be recovered
 *                    from an unsalted hash in seconds. They live, one per line, in a
 *                    .content-denylist file in the repository root, which .gitignore excludes.
 *                    Without that file the rule checks nothing and the lint says so. A hit is
 *                    reported by entry number, never by text.
 *   symbol           an em dash or a decorative symbol (arrows, stars, box drawing, dingbats,
 *                    emoji), in every scanned file. The copy rule is plain wording.
 *   model-number     tokens shaped like a model or part number, in prose only
 *   headcount        a number followed by a word for people or machines, in prose only
 *
 * "Prose" is content/, the markdown and text files, and the text of the built HTML pages. The two
 * pattern rules are not applied to code, where hashed file names would trip them.
 *
 * What this lint cannot read:
 *   - Binary files. The resume PDF's text is compressed, so a term in it does not show in its
 *     bytes. The PDF is printed from the /resume/ page, which is linted, and carries a fingerprint
 *     of that page; tests/resume-pdf.test.ts fails when the two no longer match.
 *   - package-lock.json: machine-written hashes, in which any short term turns up by chance.
 *   - A denylist entry of more than one word. Terms are matched word by word, so keep each entry
 *     to a single word (hyphens are fine).
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export interface Finding {
  file: string;
  line: number;
  rule: string;
}

export const PUBLIC_EMAIL = 'emailme@geraltheart.com';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const SCAN_ROOTS = ['content', 'src', 'worker', 'shared', 'public', 'dist', 'docs', 'scripts', 'tests'] as const;
/** Files in the repository root that are not scanned: the lockfile is machine-written hashes. */
const ROOT_SKIP = new Set(['package-lock.json']);

export const DENYLIST_FILE = '.content-denylist';

/** One term per line (or comma separated); "#" starts a comment. */
export function parseDenylist(raw: string): string[] {
  return raw
    .split('\n')
    .flatMap((line) => line.replace(/#.*$/, '').split(','))
    .map((term) => term.trim())
    .filter(Boolean);
}

/** The terms in the git-ignored denylist file, or null when the file is absent. */
export function localDenylist(root: string = ROOT): string[] | null {
  const file = join(root, DENYLIST_FILE);
  return existsSync(file) ? parseDenylist(readFileSync(file, 'utf8')) : null;
}

const PHONE = /(?<![\w.-])(?:\+?\d{1,2}[-.\s]?)?\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}(?![\w-])/g;
const PHONE_BARE = /(?<![\w.+-])\+?\d{10,11}(?![\w.-])/;
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
// Capital letters with digits on both sides or between them, e.g. "AB12CD3". It needs five or
// more characters and two or more digits, so ordinary names such as "C2PA" or "B2B" pass.
const MODEL = /\b[A-Z0-9]*[A-Z]+\d+[A-Z]+\d*[A-Z0-9]*\b/g;
const HEADCOUNT =
  /\b\d+\+?\s*(?:users|people|employees|staff|operators|machinists|technicians|engineers|work[- ]?cent(?:er|re)s|machines|cells)\b/gi;
const WORD = /[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*/g;
// Em dash and horizontal bar, bullets, arrows, box drawing, geometric shapes, miscellaneous symbols,
// dingbats, the later arrow and star blocks, and emoji. The middle dot (U+00B7) is not here: the
// approved design uses it as a separator.
const SYMBOL = /[\u2014\u2015\u2022\u2023\u2190-\u21FF\u2500-\u27BF\u2B00-\u2BFF\u{1F000}-\u{1FAFF}]/u;

/** Every form of a word that is checked against the denylist: its parts, and runs of parts. */
function candidates(word: string): string[] {
  const parts = word.toLowerCase().split('-');
  const out = new Set<string>();
  for (let i = 0; i < parts.length; i++) {
    for (let j = i; j < parts.length; j++) {
      const run = parts.slice(i, j + 1).join('-');
      out.add(run);
      if (run.endsWith('s')) out.add(run.slice(0, -1));
    }
  }
  return [...out];
}

function isProse(file: string): boolean {
  return file.startsWith('content/') || /\.(md|txt|html)$/i.test(file);
}

/** The text of an HTML page: tags, styles and scripts removed, JSON-LD kept. */
function htmlText(source: string): string {
  return source
    .replace(/<style[\s\S]*?<\/style>/gi, (m) => m.replace(/[^\n]/g, ''))
    .replace(/<script(?![^>]*application\/ld\+json)[\s\S]*?<\/script>/gi, (m) => m.replace(/[^\n]/g, ''))
    .replace(/<[^>]*>/g, ' ');
}

/**
 * Lints one file's text. `file` is the path from the repository root, with forward slashes.
 * `terms` is the denylist; entry numbers in findings count from 1 in its order.
 */
export function lintText(file: string, text: string, terms: readonly string[] = []): Finding[] {
  const findings: Finding[] = [];
  const deny = terms.map((t) => t.trim().toLowerCase());
  const prose = isProse(file);
  const proseLines = prose ? (file.endsWith('.html') ? htmlText(text) : text).split('\n') : [];

  text.split('\n').forEach((lineText, i) => {
    const line = i + 1;
    const add = (rule: string) => findings.push({ file, line, rule });

    const proseLine = proseLines[i];
    if (PHONE.test(lineText) || (proseLine !== undefined && PHONE_BARE.test(proseLine))) add('phone-number');
    PHONE.lastIndex = 0;
    for (const m of lineText.matchAll(EMAIL)) {
      if (m[0].toLowerCase() !== PUBLIC_EMAIL) {
        add('unlisted-email');
        break;
      }
    }
    if (SYMBOL.test(lineText)) add('symbol');
    const hit = new Set<number>();
    for (const m of lineText.matchAll(WORD)) {
      for (const c of candidates(m[0])) {
        const n = deny.indexOf(c);
        if (n >= 0) hit.add(n);
      }
    }
    for (const n of hit) add(`denylist#${n + 1}`);

    if (proseLine !== undefined) {
      for (const m of proseLine.matchAll(MODEL)) {
        if (m[0].length >= 5 && (m[0].match(/\d/g) ?? []).length >= 2) {
          add('model-number');
          break;
        }
      }
      if (HEADCOUNT.test(proseLine)) add('headcount');
      HEADCOUNT.lastIndex = 0;
    }
  });
  return findings;
}

// Every kind of text file the repository holds, test snapshots and dot files included.
const TEXT_FILE =
  /\.(json|jsonc|md|ts|tsx|js|mjs|txt|xml|ya?ml|css|html|svg|webmanifest|snap)$|(^|\/)_headers$|(^|\/)_redirects$|(^|\/)\.dev\.vars\.example$|(^|\/)\.(gitignore|nvmrc)$/i;

/** True for the error a file system call gives when the entry has just been removed. */
function gone(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as NodeJS.ErrnoException).code === 'ENOENT';
}

/** Lists the files under a directory. An entry that disappears while it is listed is counted, not thrown. */
function walk(dir: string, out: string[], skipped: { count: number }): string[] {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch (error) {
    if (!gone(error)) throw error;
    skipped.count++;
    return out;
  }
  for (const name of names) {
    const path = join(dir, name);
    try {
      if (statSync(path).isDirectory()) walk(path, out, skipped);
      else out.push(path);
    } catch (error) {
      if (!gone(error)) throw error;
      skipped.count++;
    }
  }
  return out;
}

export interface TreeResult {
  files: number;
  findings: Finding[];
  /** Number of terms in the local denylist, or null when .content-denylist does not exist. */
  denylist: number | null;
  /** Files that disappeared between listing and reading, which happens when dist/ is rebuilt. */
  skipped: number;
}

/** Lints every text file under the scan roots that exist, and the text files in the root itself. */
export function lintTree(root: string = ROOT, roots: readonly string[] = SCAN_ROOTS): TreeResult {
  const terms = localDenylist(root);
  const findings: Finding[] = [];
  const skipped = { count: 0 };
  let files = 0;
  const paths: string[] = [];
  for (const r of roots) {
    const dir = join(root, r);
    if (existsSync(dir)) walk(dir, paths, skipped);
  }
  for (const name of readdirSync(root)) {
    const path = join(root, name);
    // The denylist file holds the forbidden terms, so it is the one text file never scanned.
    if (!ROOT_SKIP.has(name) && name !== DENYLIST_FILE && statSync(path).isFile()) paths.push(path);
  }
  for (const path of paths) {
    const file = relative(root, path).split('\\').join('/');
    if (!TEXT_FILE.test(file)) continue;
    let text: string;
    try {
      text = readFileSync(path, 'utf8');
    } catch (error) {
      if (!gone(error)) throw error;
      skipped.count++;
      continue;
    }
    files++;
    findings.push(...lintText(file, text, terms ?? []));
  }
  return { files, findings, denylist: terms === null ? null : terms.length, skipped: skipped.count };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { files, findings, denylist, skipped } = lintTree();
  for (const f of findings) console.error(`${f.file}:${f.line}  ${f.rule}`);
  if (denylist === null) {
    console.warn(
      `content lint: NOTICE: ${DENYLIST_FILE} is not present, so the internal-name check (rule "denylist") is OFF.\n` +
        `  Create ${DENYLIST_FILE} in the repository root with one forbidden term per line. It is git-ignored; never commit it.`,
    );
  } else if (denylist === 0) {
    console.warn(`content lint: NOTICE: ${DENYLIST_FILE} is empty, so the internal-name check (rule "denylist") is OFF.`);
  }
  if (findings.length) {
    console.error(`\ncontent lint: ${findings.length} finding(s) in ${files} files`);
    process.exit(1);
  }
  if (skipped) {
    console.error(`content lint: ${skipped} file(s) disappeared during the scan (dist/ was being rebuilt). Run the lint again.`);
    process.exit(1);
  }
  console.log(`content lint: ${files} files, no findings${denylist ? `, ${denylist} denylist term(s) checked` : ''}`);
}
