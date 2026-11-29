/**
 * The meeting request's shared code: time zone arithmetic (shared/time.ts), validation, reading
 * the form's fields, and the plain-text form of a request (shared/meeting.ts).
 *
 * No address is written out in this file: the content lint reads tests too, so each one is joined
 * from its two halves.
 */
import { describe, expect, it } from 'vitest';
import { site } from '../content/site';
import {
  CONTACT_EMAIL,
  formField,
  isEmail,
  LIMITS,
  MEETING_LENGTHS,
  MEETING_TOPICS,
  meetingMailto,
  meetingSubject,
  meetingText,
  OWNER_TIME_ZONE,
  readMeetingForm,
  validateMeetingForm,
  validateMeetingRequest,
  type MeetingRequest,
} from '../shared/meeting';
import { formatInZone, formatOffset, isTimeZone, offsetMinutes, parseInstant, wallTimeToIso } from '../shared/time';

const at = (local: string, domain: string) => [local, domain].join('@');
const VISITOR = at('ada', 'example.org');
const NOW = new Date('2026-12-01T12:00:00Z');

const valid = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  name: 'Ada Lovelace',
  email: VISITOR,
  topic: MEETING_TOPICS[0],
  lengthMinutes: 30,
  timeZone: 'Europe/London',
  times: ['2026-12-08T15:00:00+00:00'],
  ...over,
});

const fieldsOf = (input: unknown) => {
  const r = validateMeetingRequest(input, NOW);
  return r.ok ? [] : r.errors.map((e) => e.field);
};

describe('time zones', () => {
  it('knows IANA zone names and nothing else', () => {
    for (const zone of ['America/Chicago', 'UTC', 'Europe/London', 'Asia/Kolkata', 'America/Argentina/Buenos_Aires']) expect(isTimeZone(zone), zone).toBe(true);
    for (const zone of ['', '+01:00', 'Not/AZone', 'America/Chicago\n', 'x'.repeat(65), '../etc']) expect(isTimeZone(zone), zone).toBe(false);
  });

  it('gives the offset in force at an instant', () => {
    expect(offsetMinutes('America/Chicago', Date.UTC(2027, 0, 15))).toBe(-360);
    expect(offsetMinutes('America/Chicago', Date.UTC(2027, 6, 15))).toBe(-300);
    expect(offsetMinutes('Asia/Kolkata', Date.UTC(2027, 0, 15))).toBe(330);
    expect(offsetMinutes('UTC', Date.UTC(2027, 0, 15))).toBe(0);
    expect([formatOffset(-360), formatOffset(330), formatOffset(0)]).toEqual(['-06:00', '+05:30', '+00:00']);
  });

  it('turns a wall-clock time in a zone into an instant with that offset', () => {
    expect(wallTimeToIso('2027-01-12', '15:00', 'America/Chicago')).toBe('2027-01-12T15:00:00-06:00');
    expect(wallTimeToIso('2027-07-12', '15:00', 'America/Chicago')).toBe('2027-07-12T15:00:00-05:00');
    expect(wallTimeToIso('2027-01-12', '09:30', 'Asia/Kolkata')).toBe('2027-01-12T09:30:00+05:30');
    // A day that is already tomorrow in UTC.
    expect(parseInstant(wallTimeToIso('2027-01-12', '23:30', 'America/Chicago') ?? '')).toBe(Date.UTC(2027, 0, 13, 5, 30));
  });

  it('handles the night clocks go forward: 02:30 does not exist', () => {
    // United States, 14 March 2027: 02:00 becomes 03:00.
    expect(wallTimeToIso('2027-03-14', '01:59', 'America/Chicago')).toBe('2027-03-14T01:59:00-06:00');
    expect(wallTimeToIso('2027-03-14', '02:30', 'America/Chicago')).toBe('2027-03-14T02:30:00-06:00');
    expect(wallTimeToIso('2027-03-14', '03:00', 'America/Chicago')).toBe('2027-03-14T03:00:00-05:00');
    // The skipped time is read with the earlier offset, which is 03:30 on the new clock.
    expect(parseInstant('2027-03-14T02:30:00-06:00')).toBe(Date.UTC(2027, 2, 14, 8, 30));
  });

  it('handles the night clocks go back: 01:30 happens twice, and the first is meant', () => {
    // United States, 7 November 2027: 02:00 becomes 01:00.
    expect(wallTimeToIso('2027-11-07', '00:59', 'America/Chicago')).toBe('2027-11-07T00:59:00-05:00');
    expect(wallTimeToIso('2027-11-07', '01:30', 'America/Chicago')).toBe('2027-11-07T01:30:00-05:00');
    expect(wallTimeToIso('2027-11-07', '02:00', 'America/Chicago')).toBe('2027-11-07T02:00:00-06:00');
  });

  it('refuses a date or a time that is not one', () => {
    for (const [date, time] of [['2027-02-30', '09:00'], ['2027-13-01', '09:00'], ['2027-01-12', '24:00'], ['2027-01-12', '9:00'], ['12/01/2027', '09:00'], ['', '']]) {
      expect(wallTimeToIso(date ?? '', time ?? '', 'America/Chicago'), `${date} ${time}`).toBeNull();
    }
  });

  it('parses a strict ISO 8601 instant with an offset, and only that', () => {
    expect(parseInstant('2027-01-12T15:00:00-06:00')).toBe(Date.UTC(2027, 0, 12, 21));
    expect(parseInstant('2027-01-12T21:00:00Z')).toBe(Date.UTC(2027, 0, 12, 21));
    expect(parseInstant('2027-01-12T21:00Z')).toBe(Date.UTC(2027, 0, 12, 21));
    expect(parseInstant('2027-01-12T21:00:00.250Z')).toBe(Date.UTC(2027, 0, 12, 21, 0, 0, 250));
    expect(parseInstant('2027-01-13T02:30:00+05:30')).toBe(Date.UTC(2027, 0, 12, 21));
    for (const bad of ['2027-01-12T15:00:00', '2027-01-12', '2027-02-30T15:00:00Z', '2027-01-12T25:00:00Z', '2027-01-12T15:00:00+15:00', '2027-01-12 15:00:00Z', 'tomorrow', '', ' 2027-01-12T21:00:00Z']) {
      expect(parseInstant(bad), bad).toBeNull();
    }
  });

  it('writes an instant as a clock in a zone shows it', () => {
    const instant = Date.UTC(2026, 11, 1, 15, 0);
    expect(formatInZone(instant, 'America/Chicago')).toBe('Tue, Dec 1, 2026, 9:00 AM CST');
    expect(formatInZone(instant, 'UTC')).toBe('Tue, Dec 1, 2026, 3:00 PM UTC');
    // Plain spaces only, whatever the runtime's locale data uses before AM and PM.
    expect(formatInZone(instant, 'America/Chicago')).toMatch(/^[\x20-\x7e]+$/);
  });
});

