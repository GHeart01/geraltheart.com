/**
 * Time zone arithmetic for the meeting request, done with Intl alone so the same code runs in the
 * browser, in the Worker and in Node. Nothing here depends on the zone of the machine it runs on.
 */

/** True when the runtime knows this IANA time zone name ("America/Chicago", "UTC"). */
export function isTimeZone(zone: string): boolean {
  // The shape check keeps out offsets such as "+01:00", which newer engines accept as a zone.
  if (zone.length > 64 || !/^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+)*$/.test(zone)) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** Minutes the zone is ahead of UTC at the given instant: -360 for Chicago in winter. */
export function offsetMinutes(zone: string, instant: number): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(instant));
  const n = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const wall = Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'), n('second'));
  return Math.round((wall - Math.floor(instant / 1000) * 1000) / 60000);
}

const two = (n: number) => String(n).padStart(2, '0');

/** "+05:30", "-06:00". */
export function formatOffset(minutes: number): string {
  const abs = Math.abs(minutes);
  return `${minutes < 0 ? '-' : '+'}${two(Math.floor(abs / 60))}:${two(abs % 60)}`;
}

/** True when the day exists in the calendar: 2027-02-29 does not. */
export function isCalendarDate(year: number, month: number, day: number): boolean {
  const d = new Date(Date.UTC(year, month - 1, day));
  return month >= 1 && month <= 12 && d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

/**
 * The instant at which clocks in `zone` show `date` ("YYYY-MM-DD") and `time` ("HH:MM"), written
 * as ISO 8601 with that zone's offset. Null when either part is malformed.
 *
 * A wall time that a clock change skips (02:30 on the night clocks go forward) is read with the
 * offset in force before the change; one that happens twice is read as the first of the two.
 */
export function wallTimeToIso(date: string, time: string, zone: string): string | null {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const t = /^(\d{2}):(\d{2})$/.exec(time);
  if (!d || !t) return null;
  const [year, month, day, hour, minute] = [d[1], d[2], d[3], t[1], t[2]].map(Number) as [number, number, number, number, number];
  if (!isCalendarDate(year, month, day) || hour > 23 || minute > 59) return null;

  const wall = Date.UTC(year, month - 1, day, hour, minute);
  // The offset a day earlier and a day later bracket any clock change near this wall time.
  const before = offsetMinutes(zone, wall - 86_400_000);
  const after = offsetMinutes(zone, wall + 86_400_000);
  let offset = before;
  if (before !== after) {
    const withBefore = offsetMinutes(zone, wall - before * 60_000) === before;
    const withAfter = offsetMinutes(zone, wall - after * 60_000) === after;
    offset = withBefore || !withAfter ? before : after;
  }
  return `${date}T${time}:00${formatOffset(offset)}`;
}

const ISO = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(Z|[+-](\d{2}):(\d{2}))$/;

/** Milliseconds since the epoch for a strict ISO 8601 instant with "Z" or an offset; else null. */
export function parseInstant(text: string): number | null {
  const m = ISO.exec(text);
  if (!m) return null;
  const [year, month, day, hour, minute, second] = [m[1], m[2], m[3], m[4], m[5], m[6] ?? '0'].map(Number) as [number, number, number, number, number, number];
  if (!isCalendarDate(year, month, day) || hour > 23 || minute > 59 || second > 59) return null;
  if (m[7] !== 'Z' && (Number(m[8]) > 14 || Number(m[9]) > 59)) return null;
  const ms = Date.parse(text);
  return Number.isNaN(ms) ? null : ms;
}

/** "Tue, Dec 1, 2026, 9:00 AM CST": an instant as clocks in `zone` show it. */
export function formatInZone(instant: number, zone: string): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  })
    .format(new Date(instant))
    // Newer ICU data puts a narrow no-break space before AM and PM; plain text wants a space.
    .replace(/[\u00a0\u202f]/g, ' ');
}
