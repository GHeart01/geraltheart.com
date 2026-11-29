import type { Site } from '../../content/types';
import type { Assets } from './assets';
import { html, type Markup } from './html';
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

export function contact(site: Site, assets: Assets): string {
  const page = site.pages.contact;
  const t = site.meeting;
  const main = html`  <h1 class="title caps">${page.heading}</h1>

  <div class="register">
    <div class="row row--form">
      <p class="lead">${t.intro}</p>

      <form class="form" id="request" action="/api/meeting" method="post" data-unavailable="${t.unavailable}" data-sent="${t.sent}">
        <div class="field">
          <label for="f-name">${t.name}</label>
          <input id="f-name" name="name" type="text" autocomplete="name" required>
        </div>
        <div class="field">
          <label for="f-email">${t.email}</label>
          <input id="f-email" name="email" type="email" autocomplete="email" required>
        </div>

        <div class="field field--4">
          <label for="f-topic">${t.topic}</label>
          <select id="f-topic" name="topic">
${t.topics.map((o) => html`            <option>${o}</option>\n`)}          </select>
        </div>
        <div class="field field--2">
          <label for="f-length">${t.length}</label>
          <select id="f-length" name="length">
${t.lengths.map((m) => html`            <option value="${m}"${m === t.defaultLength ? html` selected` : ''}>${m} ${t.lengthUnit}</option>\n`)}          </select>
        </div>

        <fieldset class="times">
          <legend class="vh">${t.legend}</legend>
${timeRow(site, 0)}
${timeRow(site, 1)}
${timeRow(site, 2)}
          <div class="times__foot">
            <button class="add" type="button" id="add-time">${t.addTime}</button>
            <p id="tz-line" data-template="${t.zoneTemplate}">${t.zoneFallback}</p>
            <input type="hidden" name="timezone" id="tz">
          </div>
        </fieldset>

        <div class="field field--6">
          <label for="f-note">${t.note} <span>${t.optional}</span></label>
          <textarea id="f-note" name="note" rows="3"></textarea>
        </div>

        <div class="form__end">
          <p class="send-line">
            <button class="btn" type="submit">${t.send}</button>
            <span class="sent" id="sent" role="status"></span>
          </p>
        </div>
      </form>
    </div>
  </div>`;
  return document({
    site,
    assets,
    meta: page,
    page: 'contact',
    body: innerPage(site, 'contact', 'page wrap', main),
  });
}
