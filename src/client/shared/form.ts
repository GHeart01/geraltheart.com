/**
 * The meeting request form: reveals up to three proposed times, names the visitor's time zone,
 * and hands a valid submission to submitMeeting().
 */
import { submitMeeting } from './meeting';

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

  // The proposed times carry the visitor's own time zone, and the page says so.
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

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    status.textContent = '';
    void submitMeeting(new FormData(form)).then((result) => {
      status.textContent = (result.ok ? form.dataset.sent : form.dataset.unavailable) ?? '';
    });
  });
}