describe('validateMeetingRequest', () => {
  it('accepts a complete request and returns a clean copy', () => {
    const r = validateMeetingRequest(valid({ name: '  Ada Lovelace ', note: '  Line one\r\nLine two  ', extra: 'dropped' }), NOW);
    expect(r).toEqual({
      ok: true,
      value: {
        name: 'Ada Lovelace',
        email: VISITOR,
        topic: MEETING_TOPICS[0],
        lengthMinutes: 30,
        timeZone: 'Europe/London',
        times: ['2026-12-08T15:00:00+00:00'],
        note: 'Line one\nLine two',
      },
    });
  });

  it('leaves out an empty note', () => {
    for (const note of [undefined, null, '', '   ']) {
      const r = validateMeetingRequest(valid({ note }), NOW);
      expect(r.ok && 'note' in r.value).toBe(false);
    }
  });

  it('offers the topics and lengths the page offers', () => {
    expect(MEETING_TOPICS).toEqual(site.meeting.topics);
    expect(MEETING_LENGTHS).toEqual(site.meeting.lengths);
    expect(CONTACT_EMAIL).toBe(site.profile.email);
    for (const topic of MEETING_TOPICS) expect(fieldsOf(valid({ topic }))).toEqual([]);
    for (const lengthMinutes of MEETING_LENGTHS) expect(fieldsOf(valid({ lengthMinutes }))).toEqual([]);
  });

  const long = (n: number) => 'a'.repeat(n);
  const cases: [string, Record<string, unknown> | unknown, string[]][] = [
    ['not an object', 'name=Ada', ['request']],
    ['null', null, ['request']],
    ['an array', [valid()], ['request']],
    ['nothing at all', {}, ['name', 'email', 'topic', 'lengthMinutes', 'timeZone', 'times']],

    ['a missing name', valid({ name: undefined }), ['name']],
    ['a blank name', valid({ name: '   ' }), ['name']],
    ['a name that is not text', valid({ name: 42 }), ['name']],
    ['a name at the limit', valid({ name: long(LIMITS.name) }), []],
    ['a name over the limit', valid({ name: long(LIMITS.name + 1) }), ['name']],
    ['a name with a line break', valid({ name: 'Ada\nLovelace' }), ['name']],
    ['a name with a carriage return', valid({ name: 'Ada\rLovelace' }), ['name']],
    ['a name that ends with a line break', valid({ name: 'Ada\r\n' }), ['name']],
    ['a name with a tab', valid({ name: 'Ada\tLovelace' }), ['name']],
    ['a name with a NUL', valid({ name: 'Ada\u0000' }), ['name']],
    ['a name with a Unicode line separator', valid({ name: 'Ada\u2028Lovelace' }), ['name']],
    ['a name with accents and other scripts', valid({ name: 'Zo\u00eb \u5c71\u7530' }), []],

    ['an email with no at sign', valid({ email: 'ada.example.org' }), ['email']],
    ['an email with no domain dot', valid({ email: at('ada', 'localhost') }), ['email']],
    ['an email with a space', valid({ email: at('ada lovelace', 'example.org') }), ['email']],
    ['an email with a display name', valid({ email: `Ada <${VISITOR}>` }), ['email']],
    ['two addresses', valid({ email: `${VISITOR},${at('eve', 'example.org')}` }), ['email']],
    ['an email with a leading dot', valid({ email: at('.ada', 'example.org') }), ['email']],
    ['an email with two dots together', valid({ email: at('ada..l', 'example.org') }), ['email']],
    ['an email with a numeric top-level domain', valid({ email: at('ada', '10.0.0.1') }), ['email']],
    ['an email with a hyphen-led label', valid({ email: at('ada', '-example.org') }), ['email']],
    ['an email with a line break', valid({ email: `${VISITOR}\r\nBcc: ${at('eve', 'example.org')}` }), ['email']],
    ['an email over the limit', valid({ email: at(long(64), `${long(63)}.${long(63)}.${long(63)}.org`) }), ['email']],
    ['an email with a plus tag and a subdomain', valid({ email: at('ada+meet', 'mail.example.co.uk') }), []],

    ['a topic that is not offered', valid({ topic: 'Sales' }), ['topic']],
    ['a topic in the wrong case', valid({ topic: String(MEETING_TOPICS[0]).toUpperCase() }), ['topic']],
    ['a length that is not offered', valid({ lengthMinutes: 60 }), ['lengthMinutes']],
    ['a length given as text', valid({ lengthMinutes: '30' }), ['lengthMinutes']],
    ['a fractional length', valid({ lengthMinutes: 30.5 }), ['lengthMinutes']],

    ['an unknown time zone', valid({ timeZone: 'Mars/Olympus' }), ['timeZone']],
    ['an offset in place of a zone', valid({ timeZone: '+01:00' }), ['timeZone']],
    ['a zone with a line break', valid({ timeZone: 'Europe/London\r\nX: y' }), ['timeZone']],

    ['no times', valid({ times: [] }), ['times']],
    ['times that are not a list', valid({ times: '2026-12-08T15:00:00Z' }), ['times']],
    ['four times', valid({ times: ['2026-12-08T15:00:00Z', '2026-12-09T15:00:00Z', '2026-12-10T15:00:00Z', '2026-12-11T15:00:00Z'] }), ['times']],
    ['three times', valid({ times: ['2026-12-08T15:00:00Z', '2026-12-09T15:00:00Z', '2026-12-10T15:00:00Z'] }), []],
    ['a time without an offset', valid({ times: ['2026-12-08T15:00:00'] }), ['times[0]']],
    ['a time that is not text', valid({ times: [1796000000000] }), ['times[0]']],
    ['a time in the past', valid({ times: ['2026-11-30T15:00:00Z'] }), ['times[0]']],
    ['a time that is now', valid({ times: ['2026-12-01T12:00:00Z'] }), ['times[0]']],
    ['a time one minute from now', valid({ times: ['2026-12-01T12:01:00Z'] }), []],
    ['a time on the ninetieth day', valid({ times: ['2027-03-01T12:00:00Z'] }), []],
    ['a time after the ninetieth day', valid({ times: ['2027-03-01T12:00:01Z'] }), ['times[0]']],
    ['the same instant twice, written two ways', valid({ times: ['2026-12-08T15:00:00Z', '2026-12-08T09:00:00-06:00'] }), ['times[1]']],
    ['a bad second time', valid({ times: ['2026-12-08T15:00:00Z', 'noon'] }), ['times[1]']],
    ['a time with a line break', valid({ times: ['2026-12-08T15:00:00Z\r\nX: y'] }), ['times[0]']],

    ['a note at the limit', valid({ note: long(LIMITS.note) }), []],
    ['a note over the limit', valid({ note: long(LIMITS.note + 1) }), ['note']],
    ['a note that is not text', valid({ note: { text: 'hello' } }), ['note']],
    ['a note with line breaks and a tab', valid({ note: 'One\n\tTwo\r\nThree' }), []],
    ['a note with an escape character', valid({ note: 'One\u001b[2J' }), ['note']],
  ];

  it.each(cases)('%s', (_name, input, fields) => {
    expect(fieldsOf(input)).toEqual(fields);
    expect(validateMeetingRequest(input, NOW).ok).toBe(fields.length === 0);
  });

  it('gives every error a message that is a sentence', () => {
    const r = validateMeetingRequest({}, NOW);
    expect(r.ok).toBe(false);
    if (!r.ok) for (const e of r.errors) expect(e.message, e.field).toMatch(/^[A-Z].*\.$/);
  });

  it('measures the proposed times against the clock when none is given', () => {
    const soon = new Date(Date.now() + 86_400_000).toISOString();
    expect(validateMeetingRequest(valid({ times: [soon] })).ok).toBe(true);
    expect(validateMeetingRequest(valid({ times: ['2020-01-01T00:00:00Z'] })).ok).toBe(false);
  });
});

