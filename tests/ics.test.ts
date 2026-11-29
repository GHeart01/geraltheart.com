/**
 * The calendar files (shared/ics.ts): folding, escaping, and a round trip through a strict reader
 * written here, which refuses anything RFC 5545 does not allow in the parts these files use.
 */
import { describe, expect, it } from 'vitest';
import { escapeText, foldLine, icsCalendar, icsFilename, meetingIcs, meetingUid, utcStamp } from '../shared/ics';
import { MEETING_TOPICS, meetingText, type MeetingRequest } from '../shared/meeting';

const octets = (text: string) => new TextEncoder().encode(text).length;

interface Property {
  name: string;
  params: string;
  value: string;
}
interface Component {
  name: string;
  properties: Property[];
  children: Component[];
}

/** Undoes TEXT escaping, and throws on a backslash that escapes nothing. */
function unescapeText(value: string): string {
  return value.replace(/\\(.?)/g, (_all, c: string) => {
    if (c === 'n' || c === 'N') return '\n';
    if (c === '\\' || c === ';' || c === ',') return c;
    throw new Error(`bad escape \\${c}`);
  });
}

/**
 * A strict reader. Lines must end with CRLF and nothing else, no physical line may be longer than
 * 75 octets, every physical line must be whole UTF-8 on its own (so no character was split by a
 * fold), a continuation must start with exactly one space, and components must nest properly.
 */
function parseIcs(text: string): Component {
  const bytes = new TextEncoder().encode(text);
  if (!text.endsWith('\r\n')) throw new Error('does not end with CRLF');
  if (/[\r\n]/.test(text.replace(/\r\n/g, ''))) throw new Error('bare CR or LF');

  const physical: string[] = [];
  let from = 0;
  for (let i = 0; i < bytes.length - 1; i++) {
    if (bytes[i] === 13 && bytes[i + 1] === 10) {
      const line = bytes.subarray(from, i);
      if (line.length > 75) throw new Error(`line of ${line.length} octets`);
      physical.push(new TextDecoder('utf-8', { fatal: true }).decode(line));
      from = i + 2;
    }
  }

  const logical: string[] = [];
  for (const line of physical) {
    if (line.startsWith(' ')) {
      if (!logical.length) throw new Error('continuation with nothing to continue');
      logical[logical.length - 1] += line.slice(1);
    } else {
      if (line === '' || line.startsWith('\t')) throw new Error('empty line or tab continuation');
      logical.push(line);
    }
  }

  const root: Component = { name: 'ROOT', properties: [], children: [] };
  const stack = [root];
  for (const line of logical) {
    const m = /^([A-Z][A-Z0-9-]*)((?:;[A-Za-z0-9-]+=[^;:]*)*):([\s\S]*)$/.exec(line);
    if (!m) throw new Error(`not a content line: ${line}`);
    const [, name = '', params = '', value = ''] = m;
    if (/[\u0000-\u001f\u007f]/.test(value)) throw new Error(`control character in ${name}`);
    const top = stack[stack.length - 1] as Component;
    if (name === 'BEGIN') {
      const child: Component = { name: value, properties: [], children: [] };
      top.children.push(child);
      stack.push(child);
    } else if (name === 'END') {
      if (stack.length < 2 || top.name !== value) throw new Error(`END:${value} does not close ${top.name}`);
      stack.pop();
    } else {
      top.properties.push({ name, params, value });
    }
  }
  if (stack.length !== 1) throw new Error('unclosed component');
  if (root.children.length !== 1 || root.properties.length) throw new Error('expected exactly one top-level component');
  return root.children[0] as Component;
}

const prop = (c: Component, name: string): string => {
  const found = c.properties.filter((p) => p.name === name);
  if (found.length !== 1) throw new Error(`${name} appears ${found.length} times`);
  return (found[0] as Property).value;
};

const request = (over: Partial<MeetingRequest> = {}): MeetingRequest => ({
  name: 'Ada Lovelace',
  email: ['ada', 'example.org'].join('@'),
  topic: String(MEETING_TOPICS[0]),
  lengthMinutes: 45,
  timeZone: 'Europe/Berlin',
  times: ['2026-12-08T16:00:00+01:00', '2026-12-09T17:30:00+01:00'],
  ...over,
});
const NOW = new Date('2026-12-01T12:34:56Z');

