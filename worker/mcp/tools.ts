/**
 * The tools and resources of the /mcp server. Every answer is built from content/site.ts, the same
 * object the pages, /index.md and the JSON-LD are generated from, so the server cannot say anything
 * the site does not.
 *
 * Nothing here depends on Cloudflare types. The Worker passes in its environment and the function
 * that sends a meeting request (worker/mcp.ts); the tests pass in their own.
 */
import type { Site } from '../../content/types';
import { LIMITS } from '../../shared/meeting';
import { renderMarkdown } from '../../src/render/ai/markdown';
import type { JsonSchema } from './schema';
import { createMcp, jsonResult, textResult, type McpResource, type McpTool } from './server';

/** The contract of submitMeetingRequest() in worker/meeting.ts. */
export type MeetingOutcome =
  | { ok: true }
  | {
      ok: false;
      status: number;
      error: 'invalid' | 'rate_limited' | 'not_configured' | 'send_failed';
      errors?: { field: string; message: string }[];
    };

export type SubmitMeeting<E> = (
  input: unknown,
  env: E,
  meta: { source: 'form' | 'api' | 'mcp'; clientKey: string | null },
) => Promise<MeetingOutcome>;

/** What a tool is given for one request. */
export interface ToolContext<E> {
  env: E;
  /** Identifies the caller for rate limiting: the connecting address, or null when it is unknown. */
  clientKey: string | null;
}

export const SERVER_VERSION = '1.0.0';

const NO_ARGUMENTS: JsonSchema = { type: 'object', additionalProperties: false };
const READ_ONLY = { readOnlyHint: true, openWorldHint: false } as const;

const string: JsonSchema = { type: 'string' };
const strings: JsonSchema = { type: 'array', items: string };
const links: JsonSchema = {
  type: 'array',
  items: { type: 'object', properties: { label: string, url: string }, required: ['label', 'url'], additionalProperties: false },
};

const projectSummarySchema: JsonSchema = {
  type: 'object',
  properties: { slug: string, name: string, summary: string, stack: strings, note: string },
  required: ['slug', 'name', 'summary', 'stack'],
  additionalProperties: false,
};

function profileData(site: Site) {
  const p = site.profile;
  const page = (id: keyof Site['pages']) => site.origin + site.pages[id].path;
  return {
    name: p.name,
    role: p.role,
    location: p.location.display,
    summary: p.summary,
    email: p.email,
    website: `${site.origin}/`,
    profiles: [p.github, p.linkedin].map((l) => ({ label: l.label, url: l.href })),
    pages: (['work', 'experience', 'resume', 'contact'] as const).map((id) => ({ label: site.pages[id].nav, url: page(id) })),
    markdown: `${site.origin}/index.md`,
  };
}

function projectSummary(p: Site['projects'][number]) {
  return { slug: p.id, name: p.name, summary: p.lead, stack: p.stack, ...(p.aside ? { note: p.aside } : {}) };
}

function projectDetail(p: Site['projects'][number]) {
  return {
    slug: p.id,
    name: p.name,
    summary: p.lead,
    details: p.how,
    stack: p.stack,
    ...(p.aside ? { note: p.aside } : {}),
    links: p.links.map((l) => ({ label: l.label, url: l.href })),
  };
}

function experienceData(site: Site) {
  return {
    roles: site.roles.map((r) => ({
      title: r.title,
      organization: r.org,
      location: r.location,
      dates: r.dates,
      start: r.start,
      ...(r.end ? { end: r.end } : {}),
      current: !r.end,
      highlights: r.points,
    })),
    education: site.education.map((e) => ({ degree: e.degree, school: e.school, dates: e.dates, gpa: e.gpa })),
    skills: site.skills.map((g) => ({ group: g.label, items: g.items })),
  };
}

/** The answers of the read tools, exported so the tests can compare them with content/site.ts. */
export const answers = { profileData, projectSummary, projectDetail, experienceData };