describe('isEmail', () => {
  it('accepts ordinary addresses and refuses the rest', () => {
    for (const ok of [VISITOR, at('a.b-c_d+e', 'sub.example.org'), at("o'neil", 'example.ie')]) expect(isEmail(ok), ok).toBe(true);
    for (const bad of ['', '@', at('', 'example.org'), at('ada', ''), at('ada', 'example'), at('ada', 'example..org'), at('ada@eve', 'example.org'), at('ada', 'exa mple.org'), at('"ada"', 'example.org')]) {
      expect(isEmail(bad), bad).toBe(false);
    }
  });
});

describe('the form', () => {
  const form = (fields: Record<string, string>) => (name: string) => fields[name] ?? null;
  const filled = (over: Record<string, string> = {}) => ({
    name: 'Ada Lovelace',
    email: VISITOR,
    topic: String(MEETING_TOPICS[1]),
    length: '45',
    timezone: 'Europe/Berlin',
    date1: '2026-12-08',
    time1: '09:00',
    ...over,
  });

  it('reads a date and a start time as a wall-clock time in the visitor\u2019s zone', () => {
    const r = validateMeetingForm(form(filled({ date3: '2026-12-10', time3: '16:30', note: 'Hello' })), NOW);
    expect(r).toEqual({
      ok: true,
      value: {
        name: 'Ada Lovelace',
        email: VISITOR,
        topic: MEETING_TOPICS[1],
        lengthMinutes: 45,
        timeZone: 'Europe/Berlin',
        times: ['2026-12-08T09:00:00+01:00', '2026-12-10T16:30:00+01:00'],
        note: 'Hello',
      },
    });
  });

  it('reads the times in the owner\u2019s zone when the form carries none (scripts off)', () => {
    const fields = filled();
    delete (fields as Record<string, string>).timezone;
    const r = validateMeetingForm(form(fields), NOW);
    expect(r.ok && r.value.timeZone).toBe(OWNER_TIME_ZONE);
    expect(r.ok && r.value.times).toEqual(['2026-12-08T09:00:00-06:00']);
    const blank = validateMeetingForm(form(filled({ timezone: '  ' })), NOW);
    expect(blank.ok && blank.value.timeZone).toBe(OWNER_TIME_ZONE);
  });

  it('names errors by form field, and by the row a time came from', () => {
    const errors = (fields: Record<string, string>) => {
      const r = validateMeetingForm(form(fields), NOW);
      return r.ok ? [] : r.errors.map((e) => e.field);
    };
    expect(errors({})).toEqual(['date1', 'time1', 'name', 'email', 'topic', 'length', ]);
    expect(errors(filled({ time1: '' }))).toEqual(['time1']);
    expect(errors(filled({ date1: '' }))).toEqual(['date1']);
    expect(errors(filled({ date2: '2026-12-09' }))).toEqual(['time2']);
    expect(errors(filled({ date1: '2026-11-01' }))).toEqual(['date1']);
    // Row 2 is empty, so the third row is the second proposed time: the error still lands on row 3.
    expect(errors(filled({ date3: '2020-01-01', time3: '09:00' }))).toEqual(['date3']);
    expect(errors(filled({ date2: '2026-12-08', time2: '09:00' }))).toEqual(['date2']);
    expect(errors(filled({ date1: '08/12/2026' }))).toEqual(['date1']);
    expect(errors(filled({ length: 'thirty' }))).toEqual(['length']);
    expect(errors(filled({ length: '60' }))).toEqual(['length']);
    expect(errors(filled({ timezone: 'Mars/Olympus' }))).toEqual(['timezone', 'date1']);
  });

  it('maps request fields to form fields', () => {
    expect(readMeetingForm(form(filled({ date3: '2026-12-10', time3: '16:30' }))).rows).toEqual([1, 3]);
    expect(formField('times[1]', [1, 3])).toBe('date3');
    expect(formField('times[0]', [2])).toBe('date2');
    expect(formField('times', [])).toBe('date1');
    expect(formField('lengthMinutes', [])).toBe('length');
    expect(formField('timeZone', [])).toBe('timezone');
    expect(formField('name', [])).toBe('name');
  });
});

