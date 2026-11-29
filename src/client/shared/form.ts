/**
 * The meeting request form: reveals up to three proposed times, names the visitor's time zone,
 * checks the fields with the code the Worker uses, sends the request, and when it cannot be sent
 * offers it as a prefilled email and a calendar file instead.
 *
 * Without this script the form still works: the browser checks the required fields and posts to
 * /api/meeting itself, and the Worker answers with a page.
 */
import type { FieldError } from '../../../shared/meeting';
import type { Fallback } from './meeting';

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
/** Validation, the calendar file and the request itself: only the contact page downloads them. */
type Sender = typeof import('./meeting');

export function initForm(): void {
  const form = document.querySelector<HTMLFormElement>('#request');
  const status = document.getElementById('sent');
  const add = document.querySelector<HTMLButtonElement>('#add-time');
  if (!form || !status || !add) return;

  const rows = form.querySelectorAll<HTMLElement>('.time');
  add.addEventListener('click', () => {
    for (const row of rows) {
      if (!row.hidden) continue;
      row.hidden = false;
      if (document.activeElement === add) row.querySelector('input')?.focus();
      break;
    }
    if (!form.querySelector('.time[hidden]')) add.hidden = true;
  });

  // No proposed time can be in the past. The date is the visitor's own, not UTC: toISOString()
  // would already be on tomorrow during a North American evening.
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  for (const input of form.querySelectorAll<HTMLInputElement>('input[type="date"]')) input.min = today;

  // The proposed times carry the visitor's own time zone, and the page says so. When the zone
  // cannot be read the field stays empty, the times are read as the owner's, and the line the
  // page was built with already says that.
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const field = form.querySelector<HTMLInputElement>('#tz');
    const line = document.getElementById('tz-line');
    if (zone && field && line) {
      let name = zone.replace(/_/g, ' ');
      try {
        const part = new Intl.DateTimeFormat(undefined, { timeZoneName: 'longGeneric' })
          .formatToParts(new Date())
          .find((p) => p.type === 'timeZoneName');
        if (part?.value) name = part.value;
      } catch {
        /* older engines: keep the IANA name */
      }
      field.value = zone;
      const template = line.dataset.template;
      if (template) line.textContent = template.replace('{zone}', name);
    }
  } catch {
    /* no Intl time zone: the default line stays */
  }

  // Until this arrives, and if it never does, the browser checks the required fields and posts
  // the form itself.
  void import('./meeting').then((sender) => takeOver(form, status, sender));
}

