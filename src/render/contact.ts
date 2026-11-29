import type { Site } from '../../content/types';
import type { Assets } from './assets';
import { HONEYPOT_FIELD, LIMITS } from '../../shared/meeting';
import { MCP_PATH } from './ai/agents';
import { html, raw, type Markup } from './html';
import { document, innerPage } from './layout';

/** Half-hour start times between two "HH:MM" bounds, as 24-hour values with 12-hour labels. */
export function startTimes([from, to]: [string, string]): { value: string; label: string }[] {
  const minutes = (s: string) => {
    const [h = 0, m = 0] = s.split(':').map(Number);
    return h * 60 + m;
  };
  const out: { value: string; label: string }[] = [];
  for (let t = minutes(from); t <= minutes(to); t += 30) {
    const h = Math.floor(t / 60);
    const m = String(t % 60).padStart(2, '0');
    out.push({
      value: `${String(h).padStart(2, '0')}:${m}`,
      label: `${h % 12 === 0 ? 12 : h % 12}:${m} ${h < 12 ? 'AM' : 'PM'}`,
    });
  }
  return out;
}

function timeRow(site: Site, i: 0 | 1 | 2): Markup {
  const t = site.meeting;
  const n = i + 1;
  const times = startTimes(t.startRange);
  return html`          <div class="time"${i > 0 ? html` hidden` : ''}>
            <div class="field">
              <label for="f-d${n}">${t.dateLabels[i]}${i > 0 ? html` <span>${t.optional}</span>` : ''}</label>
              <input id="f-d${n}" name="date${n}" type="date"${i === 0 ? html` required` : ''}>
            </div>
            <div class="field">
              <label for="f-t${n}">${t.startLabel}<span class="vh">, ${t.timeSuffixes[i]}</span></label>
              <select id="f-t${n}" name="time${n}"${i === 0 ? html` required` : ''}>
                <option value="">${t.startPlaceholder}</option>
${times.map((o) => html`                <option value="${o.value}">${o.label}</option>\n`)}              </select>
            </div>
          </div>`;
}

/**
 * Where the Worker puts the outcome when the form is posted without scripts: it fetches this page
 * and replaces the comment with meetingResult(). See worker/meeting.ts.
 */
export const RESULT_SLOT = '<!--meeting-result-->';

export type MeetingResultView =
  | { kind: 'sent' }
  | { kind: 'invalid'; errors: { field: string; message: string }[] }
  /** The request could not be sent; `mailto` opens it as a message instead. */
  | { kind: 'unavailable'; mailto: string };

/** The label of a form field, for an error list that is read away from the form. */
function fieldLabel(site: Site, field: string): string | null {
  const t = site.meeting;
  const row = /^(date|time)([123])$/.exec(field);
  if (row) {
    const i = (Number(row[2]) - 1) as 0 | 1 | 2;
    return row[1] === 'date' ? t.dateLabels[i] : `${t.startLabel}, ${t.timeSuffixes[i]}`;
  }
  const labels: Record<string, string> = { name: t.name, email: t.email, topic: t.topic, length: t.length, note: t.note };
  return labels[field] ?? null;
}

/** The block that takes the form's place on the page a no-script post gets back. */
export function meetingResult(site: Site, view: MeetingResultView): Markup {
  const t = site.meeting;
  const contactPath = site.pages.contact.path;
  if (view.kind === 'sent') {
    return html`<div class="result" id="result" role="status">
        <p class="result__head">${t.sent}</p>
        <p><a href="${contactPath}">${t.again}</a></p>
      </div>`;
  }
  if (view.kind === 'unavailable') {
    return html`<div class="result" id="result" role="alert">
        <p class="result__head">${t.unavailable}</p>
        <p><a href="${view.mailto}">${t.byEmail}</a></p>
      </div>`;
  }
  return html`<div class="result" id="result" role="alert">
        <p class="result__head">${t.notSent}</p>
        <ul>
${view.errors.map((e) => {
  const label = fieldLabel(site, e.field);
  return html`          <li>${label ? `${label}: ` : ''}${e.message}</li>\n`;
})}        </ul>
        <p>${t.goBack}</p>
      </div>`;
}

export function contact(site: Site, assets: Assets): string {
  const page = site.pages.contact;
  const t = site.meeting;
  const main = html`  <h1 class="title caps">${page.heading}</h1>

  <div class="register">
    <div class="row row--form">
      ${raw(RESULT_SLOT)}
      <form class="form" id="request" action="/api/meeting" method="post" data-sending="${t.sending}" data-sent="${t.sent}" data-invalid="${t.invalid}" data-unavailable="${t.unavailable}" data-calendar-title="${t.calendarTitle}">
        <div class="field">
          <label for="f-name">${t.name}</label>
          <input id="f-name" name="name" type="text" autocomplete="name" maxlength="${LIMITS.name}" required>
        </div>
        <div class="field">
          <label for="f-email">${t.email}</label>
          <input id="f-email" name="email" type="email" autocomplete="email" maxlength="${LIMITS.email}" required>
        </div>
        <div class="hp" aria-hidden="true">
          <label for="f-referral">${t.honeypot}</label>
          <input id="f-referral" name="${HONEYPOT_FIELD}" type="text" tabindex="-1" autocomplete="off">
        </div>

        <div class="field field--4">
          <label for="f-topic">${t.topic}</label>
          <select id="f-topic" name="topic" autocomplete="off" required>
${t.topics.map((o) => html`            <option>${o}</option>\n`)}          </select>
        </div>
        <div class="field field--2">
          <label for="f-length">${t.length}</label>
          <select id="f-length" name="length" autocomplete="off" required>
${t.lengths.map((m) => html`            <option value="${m}"${m === t.defaultLength ? html` selected` : ''}>${m} ${t.lengthUnit}</option>\n`)}          </select>
        </div>

        <fieldset class="times">
          <legend class="vh">${t.legend}</legend>
${timeRow(site, 0)}
${timeRow(site, 1)}
${timeRow(site, 2)}
          <div class="times__foot">
            <button class="add" type="button" id="add-time">${t.addTime}</button>
            <p id="tz-line" data-template="${t.zoneTemplate}" data-fallback="${t.zoneFallback}">${t.zoneFallback}</p>
            <input type="hidden" name="timezone" id="tz">
          </div>
        </fieldset>

        <div class="field field--6">
          <label for="f-note">${t.note} <span>${t.optional}</span></label>
          <textarea id="f-note" name="note" rows="3" maxlength="${LIMITS.note}"></textarea>
        </div>

        <div class="form__end">
          <p class="send-line">
            <button class="btn" type="submit">${t.send}</button>
            <span class="sent" id="sent" role="status"></span>
          </p>
          <div class="fallback" id="fallback" hidden>
            <p><a id="fallback-mail" href="mailto:${site.profile.email}">${t.byEmail}</a></p>
            <p><a id="fallback-ics">${t.calendarFile}</a></p>
          </div>
        </div>
      </form>
      <p class="aside">${site.agents.mcpNote.replace('{mcp}', site.origin + MCP_PATH)}</p>
    </div>
  </div>`;
  return document({
    site,
    assets,
    meta: page,
    page: 'contact',
    // Every word on this page is set in the sans family.
    serif: false,
    body: innerPage(site, 'contact', 'page page--meeting wrap', main),
  });
}