export function siteTools<E>(site: Site, submit: SubmitMeeting<E>): McpTool<ToolContext<E>>[] {
  const p = site.profile;
  const slugs = site.projects.map((x) => x.id);

  return [
    {
      name: 'get_profile',
      title: 'Get profile',
      description: `Who ${p.name} is: role, location, a one-sentence summary, the public email address, and links to the site's pages and profiles.`,
      inputSchema: NO_ARGUMENTS,
      outputSchema: {
        type: 'object',
        properties: { name: string, role: string, location: string, summary: string, email: string, website: string, profiles: links, pages: links, markdown: string },
        required: ['name', 'role', 'location', 'summary', 'email', 'website', 'profiles', 'pages', 'markdown'],
        additionalProperties: false,
      },
      annotations: READ_ONLY,
      run: () => jsonResult(profileData(site)),
    },
    {
      name: 'list_projects',
      title: 'List projects',
      description: `The projects shown on ${p.name}'s Work page, each with a slug, a one-line summary and its stack. Pass a slug to get_project for the details and links.`,
      inputSchema: NO_ARGUMENTS,
      outputSchema: {
        type: 'object',
        properties: { projects: { type: 'array', items: projectSummarySchema } },
        required: ['projects'],
        additionalProperties: false,
      },
      annotations: READ_ONLY,
      run: () => jsonResult({ projects: site.projects.map(projectSummary) }),
    },
    {
      name: 'get_project',
      title: 'Get project',
      description: 'One project in full: what it does, how it is built, its stack and its links.',
      inputSchema: {
        type: 'object',
        properties: { slug: { type: 'string', enum: slugs, description: 'The project slug, as returned by list_projects.' } },
        required: ['slug'],
        additionalProperties: false,
      },
      outputSchema: {
        type: 'object',
        properties: { ...projectSummarySchema.properties, details: string, links },
        required: ['slug', 'name', 'summary', 'details', 'stack', 'links'],
        additionalProperties: false,
      },
      annotations: READ_ONLY,
      run: (args) => {
        const project = site.projects.find((x) => x.id === args.slug);
        // The enum in the schema has already refused an unknown slug; this is for the type checker.
        return project ? jsonResult(projectDetail(project)) : textResult(`No project has that slug. The slugs are: ${slugs.join(', ')}.`, true);
      },
    },
    {
      name: 'get_experience',
      title: 'Get experience',
      description: `${p.name}'s work history, education and skills, as listed on the site.`,
      inputSchema: NO_ARGUMENTS,
      outputSchema: {
        type: 'object',
        properties: {
          roles: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                title: string,
                organization: string,
                location: string,
                dates: { type: 'string', description: 'As printed on the site.' },
                start: { type: 'string', description: 'Year and month, YYYY-MM.' },
                end: { type: 'string', description: 'Year and month, YYYY-MM. Absent for a current role.' },
                current: { type: 'boolean' },
                highlights: strings,
              },
              required: ['title', 'organization', 'location', 'dates', 'start', 'current', 'highlights'],
              additionalProperties: false,
            },
          },
          education: {
            type: 'array',
            items: {
              type: 'object',
              properties: { degree: string, school: string, dates: string, gpa: string },
              required: ['degree', 'school', 'dates', 'gpa'],
              additionalProperties: false,
            },
          },
          skills: {
            type: 'array',
            items: { type: 'object', properties: { group: string, items: strings }, required: ['group', 'items'], additionalProperties: false },
          },
        },
        required: ['roles', 'education', 'skills'],
        additionalProperties: false,
      },
      annotations: READ_ONLY,
      run: () => jsonResult(experienceData(site)),
    },
    {
      name: 'get_resume',
      title: 'Get resume',
      description: `The whole profile of ${p.name} as one markdown document: summary, experience, projects, education and skills. The same text as ${site.origin}/index.md.`,
      inputSchema: NO_ARGUMENTS,
      annotations: READ_ONLY,
      run: () => textResult(renderMarkdown(site)),
    },
    {
      name: 'request_meeting',
      title: 'Request a meeting',
      description:
        `Sends ${p.name} a meeting request by email, with up to three proposed start times. The reply, confirming one of them, goes to the email address given. ` +
        'This sends a real message: call it only when the person you are acting for has asked for a meeting and has given you their own name and email address. ' +
        'Nothing is sent to the requester by this tool.',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', minLength: 1, maxLength: LIMITS.name, description: 'Full name of the person asking for the meeting.' },
          email: { type: 'string', format: 'email', minLength: 3, maxLength: LIMITS.email, description: 'Their email address. The reply goes here.' },
          topic: { type: 'string', enum: site.meeting.topics, description: 'What the meeting is about.' },
          lengthMinutes: { type: 'integer', enum: site.meeting.lengths, description: 'Length of the meeting in minutes.' },
          timeZone: { type: 'string', minLength: 1, maxLength: LIMITS.timeZone, description: 'IANA time zone of the person asking, for example America/Chicago.' },
          times: {
            type: 'array',
            minItems: 1,
            maxItems: LIMITS.times,
            items: { type: 'string', format: 'date-time', minLength: 1, maxLength: LIMITS.time },
            description: `1 to ${LIMITS.times} proposed start times, each in the future and within the next ${LIMITS.daysAhead} days, as an ISO 8601 instant with an offset, for example 2027-01-12T15:00:00-06:00.`,
          },
          note: { type: 'string', maxLength: LIMITS.note, description: 'Optional context for the meeting.' },
        },
        required: ['name', 'email', 'topic', 'lengthMinutes', 'timeZone', 'times'],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
      run: async (args, ctx) => {
        const outcome = await submit(args, ctx.env, { source: 'mcp', clientKey: ctx.clientKey });
        if (outcome.ok) return textResult(`The meeting request was sent. ${p.name} will reply to the email address you gave to confirm a time.`);
        switch (outcome.error) {
          case 'invalid': {
            // Each message is a sentence of its own, written by the meeting code (shared/meeting.ts).
            const fields = (outcome.errors ?? []).map((e) => `${e.field}: ${/[.!?]$/.test(e.message) ? e.message : `${e.message}.`}`).join(' ');
            return textResult(`The request was not sent because some fields are not valid. ${fields || 'Check the arguments.'} Correct them and call the tool again.`, true);
          }
          case 'rate_limited':
            return textResult('The request was not sent: too many requests have come from this address. Wait a while before trying again.', true);
          case 'not_configured':
            return textResult(`The request was not sent: this server is not set up to send meeting requests yet. Write to ${p.email} instead.`, true);
          case 'send_failed':
            return textResult(`The request was not sent: the message could not be delivered. Try again later, or write to ${p.email}.`, true);
        }
      },
    },
  ];
}