describe('the request as text', () => {
  const request: MeetingRequest = {
    name: 'Ada Lovelace',
    email: VISITOR,
    topic: String(MEETING_TOPICS[0]),
    lengthMinutes: 30,
    timeZone: 'Europe/Berlin',
    times: ['2026-12-08T16:00:00+01:00', '2026-12-09T17:30:00+01:00'],
    note: 'Two lines\nof note & such',
  };

  it('lists each time in the owner\u2019s zone and in the visitor\u2019s', () => {
    expect(meetingSubject(request)).toBe(`Meeting request: Ada Lovelace, ${MEETING_TOPICS[0]}`);
    expect(meetingText(request)).toBe(
      [
        'Meeting request from Ada Lovelace',
        `Email: ${VISITOR}`,
        '',
        `Topic: ${MEETING_TOPICS[0]}`,
        'Length: 30 minutes',
        '',
        'Proposed times:',
        '1. Tue, Dec 8, 2026, 9:00 AM CST (America/Chicago)',
        '   Tue, Dec 8, 2026, 4:00 PM GMT+1 (Europe/Berlin)',
        '2. Wed, Dec 9, 2026, 10:30 AM CST (America/Chicago)',
        '   Wed, Dec 9, 2026, 5:30 PM GMT+1 (Europe/Berlin)',
        '',
        'Note:',
        'Two lines',
        'of note & such',
      ].join('\n'),
    );
  });

  it('lists a time once when the visitor is in the owner\u2019s zone', () => {
    const text = meetingText({ ...request, timeZone: OWNER_TIME_ZONE, times: ['2026-12-08T09:00:00-06:00'], note: undefined });
    expect(text).toContain('Proposed time:\n1. Tue, Dec 8, 2026, 9:00 AM CST (America/Chicago)');
    expect(text.split('\n')).toHaveLength(8);
  });

  it('makes a mailto link to the public address that carries the whole request', () => {
    const link = meetingMailto(request);
    expect(link.startsWith(`mailto:${CONTACT_EMAIL}?subject=`)).toBe(true);
    const url = new URL(link);
    expect(url.pathname).toBe(CONTACT_EMAIL);
    const query = new URLSearchParams(link.slice(link.indexOf('?') + 1).replace(/\+/g, '%2B'));
    expect(query.get('subject')).toBe(meetingSubject(request));
    expect(query.get('body')).toBe(meetingText(request).replace(/\n/g, '\r\n'));
    // Nothing in the link needs escaping again: no space, quote, angle bracket or raw ampersand in a value.
    expect(link).not.toMatch(/[\s"<>]/);
    expect(link.match(/&/g)).toHaveLength(1);
  });
});