describe('foldLine', () => {
  it('leaves a line of 75 octets alone and folds one of 76', () => {
    const exact = 'X'.repeat(75);
    expect(foldLine(exact)).toBe(exact);
    expect(foldLine(exact + 'Y')).toBe(`${exact}\r\n Y`);
  });

  it('counts the leading space of a continuation line toward its 75 octets', () => {
    const folded = foldLine('A'.repeat(75) + 'B'.repeat(74) + 'C'.repeat(74) + 'D');
    expect(folded.split('\r\n')).toEqual(['A'.repeat(75), ' ' + 'B'.repeat(74), ' ' + 'C'.repeat(74), ' D']);
    for (const line of folded.split('\r\n')) expect(octets(line)).toBeLessThanOrEqual(75);
  });

  it('never splits a character of more than one octet', () => {
    // 74 octets, then a two-octet letter that would straddle the limit.
    const two = foldLine('A'.repeat(74) + '\u00e9' + 'tail');
    expect(two.split('\r\n')).toEqual(['A'.repeat(74), ' \u00e9tail']);
    // A four-octet character (outside the Basic Multilingual Plane) stays whole as well.
    const four = foldLine('A'.repeat(73) + '\u{1F4C5}' + 'tail');
    expect(four.split('\r\n')).toEqual(['A'.repeat(73), ' \u{1F4C5}tail']);
    // A long run of three-octet characters: every line is whole and within the limit.
    const run = foldLine('SUMMARY:' + '\u65e5'.repeat(200));
    for (const line of run.split('\r\n')) {
      expect(octets(line)).toBeLessThanOrEqual(75);
      expect(line.replace(/^ /, '')).toMatch(/^(SUMMARY:)?\u65e5+$/);
    }
    expect(run.replace(/\r\n /g, '')).toBe('SUMMARY:' + '\u65e5'.repeat(200));
  });
});

describe('escapeText', () => {
  it('escapes backslash, semicolon, comma and line breaks', () => {
    expect(escapeText('a\\b;c,d\ne')).toBe('a\\\\b\\;c\\,d\\ne');
    expect(escapeText('one\r\ntwo\rthree')).toBe('one\\ntwo\\nthree');
    expect(escapeText('colon: and "quotes" stay')).toBe('colon: and "quotes" stay');
  });

  it('drops control characters and turns a tab into a space', () => {
    expect(escapeText('a\u0000b\u0007c\u001bd\u007fe')).toBe('abcde');
    expect(escapeText('a\tb')).toBe('a b');
  });

  it('round-trips through the reader', () => {
    for (const text of ['plain', 'a\\b', 'x;y,z', 'two\nlines', '\\n is not a line break', 'ends with \\', ';,;,\\\\']) {
      expect(unescapeText(escapeText(text)), text).toBe(text);
    }
  });
});

describe('icsCalendar', () => {
  it('writes UTC stamps', () => {
    expect(utcStamp(Date.UTC(2027, 0, 12, 21, 5, 9))).toBe('20270112T210509Z');
    expect(utcStamp(Date.UTC(2027, 0, 12, 21, 5, 9, 999))).toBe('20270112T210509Z');
  });

  it('is one tentative event with no method, organizer or attendee', () => {
    const text = icsCalendar({ uid: 'u1', start: Date.UTC(2027, 0, 12, 21), end: Date.UTC(2027, 0, 12, 21, 30), stamp: NOW.getTime(), summary: 'S' });
    expect(text.split('\r\n')).toEqual([
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//geraltheart.com//Meeting request//EN',
      'CALSCALE:GREGORIAN',
      'BEGIN:VEVENT',
      'UID:u1',
      'DTSTAMP:20261201T123456Z',
      'DTSTART:20270112T210000Z',
      'DTEND:20270112T213000Z',
      'SUMMARY:S',
      'STATUS:TENTATIVE',
      'TRANSP:OPAQUE',
      'END:VEVENT',
      'END:VCALENDAR',
      '',
    ]);
    expect(text).not.toMatch(/METHOD|ORGANIZER|ATTENDEE/);
  });
});