/** Checks, sends and reports from the page, in place of the browser's own form post. */
function takeOver(form: HTMLFormElement, status: HTMLElement, sender: Sender): void {
  const { EMAIL_INVALID, formField, HONEYPOT_FIELD, isEmail, isTimeZone, meetingFallback, readMeetingForm, submitMeeting, validateMeetingForm } = sender;
  const send = form.querySelector<HTMLButtonElement>('button[type="submit"]');
  const box = document.getElementById('fallback');
  const mail = document.querySelector<HTMLAnchorElement>('#fallback-mail');
  const file = document.querySelector<HTMLAnchorElement>('#fallback-ics');

  // A browser can report a zone that is not one ("Etc/Unknown"). The times are then read as the
  // owner's, exactly as with scripts off, and the page goes back to saying so.
  const zone = form.querySelector<HTMLInputElement>('#tz');
  const zoneLine = document.getElementById('tz-line');
  if (zone?.value && !isTimeZone(zone.value)) {
    zone.value = '';
    if (zoneLine?.dataset.fallback) zoneLine.textContent = zoneLine.dataset.fallback;
  }

  // From here on the fields are checked by this script, which can say what is wrong beside each
  // one; the browser's own bubbles are for the page without scripts.
  form.noValidate = true;

  const say = (text: string | undefined) => {
    status.textContent = text ?? '';
  };

  const clearError = (control: Element) => {
    control.removeAttribute('aria-invalid');
    control.removeAttribute('aria-describedby');
    document.getElementById(`${control.id}-error`)?.remove();
  };

  /** Puts a message under one field and marks the field as wrong. */
  const mark = (control: Control, message: string): HTMLElement => {
    const note = document.createElement('p');
    note.className = 'error';
    note.id = `${control.id}-error`;
    note.textContent = message;
    control.after(note);
    control.setAttribute('aria-invalid', 'true');
    control.setAttribute('aria-describedby', note.id);
    return note;
  };

  /** Marks each field that has an error and moves to the first. Returns the errors with no field. */
  const showErrors = (errors: readonly FieldError[]): string[] => {
    const loose: string[] = [];
    const marked: Control[] = [];
    for (const error of errors) {
      const control = form.elements.namedItem(error.field);
      if (!(control instanceof HTMLInputElement || control instanceof HTMLSelectElement || control instanceof HTMLTextAreaElement) || control.type === 'hidden') {
        loose.push(error.message);
        continue;
      }
      if (marked.includes(control)) continue;
      marked.push(control);
      mark(control, error.message);
      const row = control.closest<HTMLElement>('.time');
      if (row) row.hidden = false;
    }
    // The first in the order of the page, whatever order the errors came in.
    const first = [...form.elements].find((el) => marked.includes(el as Control)) as Control | undefined;
    first?.focus();
    return loose;
  };

  // An address that cannot be one is flagged as soon as the visitor leaves the field, not only on
  // sending: a mistyped address is the one error that would leave them waiting for a reply that
  // cannot reach them. Focus is not moved, so the warning is announced instead (role="alert").
  const email = form.elements.namedItem('email');
  if (email instanceof HTMLInputElement) {
    email.addEventListener('blur', () => {
      const value = email.value.trim();
      if (!value || isEmail(value) || email.hasAttribute('aria-invalid')) return;
      mark(email, EMAIL_INVALID).setAttribute('role', 'alert');
    });
  }

  for (const type of ['input', 'change']) {
    form.addEventListener(type, (e) => {
      if (e.target instanceof Element && e.target.hasAttribute('aria-invalid')) clearError(e.target);
    });
  }

  let offered: Fallback | null = null;
  const withdrawFallback = () => {
    offered?.release();
    offered = null;
    if (box) box.hidden = true;
  };

  let sending = false;
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (sending) return;
    say('');
    withdrawFallback();
    for (const el of form.querySelectorAll('[aria-invalid]')) clearError(el);

    const data = new FormData(form);
    const get = (name: string) => {
      const value = data.get(name);
      return typeof value === 'string' ? value : null;
    };
    /** Marks the fields. False when no error belongs to a field the visitor can see and correct. */
    const refuse = (errors: readonly FieldError[]): boolean => {
      const loose = showErrors(errors);
      say([form.dataset.invalid, ...loose].join(' '));
      return loose.length < errors.length;
    };

    const checked = validateMeetingForm(get);
    if (!checked.ok) {
      refuse(checked.errors);
      return;
    }
    const request = checked.value;
    const { rows: timeRows } = readMeetingForm(get);

    sending = true;
    // Disabling the button can drop the keyboard's place on the page; it is put back afterwards.
    const held = document.activeElement === send;
    if (send) send.disabled = true;
    say(form.dataset.sending);
    void submitMeeting(form.action, request, get(HONEYPOT_FIELD) ?? '').then((outcome) => {
      sending = false;
      if (send) {
        send.disabled = false;
        if (held && (document.activeElement === send || document.activeElement === document.body)) send.focus();
      }
      if (outcome.kind === 'sent') {
        form.reset();
        say(form.dataset.sent);
        return;
      }
      // The server checks with the same code, so a refusal here is rare. One that names nothing
      // the visitor can correct is treated like any other failure to send.
      if (outcome.kind === 'invalid' && refuse(outcome.errors.map((error) => ({ field: formField(error.field, timeRows), message: error.message })))) return;
      say(form.dataset.unavailable);
      if (box && mail && file) {
        offered = meetingFallback(request, form.dataset.calendarTitle);
        mail.href = offered.mailto;
        file.href = offered.icsUrl;
        file.download = offered.icsName;
        box.hidden = false;
      }
    });
  });
}
