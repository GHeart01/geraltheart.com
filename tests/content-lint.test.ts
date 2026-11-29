import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROOT } from '../scripts/build';
import { DENYLIST_FILE, PUBLIC_EMAIL, lintText, lintTree, parseDenylist } from '../scripts/lint-content';

const rules = (file: string, text: string, terms: string[] = []) => lintText(file, text, terms).map((f) => f.rule);

describe('content lint', () => {
  it('passes on the source folders and on the built site', () => {
    const { files, findings } = lintTree();
    expect(findings).toEqual([]);
    expect(files).toBeGreaterThan(30);
  });

  it('flags a phone number in any file', () => {
    const number = ['555', '867', '5309'].join('-');
    expect(rules('src/client/boot.ts', `call ${number}`)).toContain('phone-number');
    expect(rules('content/site.ts', `call (555) ${number.slice(4)}`)).toContain('phone-number');
    expect(rules('content/site.ts', `call ${number.replace(/-/g, '')}`)).toContain('phone-number');
    expect(rules('dist/index.html', `<p>call ${number.replace(/-/g, '')}</p>`)).toContain('phone-number');
    expect(rules('dist/index.html', `<link href="/assets/site-${number.replace(/-/g, '')}.css">`)).toEqual([]);
  });

  it('allows only the public email address', () => {
    expect(rules('content/site.ts', `write to ${PUBLIC_EMAIL}`)).toEqual([]);
    expect(rules('worker/meeting.ts', `to: ${['someone', 'example.org'].join('@')}`)).toContain('unlisted-email');
  });

  it('flags denylisted terms by entry number, whatever the case, plural or hyphenation', () => {
    const terms = ['ZZInternal', 'qq-7x'];
    expect(rules('content/site.ts', 'synced with ZZInternal nightly', terms)).toEqual(['denylist#1']);
    expect(rules('src/render/work.ts', 'two zzinternals', terms)).toEqual(['denylist#1']);
    expect(rules('dist/index.md', 'the QQ-7X cell', terms)).toContain('denylist#2');
    expect(rules('content/site.ts', 'nothing to see', terms)).toEqual([]);
  });

  it('keeps no forbidden term in the repository, in any form', () => {
    const source = readFileSync(join(ROOT, 'scripts', 'lint-content.ts'), 'utf8');
    expect(source).not.toMatch(/createHash|[0-9a-f]{16,}/);
    expect(lintText('content/site.ts', 'synced with ZZInternal nightly')).toEqual([]);
    expect(readFileSync(join(ROOT, '.gitignore'), 'utf8').split('\n')).toContain(DENYLIST_FILE);
  });

  it('reads the denylist from the ignored file only, and reports when it is absent', () => {
    const dir = mkdtempSync(join(tmpdir(), 'lint-'));
    try {
      mkdirSync(join(dir, 'content'));
      writeFileSync(join(dir, 'content', 'site.ts'), 'synced with ZZInternal nightly\n');
      expect(lintTree(dir, ['content'])).toMatchObject({ files: 1, findings: [], denylist: null });
      writeFileSync(join(dir, DENYLIST_FILE), '# local only\nzzinternal\n');
      const result = lintTree(dir, ['content']);
      expect(result.denylist).toBe(1);
      expect(result.findings).toEqual([{ file: 'content/site.ts', line: 1, rule: 'denylist#1' }]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('flags em dashes and decorative symbols, and allows the middle dot', () => {
    const dash = String.fromCodePoint(0x2014);
    const star = String.fromCodePoint(0x2726);
    const arrow = String.fromCodePoint(0x2192);
    expect(rules('content/site.ts', `fast ${dash} and light`)).toEqual(['symbol']);
    expect(rules('public/favicon.svg', `<!-- ${star} star -->`)).toEqual(['symbol']);
    expect(rules('src/client/boot.ts', `// a ${arrow} b`)).toEqual(['symbol']);
    expect(rules('content/site.ts', `Software Engineer ${String.fromCodePoint(0xb7)} Austin, TX`)).toEqual([]);
  });

  it('flags model-number shapes and headcounts in prose only', () => {
    const model = ['B', '72', 'KQ', '4'].join('');
    expect(rules('content/site.ts', `runs on a ${model}`)).toContain('model-number');
    expect(rules('dist/assets/boot.js', `import "./chunk-${model}.js"`)).toEqual([]);
    expect(rules('content/site.ts', 'used by 40 operators')).toContain('headcount');
    expect(rules('content/site.ts', 'C2PA, BM25, Qwen3-VL-2B, AES-256-GCM, Ed25519, 23 tools, 57 tests')).toEqual([]);
  });

  it('checks the text of an HTML page but not its attributes', () => {
    const model = ['B', '72', 'KQ', '4'].join('');
    expect(rules('dist/index.html', `<link href="/assets/site-${model}.css">`)).toEqual([]);
    expect(rules('dist/index.html', `<p>the ${model} machine</p>`)).toContain('model-number');
  });

  it('reads test snapshots and dot files too, and leaves only binaries and the lockfile unread', () => {
    const dir = mkdtempSync(join(tmpdir(), 'lint-'));
    const address = ['someone', 'example.org'].join('@');
    try {
      mkdirSync(join(dir, 'tests', '__snapshots__'), { recursive: true });
      writeFileSync(join(dir, 'tests', '__snapshots__', 'page.test.ts.snap'), `exports[\`page 1\`] = \`write to ${address}\`;\n`);
      writeFileSync(join(dir, '.gitignore'), `# ask ${address}\n`);
      writeFileSync(join(dir, '.nvmrc'), '22\n');
      writeFileSync(join(dir, 'package-lock.json'), `{"note":"${address}"}\n`);
      writeFileSync(join(dir, 'picture.png'), address);
      const { files, findings } = lintTree(dir, ['tests']);
      expect(files).toBe(3);
      expect(findings.map((f) => `${f.file}: ${f.rule}`).sort()).toEqual(['.gitignore: unlisted-email', 'tests/__snapshots__/page.test.ts.snap: unlisted-email']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('parses a denylist file', () => {
    expect(parseDenylist('alpha, beta # note\n\n# a comment, with a comma\ngamma')).toEqual(['alpha', 'beta', 'gamma']);
  });
});
