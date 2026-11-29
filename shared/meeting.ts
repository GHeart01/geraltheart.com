/**
 * The meeting request: its shape, its validation and its plain-text form. Used by the form in the
 * browser, by POST /api/meeting and by the request_meeting tool of /mcp, so all three accept and
 * refuse exactly the same things. Nothing here may depend on the DOM, on Cloudflare types or on
 * content/site.ts (which would put the whole content file in the browser bundle).
 */
import { formatInZone, isTimeZone, parseInstant, wallTimeToIso } from './time';

export interface MeetingRequest {
  name: string;
  email: string;
  topic: string;
  lengthMinutes: number;
  /** IANA time zone of the person asking. */
  timeZone: string;
  /** One to three ISO 8601 instants with an offset. */
  times: string[];
  note?: string;
}

export interface FieldError {
  field: string;
  message: string;
}

export type MeetingValidation = { ok: true; value: MeetingRequest } | { ok: false; errors: FieldError[] };

/** The one public address: the sender of the Worker's mail and the target of the mailto fallback. */
export const CONTACT_EMAIL = 'emailme@geraltheart.com';
/** The owner's zone. Times are listed in it, and a form posted without a zone is read in it. */
export const OWNER_TIME_ZONE = 'America/Chicago';

/**
 * The choices the form offers. content/site.ts holds the same lists for the page; a test
 * (tests/meeting.test.ts) fails if the two ever differ.
 */
export const MEETING_TOPICS: readonly string[] = ['A role or opportunity', 'A project or collaboration', 'Something else'];
export const MEETING_LENGTHS: readonly number[] = [15, 30, 45];

/**
 * A field of the form that people never see and cannot reach by keyboard. A program that fills in
 * every field fills this one too, and its request is dropped without being told so.
 */
export const HONEYPOT_FIELD = 'referral';

/** The same limits the /mcp tool publishes in its input schema. */
export const LIMITS = { name: 120, email: 254, timeZone: 64, time: 40, note: 2000, times: 3, daysAhead: 90 } as const;

const DAY = 86_400_000;
// C0 and C1 controls and the Unicode line separators. A single-line field with any of these is
// refused outright, which is what keeps a line break out of the mail headers.
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
// The same, except that a note may have line breaks and tabs.
const NOTE_CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u2028\u2029]/;
// Half of a surrogate pair on its own. Such a string is not text: it cannot be written as UTF-8,
// and encodeURIComponent (the mailto link) throws on it. With the "u" flag a complete pair is one
// character, so this matches only an unpaired half.
const LONE_SURROGATE = /[\uD800-\uDFFF]/u;
// Invisible formatting characters (Unicode category Cf): direction overrides and isolates, the
// zero-width space, the byte order mark, soft hyphens, tags. In a name they can change how the
// mail's subject reads without changing what it seems to say. The zero-width joiner and
// non-joiner are let through, because names written in Persian and several Indic scripts need
// them, and they cannot reorder anything.
const HIDDEN_FORMAT = /[^\P{Cf}\u200c\u200d]/u;

const ATOM = "[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+";
const LOCAL = new RegExp(`^${ATOM}(?:\\.${ATOM})*$`);
const LABEL = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;

/** What the form and the API say about an address that is not one. */
export const EMAIL_INVALID = 'Enter a valid email address.';

/** A plain ASCII mailbox: "local" and a domain of two or more labels. Deliberately narrow. */
export function isEmail(text: string): boolean {
  const at = text.lastIndexOf('@');
  if (at < 1 || text.length > LIMITS.email) return false;
  const local = text.slice(0, at);
  const labels = text.slice(at + 1).split('.');
  const last = labels[labels.length - 1] ?? '';
  return local.length <= 64 && LOCAL.test(local) && labels.length >= 2 && labels.every((l) => LABEL.test(l)) && /^[A-Za-z][A-Za-z0-9-]*$/.test(last);
}

/** One trimmed line of text, or null after recording why it is not one. */
function line(value: unknown, field: string, max: number, missing: string, errors: FieldError[]): string | null {
  if (typeof value !== 'string' || value.trim() === '') {
    errors.push({ field, message: missing });
    return null;
  }
  if (CONTROL.test(value) || LONE_SURROGATE.test(value) || HIDDEN_FORMAT.test(value)) {
    errors.push({ field, message: 'Use a single line of plain text, with no line breaks, control characters or invisible formatting characters.' });
    return null;
  }
  const text = value.trim();
  if (text.length > max) {
    errors.push({ field, message: `Use ${max} characters or fewer.` });
    return null;
  }
  return text;
}