export function siteResources(site: Site): McpResource[] {
  return [
    {
      uri: `${site.origin}/index.md`,
      name: 'profile',
      title: `${site.profile.name}: full profile`,
      description: 'Summary, experience, projects, education and skills as one markdown document.',
      mimeType: 'text/markdown',
      text: () => renderMarkdown(site),
    },
  ];
}

/** The site's own origin, and pages served from this machine during development. */
export function allowedOrigin(site: Site, origin: string): boolean {
  return origin === site.origin || /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin);
}

export function instructions(site: Site): string {
  return (
    `Profile data for ${site.profile.name}, read from the same source as ${site.origin}. ` +
    'The get_ and list_ tools only read. request_meeting sends an email to the site owner, so call it only when asked to.'
  );
}

/** The whole /mcp handler for a site. */
export function createSiteMcp<E>(site: Site, submit: SubmitMeeting<E>): (req: Request, ctx: ToolContext<E>) => Promise<Response> {
  return createMcp<ToolContext<E>>({
    serverInfo: { name: new URL(site.origin).hostname, title: site.profile.name, version: SERVER_VERSION },
    instructions: instructions(site),
    tools: siteTools(site, submit),
    resources: siteResources(site),
    allowOrigin: (origin) => allowedOrigin(site, origin),
  });
}
