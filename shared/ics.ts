/**
 * iCalendar (RFC 5545) files for a meeting request: one calendar, holding one tentative event, per
 * proposed time. The Worker attaches them to its mail and the browser offers the first as a
 * download when the mail cannot be sent. There is no METHOD, ORGANIZER or ATTENDEE, so a calendar
 * program treats the file as an event to add, not as an invitation to answer.
 */
import { CONTACT_EMAIL, meetingText, type MeetingRequest } from './meeting';
import { parseInstant } from './time';

const CRLF = '\r\n';
const encoder = new TextEncoder();

/** Escapes a TEXT value (RFC 5545 3.3.11). Controls other than a line break are dropped. */
export function escapeText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/\t/g, ' ')
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\n/g, '\\n');
}

/**
 * Folds one content line so that no physical line is longer than 75 octets, not counting its line
 * break (RFC 5545 3.1). A continuation line starts with one space, which counts toward its 75. A
 * character of more than one octet is never split.
 */
export function foldLine(line: string): string {
  const out: string[] = [];
  let current = '';
  let octets = 0;
  for (const ch of line) {
    const size = encoder.encode(ch).length;
    if (octets + size > 75) {
      out.push(current);
      current = ' ';
      octets = 1;
    }
    current += ch;
    octets += size;
  }
  out.push(current);
  return out.join(CRLF);
}

/** 20270112T210000Z */
export function utcStamp(instant: number): string {
  return new Date(instant).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

export interface IcsEvent {
  uid: string;
  /** Milliseconds since the epoch. */
  start: number;
  end: number;
  /** When the file was made (DTSTAMP). */
  stamp: number;
  summary: string;
  description?: string;
}

/** A complete calendar file with one tentative event. Lines are folded and end with CRLF. */
export function icsCalendar(e: IcsEvent): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//geraltheart.com//Meeting request//EN',
    'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    `UID:${escapeText(e.uid)}`,
    `DTSTAMP:${utcStamp(e.stamp)}`,
    `DTSTART:${utcStamp(e.start)}`,
    `DTEND:${utcStamp(e.end)}`,
    `SUMMARY:${escapeText(e.summary)}`,
    ...(e.description ? [`DESCRIPTION:${escapeText(e.description)}`] : []),
    'STATUS:TENTATIVE',
    'TRANSP:OPAQUE',
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return lines.map(foldLine).join(CRLF) + CRLF;
}

/** Two rounds of 32-bit FNV-1a with different seeds, as 16 hexadecimal digits. Not a secret. */
function hash(text: string): string {
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (const byte of encoder.encode(text)) {
    a = Math.imul(a ^ byte, 0x01000193);
    b = Math.imul(b ^ byte, 0x85ebca6b);
  }
  const hex = (n: number) => (n >>> 0).toString(16).padStart(8, '0');
  return hex(a) + hex(b);
}

/**
 * The event's UID. It depends only on who asked, when the time starts and how long it lasts, so
 * the same proposal always gives the same UID and a calendar that already holds the event
 * replaces it instead of adding a second one.
 */
export function meetingUid(m: MeetingRequest, index: number): string {
  const start = parseInstant(m.times[index] ?? '') ?? 0;
  const domain = CONTACT_EMAIL.slice(CONTACT_EMAIL.indexOf('@') + 1);
  return `meeting-${hash(`${m.email.toLowerCase()}|${start}|${m.lengthMinutes}`)}@${domain}`;
}

/**
 * The calendar file for one of the request's proposed times. `now` becomes DTSTAMP.
 *
 * The title is written for the owner's calendar, which is where the Worker's mail takes the file:
 * it names the visitor. The page's fallback hands the file to the visitor instead and passes a
 * `summary` of its own, or the visitor would get an event named after themselves.
 */
export function meetingIcs(m: MeetingRequest, index: number, now: Date = new Date(), summary?: string): string {
  const start = parseInstant(m.times[index] ?? '');
  if (start === null) throw new RangeError(`No proposed time at index ${index}`);
  return icsCalendar({
    uid: meetingUid(m, index),
    start,
    end: start + m.lengthMinutes * 60_000,
    stamp: now.getTime(),
    summary: summary ?? `Meeting request: ${m.name}, ${m.topic}`,
    description: meetingText(m),
  });
}

/** proposed-time-1.ics */
export function icsFilename(index: number): string {
  return `proposed-time-${index + 1}.ics`;
}
