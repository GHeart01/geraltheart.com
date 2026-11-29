/** Register rows shared by the Work, Experience and Resume pages. */
import type { CipherText, Education, Link, Project, Role, Site, SkillGroup } from '../../content/types';
import { html, join, prose, type Markup } from './html';

type Level = 2 | 3;
const heading = (level: Level, cls: string, text: string): Markup =>
  html`<h${level} class="${cls}">${text}</h${level}>`;

/**
 * The note is in the markup once, as the text printed under the pattern. The copy on the sheet,
 * which is what a reader sees once it is decoded, is drawn by the stylesheet from data-note, so a
 * program that reads the page's text finds the sentence once and not twice.
 */
function cipherFigure(site: Site): Markup {
  const c = site.cipher;
  return html`
        <figure class="cipher-fig">
          <div class="cipher plate" id="cipher">
            <p class="cipher__note" aria-hidden="true">${c.note}</p>
            <div class="cipher__ink" aria-hidden="true"></div>
            <div class="cipher__sheet" aria-hidden="true"><p class="cipher__read" data-note="${c.note}"></p></div>
          </div>
          <figcaption class="cipher__caption">
            <p>${c.caption} <span class="only-pointer">${c.pointerHint}</span></p>
            <button class="decode" type="button" id="decode" aria-pressed="false" aria-controls="cipher">${c.button}</button>
            <p class="vh" id="cipher-status" role="status"></p>
          </figcaption>
        </figure>
        <p class="cipher__caption"><span>${imageLine(c)}</span></p>`;
}

/**
 * The line about the image with a message in its lowest bits (public/plate.png, made by
 * scripts/payload.ts). "{image}" and "{decoder}" in the text become its two links. The line sits
 * after the figure, because a figcaption must be the last thing in one, and its text is one span
 * so that the caption's flex row treats it as one item.
 */
function imageLine(c: CipherText): Markup {
  const links: Record<string, Link | undefined> = { image: c.imageLink, decoder: c.decoderLink };
  return join(
    c.image.split(/\{(image|decoder)\}/).map((piece, i) => {
      const link = i % 2 ? links[piece] : undefined;
      return link ? html`<a href="${link.href}">${link.label}</a>` : piece;
    }),
    '',
  );
}

export interface ProjectRowOptions {
  level: Level;
  /** Include the project's figure (the cipher plate). Only the Work page does. */
  figure?: boolean;
  tight?: boolean;
}

/**
 * A project's links, one per line of source so that extracted text keeps them apart. "Source"
 * appears under several projects, so each link's accessible name adds the project; the name still
 * starts with the visible text. A link whose label is its own address needs neither.
 */
function projectLinks(p: Project): Markup {
  return join(
    p.links.map((l) =>
      l.href.endsWith(`//${l.label}`)
        ? html`          <a href="${l.href}" class="links__url">${l.label}</a>`
        : html`          <a href="${l.href}" aria-label="${l.label}, ${p.name}">${l.label}</a>`,
    ),
  );
}

export function projectRow(site: Site, p: Project, o: ProjectRowOptions): Markup {
  return html`    <article class="row${o.tight ? ' row--tight' : ''}">
      <div>
        ${heading(o.level, 'name', p.name)}
        <p class="meta">${p.stack.join(', ')}</p>${p.aside ? html`\n        <p class="aside">${p.aside}</p>` : ''}
      </div>
      <div>
        <p class="lead">${p.lead}</p>
        <p class="how">${p.how}</p>${o.figure && p.figure === 'cipher' ? cipherFigure(site) : ''}
        <p class="links">
${projectLinks(p)}
        </p>
      </div>
    </article>`;
}

/**
 * `paper` is set by the resume, the page that is printed: there a one-letter prefix is kept with
 * its word (see prose()). The Experience page leaves its text as one run, exactly as approved.
 */
export function roleRow(r: Role, level: Level, paper = false): Markup {
  return html`    <article class="row">
      <p class="dates">${r.dates}</p>
      <div>
        ${heading(level, 'name', r.title)}
        <p class="org">${r.org}, ${r.location}</p>
        <ul class="points">
${r.points.map((pt) => html`          <li>${paper ? prose(pt) : pt}</li>\n`)}        </ul>
      </div>
    </article>`;
}

export function educationRow(site: Site, e: Education): Markup {
  return html`      <article class="row row--tight">
        <p class="dates">${e.dates}</p>
        <div>
          <h3 class="name">${e.degree}</h3>
          <p class="org">${e.school}. ${site.labels.gpa} ${e.gpa}</p>
        </div>
      </article>`;
}

export function skillRow(s: SkillGroup): Markup {
  return html`      <div class="row"><dt>${s.label}</dt><dd>${s.items.join(', ')}</dd></div>`;
}

export function educationSection(site: Site, id: string): Markup {
  return html`  <section aria-labelledby="${id}">
    <h2 class="section-title caps" id="${id}">${site.labels.education}</h2>
    <div class="register">
${site.education.map((e) => html`${educationRow(site, e)}\n`)}    </div>
  </section>`;
}

export function skillsSection(site: Site, id: string): Markup {
  return html`  <section aria-labelledby="${id}">
    <h2 class="section-title caps" id="${id}">${site.labels.skills}</h2>
    <dl class="register skills">
${site.skills.map((s) => html`${skillRow(s)}\n`)}    </dl>
  </section>`;
}