describe('meetingIcs', () => {
  it('round-trips a request with awkward text through the strict reader', () => {
    const m = request({
      name: 'Zo\u00eb "Z" O\'Neil; Jr, \u5c71\u7530 \\ co',
      note: `Line one, with a comma; and a semicolon\nLine two has a backslash \\ and a calendar \u{1F4C5}\n\n${'A long line that has to be folded more than once. '.repeat(8)}`,
    });
    const text = meetingIcs(m, 1, NOW);
    const calendar = parseIcs(text);

    expect(calendar.name).toBe('VCALENDAR');
    expect(prop(calendar, 'VERSION')).toBe('2.0');
    expect(prop(calendar, 'PRODID')).toBe('-//geraltheart.com//Meeting request//EN');
    expect(calendar.properties.some((p) => p.name === 'METHOD')).toBe(false);
    expect(calendar.children).toHaveLength(1);

    const event = calendar.children[0] as Component;
    expect(event.name).toBe('VEVENT');
    expect(event.properties.map((p) => p.name)).toEqual(['UID', 'DTSTAMP', 'DTSTART', 'DTEND', 'SUMMARY', 'DESCRIPTION', 'STATUS', 'TRANSP']);
    expect(event.properties.every((p) => p.params === '')).toBe(true);
    expect(prop(event, 'STATUS')).toBe('TENTATIVE');
    expect(prop(event, 'DTSTAMP')).toBe('20261201T123456Z');
    // 17:30 in Berlin in winter is 16:30 UTC; 45 minutes later is 17:15.
    expect(prop(event, 'DTSTART')).toBe('20261209T163000Z');
    expect(prop(event, 'DTEND')).toBe('20261209T171500Z');
    expect(unescapeText(prop(event, 'UID'))).toBe(meetingUid(m, 1));
    expect(unescapeText(prop(event, 'SUMMARY'))).toBe(`Meeting request: ${m.name}, ${m.topic}`);
    expect(unescapeText(prop(event, 'DESCRIPTION'))).toBe(meetingText(m));
    // The text really was folded, and more than once.
    expect(text.match(/\r\n /g)?.length).toBeGreaterThan(5);
  });

  it('makes one calendar per proposed time', () => {
    const m = request();
    const starts = m.times.map((_, i) => prop(parseIcs(meetingIcs(m, i, NOW)).children[0] as Component, 'DTSTART'));
    expect(starts).toEqual(['20261208T150000Z', '20261209T163000Z']);
    expect(() => meetingIcs(m, 2, NOW)).toThrow(RangeError);
    expect([icsFilename(0), icsFilename(2)]).toEqual(['proposed-time-1.ics', 'proposed-time-3.ics']);
  });

  it('gives the same proposal the same UID, and a different one a different UID', () => {
    const m = request();
    const uid = meetingUid(m, 0);
    expect(uid).toMatch(/^meeting-[0-9a-f]{16}@geraltheart\.com$/);
    // Stable: whenever the file is made, however the instant or the address is written, and whatever else changes.
    expect(prop(parseIcs(meetingIcs(m, 0, new Date('2026-12-02T00:00:00Z'))).children[0] as Component, 'UID')).toBe(uid);
    expect(meetingUid(request({ times: ['2026-12-08T15:00:00Z'] }), 0)).toBe(uid);
    expect(meetingUid(request({ email: m.email.toUpperCase(), name: 'Someone else', note: 'A note', topic: String(MEETING_TOPICS[1]) }), 0)).toBe(uid);
    // Different: another time, another length, another person.
    const others = [meetingUid(m, 1), meetingUid(request({ lengthMinutes: 30 }), 0), meetingUid(request({ email: ['eve', 'example.org'].join('@') }), 0)];
    expect(new Set([uid, ...others]).size).toBe(4);
  });
});

describe('the strict reader itself', () => {
  const good = meetingIcs(request(), 0, NOW);
  it('accepts a good file', () => {
    expect(() => parseIcs(good)).not.toThrow();
  });
  it.each([
    ['bare line feeds', good.replace(/\r\n/g, '\n')],
    ['a missing final line break', good.slice(0, -2)],
    ['an over-long line', good.replace('SUMMARY:', 'SUMMARY:' + 'x'.repeat(80))],
    ['an unescaped line break in a value', good.replace('SUMMARY:', 'SUMMARY:a\rb')],
    ['an unclosed component', good.replace('END:VEVENT\r\n', '')],
    ['a line that is not a property', good.replace('STATUS:TENTATIVE', 'status tentative')],
  ])('refuses %s', (_name, text) => {
    expect(() => parseIcs(text)).toThrow();
  });
  it('refuses a backslash that escapes nothing', () => {
    expect(() => unescapeText('a\\b')).toThrow();
    expect(() => unescapeText('ends with \\')).toThrow();
  });
});
