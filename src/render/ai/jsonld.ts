/**
 * JSON-LD for each page, generated from content/site.ts.
 *
 * The rule (docs/design.md, and Google's structured-data policy) is that a page's structured data
 * states only what that page shows. So every property below is included for a page only if its
 * value is text or a link a reader can see on that page:
 *
 *   /             the name, the role and the city of the credit line, and the two profile links
 *   /work/        the projects; the person as named in the header and footer
 *   /experience/  the roles, schools and skills; no summary and no profile links (the page has none)
 *   /contact/     the person as named in the header and footer
 *   /resume/      everything: the summary, profile links, roles, schools, skills and projects
 *
 * Left out everywhere because no page shows them: a country, a portrait, a "last modified" date,
 * and the meta descriptions. tests/ai.test.ts parses every block and looks for each value in the
 * page's visible text, so a property added here without being shown fails the build.
 *
 * The Person has the same "@id" on every page, so a reader can tell the pages describe one person.
 *
 * Exports:
 *   jsonLdData(page, site?)  the schema.org graph as a plain object
 *   jsonLd(page, site?)      the same, serialized inside a <script type="application/ld+json"> element
 */
import { site as defaultSite } from '../../../content/site';
import type { PageId, Project, Site } from '../../../content/types';

type Json = string | number | boolean | null | Json[] | { [key: string]: Json | undefined };
type Node = { [key: string]: Json | undefined };

const personId = (s: Site) => `${s.origin}/#person`;
const websiteId = (s: Site) => `${s.origin}/#website`;

/** The city and state, as in "Austin, TX". No page prints a country. */
function address(s: Site): Node {
  const { city, region } = s.profile.location;
  return { '@type': 'PostalAddress', addressLocality: city, addressRegion: region };
}

/** What every inner page shows: the name in its header, the city and the public address in its footer. */
function personBrief(s: Site): Node {
  const p = s.profile;
  return { '@type': 'Person', '@id': personId(s), name: p.name, url: `${s.origin}/`, email: p.email, address: address(s) };
}

/** The landing page: the name in two parts, the credit line, and the two profile links. It shows no email address. */
function personLanding(s: Site): Node {
  const p = s.profile;
  return {
    '@type': 'Person',
    '@id': personId(s),
    name: p.name,
    givenName: p.givenName,
    familyName: p.familyName,
    jobTitle: p.role,
    url: `${s.origin}/`,
    address: address(s),
    sameAs: [p.github.href, p.linkedin.href],
  };
}

/**
 * Roles, schools and skills, as the Experience page and the resume list them. Each role is a
 * schema.org Role, which is how a job with a start and an end is written: the role stands where the
 * employer would, and names the employer inside. The current role comes first, as on the page.
 *
 * alumniOf lists finished degrees only. The page prints "(expected)" beside a degree in progress,
 * and alumniOf has nowhere to say that, so a reader of the structured data alone would take the
 * degree as held. That school is left to the page's own row.
 */
function personFull(s: Site, withSummaryAndLinks: boolean): Node {
  const p = s.profile;
  const current = s.roles.find((r) => !r.end);
  const finished = s.education.filter((e) => !e.inProgress);
  return {
    ...personBrief(s),
    jobTitle: current?.title ?? p.role,
    ...(withSummaryAndLinks ? { description: p.summary, sameAs: [p.github.href, p.linkedin.href] } : {}),
    worksFor: s.roles.map((r) => ({
      '@type': 'EmployeeRole',
      roleName: r.title,
      startDate: r.start,
      ...(r.end ? { endDate: r.end } : {}),
      worksFor: { '@type': 'Organization', name: r.org },
    })),
    ...(finished.length ? { alumniOf: finished.map((e) => ({ '@type': 'CollegeOrUniversity', name: e.school })) } : {}),
    knowsAbout: s.skills.flatMap((g) => g.items),
  };
}

const REPOSITORY = /^https:\/\/(github|gitlab)\.com\//;

/**
 * One project. A project with a public repository is source code; one without is described only as
 * a work. A note such as "Not made or endorsed by Makino." travels with the description, in its own
 * property, so the structured data never says less than the page does.
 */
function project(s: Site, p: Project): Node {
  const repository = p.links.find((l) => REPOSITORY.test(l.href));
  return {
    '@type': repository ? 'SoftwareSourceCode' : 'CreativeWork',
    name: p.name,
    description: p.lead,
    ...(p.aside ? { disambiguatingDescription: p.aside } : {}),
    ...(p.links[0] ? { url: p.links[0].href } : {}),
    ...(repository ? { codeRepository: repository.href } : {}),
    keywords: p.stack.join(', '),
    author: { '@id': personId(s) },
  };
}

function projectList(s: Site): Node {
  return {
    '@type': 'ItemList',
    itemListElement: s.projects.map((p, i) => ({ '@type': 'ListItem', position: i + 1, item: project(s, p) })),
  };
}

/** The schema.org graph for one page. */
export function jsonLdData(page: PageId, s: Site = defaultSite): Json {
  const meta = s.pages[page];
  const url = s.origin + meta.path;
  const website: Node = { '@type': 'WebSite', '@id': websiteId(s), url: `${s.origin}/`, name: s.profile.name };
  // The page is named by its h1. Where the h1 is the person's name, the Person already carries it.
  const base: Node = {
    '@id': `${url}#page`,
    url,
    ...(meta.heading === s.profile.name ? {} : { name: meta.heading }),
    isPartOf: { '@id': websiteId(s) },
  };

  let graph: Json[];
  switch (page) {
    case 'home':
      graph = [website, { '@type': 'ProfilePage', ...base, mainEntity: personLanding(s) }];
      break;
    case 'resume':
      graph = [website, { '@type': 'ProfilePage', ...base, mainEntity: personFull(s, true), hasPart: s.projects.map((p) => project(s, p)) }];
      break;
    case 'work':
      graph = [website, { '@type': 'CollectionPage', ...base, about: personBrief(s), mainEntity: projectList(s) }];
      break;
    case 'experience':
      graph = [website, { '@type': 'ProfilePage', ...base, mainEntity: personFull(s, false) }];
      break;
    case 'contact':
      graph = [website, { '@type': 'ContactPage', ...base, about: personBrief(s) }];
      break;
  }
  return { '@context': 'https://schema.org', '@graph': graph };
}

/**
 * The script element for the page head. Every "<" is written as its JSON escape (a backslash and
 * u003c), which JSON reads back as "<", so no text in the content can close the element or open a
 * comment inside it.
 */
export function jsonLd(page: PageId, s: Site = defaultSite): string {
  const json = JSON.stringify(jsonLdData(page, s)).replace(/</g, '\\u003c');
  return `<script type="application/ld+json">${json}</script>`;
}