/**
 * Checks a meeting request from any source. `now` is the moment the proposed times are measured
 * against. On success the value is a clean copy: trimmed, and with nothing but the known fields.
 */
export function validateMeetingRequest(input: unknown, now: Date = new Date()): MeetingValidation {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return { ok: false, errors: [{ field: 'request', message: 'Send an object with name, email, topic, lengthMinutes, timeZone and times.' }] };
  }
  const o = input as Record<string, unknown>;
  const errors: FieldError[] = [];

  const name = line(o.name, 'name', LIMITS.name, 'Enter your name.', errors);

  let email = line(o.email, 'email', LIMITS.email, 'Enter your email address.', errors);
  if (email !== null && !isEmail(email)) {
    errors.push({ field: 'email', message: EMAIL_INVALID });
    email = null;
  }

  const topic = typeof o.topic === 'string' && MEETING_TOPICS.includes(o.topic) ? o.topic : null;
  if (topic === null) errors.push({ field: 'topic', message: `Choose one of these topics: ${MEETING_TOPICS.join('; ')}.` });

  const lengthMinutes = typeof o.lengthMinutes === 'number' && MEETING_LENGTHS.includes(o.lengthMinutes) ? o.lengthMinutes : null;
  if (lengthMinutes === null) errors.push({ field: 'lengthMinutes', message: `Choose a length of ${MEETING_LENGTHS.join(', ')} minutes.` });

  let timeZone = line(o.timeZone, 'timeZone', LIMITS.timeZone, 'Give an IANA time zone, such as America/Chicago.', errors);
  if (timeZone !== null && !isTimeZone(timeZone)) {
    errors.push({ field: 'timeZone', message: 'Give an IANA time zone, such as America/Chicago.' });
    timeZone = null;
  }

  const times: string[] = [];
  if (!Array.isArray(o.times) || o.times.length === 0) {
    errors.push({ field: 'times', message: 'Propose at least one time.' });
  } else if (o.times.length > LIMITS.times) {
    errors.push({ field: 'times', message: `Propose no more than ${LIMITS.times} times.` });
  } else {
    const first = now.getTime();
    const last = first + LIMITS.daysAhead * DAY;
    const seen = new Set<number>();
    o.times.forEach((value: unknown, i) => {
      const field = `times[${i}]`;
      const text = line(value, field, LIMITS.time, 'Give the time as an ISO 8601 instant with an offset, such as 2027-01-12T15:00:00-06:00.', errors);
      if (text === null) return;
      const instant = parseInstant(text);
      if (instant === null) {
        errors.push({ field, message: 'Give the time as an ISO 8601 instant with an offset, such as 2027-01-12T15:00:00-06:00.' });
      } else if (instant <= first) {
        errors.push({ field, message: 'Choose a time in the future.' });
      } else if (instant > last) {
        errors.push({ field, message: `Choose a time within the next ${LIMITS.daysAhead} days.` });
      } else if (seen.has(instant)) {
        errors.push({ field, message: 'This is the same as another proposed time.' });
      } else {
        seen.add(instant);
        times.push(text);
      }
    });
  }

  let note: string | undefined;
  if (o.note !== undefined && o.note !== null && o.note !== '') {
    if (typeof o.note !== 'string') {
      errors.push({ field: 'note', message: 'Write the note as plain text.' });
    } else {
      const text = o.note.replace(/\r\n?/g, '\n').trim();
      if (NOTE_CONTROL.test(text) || LONE_SURROGATE.test(text)) errors.push({ field: 'note', message: 'Write the note as plain text, with no control characters.' });
      else if (text.length > LIMITS.note) errors.push({ field: 'note', message: `Keep the note to ${LIMITS.note} characters or fewer.` });
      else if (text) note = text;
    }
  }

  if (errors.length || name === null || email === null || topic === null || lengthMinutes === null || timeZone === null) {
    return { ok: false, errors };
  }
  return { ok: true, value: { name, email, topic, lengthMinutes, timeZone, times, ...(note === undefined ? {} : { note }) } };
}

/* ---------- the form: date and start-time fields instead of instants ---------- */

/** Reads one field of a submitted form by its name attribute. */
export type FormGetter = (name: string) => string | null | undefined;

export interface FormReading {
  /** What validateMeetingRequest() is given. */
  input: Record<string, unknown>;
  /** For each entry of input.times, the number (1 to 3) of the form row it came from. */
  rows: number[];
  /** Problems found while reading the rows, named by form field. */
  errors: FieldError[];
}

