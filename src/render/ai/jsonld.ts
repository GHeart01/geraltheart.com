/**
 * PHASE 2 OWNER: ai-discovery
 *
 * JSON-LD for each page, generated from content/site.ts. First version: small and correct.
 * The rule from docs/design.md is that structured data states only what the page shows, so the
 * sparse landing page gets a sparse Person and the resume gets the full one.
 *
 * Exports:
 *   jsonLdData(page, site?)  the schema.org graph as a plain object
 *   jsonLd(page, site?)      the same, serialized inside a <script type="application/ld+json"> element
 */
import { site as defaultSite } from '../../../content/site';
import type { PageId, Site } from '../../../content/types';

type Json = string | number | boolean | null | Json[] | { [key: string]: Json | undefined };

const personId = (s: Site) => `${s.origin}/#person`;

/** What every page shows: the name in the header and the address line in the footer. */
function personBrief(s: Site): { [key: string]: Json } {
  const p = s.profile;
  return {
    '@type': 'Person',
    '@id': personId(s),
    name: p.name,
    url: `${s.origin}/`,
    email: `mailto:${p.email}`,
    address: {
      '@type': 'PostalAddress',
      addressLocality: p.location.city,
      addressRegion: p.location.region,
      addressCountry: p.location.country,
    },
  };
}

/** The landing page: name, role, place and the two profile links. */
function personLanding(s: Site): { [key: string]: Json } {
  const p = s.profile;
  const { email: _email, ...rest } = personBrief(s);
  return {
    ...rest,
    givenName: p.givenName,
    familyName: p.familyName,
    jobTitle: p.role,
    sameAs: [p.github.href, p.linkedin.href],
  };
}

/** Roles, schools and skills, as on the Experience page; the resume also shows the summary and links. */
function personFull(s: Site, withSummaryAndLinks: boolean): { [key: string]: Json } {
  const p = s.profile;
  const current = s.roles.find((r) => !r.end);
  return {
    ...personBrief(s),
    givenName: p.givenName,
    familyName: p.familyName,
    jobTitle: current?.title ?? p.role,
    ...(withSummaryAndLinks ? { description: p.summary, sameAs: [p.github.href, p.linkedin.href] } : {}),
    ...(current ? { worksFor: { '@type': 'Organization', name: current.org } } : {}),
    alumniOf: s.education.map((e) => ({ '@type': 'CollegeOrUniversity', name: e.school })),
    knowsAbout: s.skills.flatMap((g) => g.items),
  };
}

function projectList(s: Site): Json {
  return {
    '@type': 'ItemList',
    itemListElement: s.projects.map((p, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      item: {
        '@type': 'SoftwareSourceCode',
        name: p.name,
        description: p.aside ? `${p.lead} ${p.aside}` : p.lead,
        url: p.links[0]?.href,
        keywords: p.stack.join(', '),
        author: { '@id': personId(s) },
      },
    })),
  };
}

/** The schema.org graph for one page. */
export function jsonLdData(page: PageId, s: Site = defaultSite): Json {
  const meta = s.pages[page];
  const url = s.origin + meta.path;
  const website = { '@type': 'WebSite', '@id': `${s.origin}/#website`, url: `${s.origin}/`, name: s.profile.name };
  const base = { '@id': `${url}#page`, url, name: meta.title, description: meta.description, inLanguage: s.lang, isPartOf: { '@id': website['@id'] } };

  let graph: Json[];
  switch (page) {
    case 'home':
      graph = [website, { '@type': 'ProfilePage', ...base, mainEntity: personLanding(s) }];
      break;
    case 'resume':
      graph = [website, { '@type': 'ProfilePage', ...base, dateModified: s.updated, mainEntity: personFull(s, true) }];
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

/** The script element for the page head. "<" is escaped so content can never close the element. */
export function jsonLd(page: PageId, s: Site = defaultSite): string {
  const json = JSON.stringify(jsonLdData(page, s)).replace(/</g, '\\u003c');
  return `<script type="application/ld+json">${json}</script>`;
}