/**
 * Turns the form's fields (name, email, topic, length, timezone, date1..3, time1..3, note) into a
 * request. A row's date and start time are a wall-clock time in the visitor's zone; when the form
 * carries no zone, which is the case with scripts off, they are read in the owner's zone, and the
 * page says so.
 */
export function readMeetingForm(get: FormGetter): FormReading {
  const field = (name: string) => get(name) ?? '';
  const zone = field('timezone').trim() || OWNER_TIME_ZONE;
  const zoneKnown = isTimeZone(zone);
  const errors: FieldError[] = [];
  const times: string[] = [];
  const rows: number[] = [];
  let filled = 0;
  for (let n = 1; n <= LIMITS.times; n++) {
    const date = field(`date${n}`).trim();
    const time = field(`time${n}`).trim();
    if (!date && !time) continue;
    filled++;
    if (!date) errors.push({ field: `date${n}`, message: 'Choose a date.' });
    else if (!time) errors.push({ field: `time${n}`, message: 'Choose a start time.' });
    else if (zoneKnown) {
      const iso = wallTimeToIso(date, time, zone);
      if (iso === null) errors.push({ field: `date${n}`, message: 'Give the date as YYYY-MM-DD and the start time as HH:MM.' });
      else {
        times.push(iso);
        rows.push(n);
      }
    }
  }
  if (!filled) errors.push({ field: 'date1', message: 'Choose a date.' }, { field: 'time1', message: 'Choose a start time.' });
  const length = field('length').trim();
  return {
    input: {
      name: field('name'),
      email: field('email'),
      topic: field('topic'),
      lengthMinutes: /^\d{1,3}$/.test(length) ? Number(length) : null,
      timeZone: zone,
      times,
      note: field('note'),
    },
    rows,
    errors,
  };
}

/** The form field a request field belongs to: "times[1]" is the date of the row it was read from. */
export function formField(field: string, rows: readonly number[]): string {
  const time = /^times\[(\d)\]$/.exec(field);
  if (time) return `date${rows[Number(time[1])] ?? 1}`;
  if (field === 'times') return 'date1';
  if (field === 'lengthMinutes') return 'length';
  if (field === 'timeZone') return 'timezone';
  return field;
}

/** validateMeetingRequest() for a submitted form. Errors are named by form field. */
export function validateMeetingForm(get: FormGetter, now: Date = new Date()): MeetingValidation {
  const { input, rows, errors } = readMeetingForm(get);
  const checked = validateMeetingRequest(input, now);
  if (checked.ok && !errors.length) return checked;
  const rest = checked.ok ? [] : checked.errors;
  return {
    ok: false,
    errors: [
      ...errors,
      // "Propose at least one time" adds nothing when a row has already been marked.
      ...rest.filter((e) => !(e.field === 'times' && errors.length)).map((e) => ({ field: formField(e.field, rows), message: e.message })),
    ],
  };
}

/* ---------- the request as plain text: the Worker's mail and the mailto fallback ---------- */

export function meetingSubject(m: MeetingRequest): string {
  return `Meeting request: ${m.name}, ${m.topic}`;
}

/** Each proposed time as the owner's clock shows it and, where that differs, as the visitor's does. */
export function meetingTimes(m: MeetingRequest): string[] {
  return m.times.flatMap((time, i) => {
    const instant = parseInstant(time);
    if (instant === null) return [];
    const lines = [`${i + 1}. ${formatInZone(instant, OWNER_TIME_ZONE)} (${OWNER_TIME_ZONE})`];
    if (m.timeZone !== OWNER_TIME_ZONE) lines.push(`   ${formatInZone(instant, m.timeZone)} (${m.timeZone})`);
    return lines;
  });
}

/** The whole request as readable text, lines joined with "\n". */
export function meetingText(m: MeetingRequest): string {
  return [
    `Meeting request from ${m.name}`,
    `Email: ${m.email}`,
    '',
    `Topic: ${m.topic}`,
    `Length: ${m.lengthMinutes} minutes`,
    '',
    m.times.length === 1 ? 'Proposed time:' : 'Proposed times:',
    ...meetingTimes(m),
    ...(m.note ? ['', 'Note:', m.note] : []),
  ].join('\n');
}

/** A mailto: link to the public address that opens a message already holding the request. */
export function meetingMailto(m: MeetingRequest): string {
  const body = meetingText(m).replace(/\n/g, '\r\n');
  return `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(meetingSubject(m))}&body=${encodeURIComponent(body)}`;
}
