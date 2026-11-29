/** Types for content/site.ts, the single source of all people-facing text. */

export interface Link {
  label: string;
  href: string;
}

export interface Profile {
  name: string;
  givenName: string;
  familyName: string;
  role: string;
  location: { city: string; region: string; country: string; display: string };
  /** The only address that may appear anywhere in this repository. */
  email: string;
  /** One sentence, used for descriptions and the head of the resume. */
  summary: string;
  site: string;
  github: Link;
  linkedin: Link;
}

export type ProjectFigure = 'cipher';

export interface Project {
  id: string;
  name: string;
  stack: string[];
  /** A short note printed under the stack, such as a disclaimer. */
  aside?: string;
  lead: string;
  how: string;
  links: Link[];
  figure?: ProjectFigure;
}

export interface Role {
  id: string;
  title: string;
  org: string;
  location: string;
  /** As printed, for example "Aug 2026 to Present". */
  dates: string;
  /** ISO year-month. */
  start: string;
  /** ISO year-month; absent for the current role. */
  end?: string;
  points: string[];
}

export interface Education {
  id: string;
  degree: string;
  school: string;
  /** As printed. A degree that is not finished says so here, for example "(expected)". */
  dates: string;
  gpa: string;
  /** True while the degree is not finished. Structured data then does not call the person an alumnus of the school. */
  inProgress?: boolean;
}

export interface SkillGroup {
  label: string;
  items: string[];
}

export type PageId = 'home' | 'work' | 'experience' | 'contact' | 'resume';

export interface PageMeta {
  id: PageId;
  /** URL path with leading and trailing slash. */
  path: string;
  /** The title element. */
  title: string;
  /** The meta description. */
  description: string;
  /** The h1. */
  heading: string;
  /** Label in navigation. */
  nav: string;
}

export interface CipherText {
  note: string;
  caption: string;
  /** Shown only where a fine pointer can slide the sheet. */
  pointerHint: string;
  button: string;
  /** The line under the figure about public/plate.png. "{image}" and "{decoder}" become the links. */
  image: string;
  imageLink: Link;
  decoderLink: Link;
}

export interface MeetingText {
  name: string;
  email: string;
  topic: string;
  topics: string[];
  length: string;
  /** Minutes. */
  lengths: number[];
  defaultLength: number;
  lengthUnit: string;
  legend: string;
  /** Date labels for the first, second and third proposed time. */
  dateLabels: [string, string, string];
  /** Screen-reader suffixes that tie each start-time select to its date. */
  timeSuffixes: [string, string, string];
  optional: string;
  startLabel: string;
  startPlaceholder: string;
  /** First and last start time offered, 24-hour "HH:MM", in half-hour steps. */
  startRange: [string, string];
  addTime: string;
  /** Shown when the visitor's zone is not known (scripts off): the times are read in the owner's zone. */
  zoneFallback: string;
  /** "{zone}" is replaced with the visitor's time zone name. */
  zoneTemplate: string;
  note: string;
  /** Label of the field that people never see and programs that fill every field do. */
  honeypot: string;
  send: string;
  sending: string;
  sent: string;
  /** Shown when fields need correcting. */
  invalid: string;
  /** Shown when the request could not be sent from the page; the two links below follow it. */
  unavailable: string;
  byEmail: string;
  calendarFile: string;
  /** The title of the event in that file. The file is for the visitor's own calendar, so it names the owner. */
  calendarTitle: string;
  /** The page a form posted without scripts gets back: heading, advice and a link to start again. */
  notSent: string;
  goBack: string;
  again: string;
}

export interface Site {
  /** ISO date of the last content change; used for sitemap lastmod. */
  updated: string;
  origin: string;
  lang: string;
  profile: Profile;
  pages: Record<PageId, PageMeta>;
  /** Pages in the header navigation, in order. */
  nav: PageId[];
  labels: {
    navPages: string;
    navElsewhere: string;
    resumePdf: string;
    /** Alternative text of the share image (og:image). */
    shareImageAlt: string;
    profile: string;
    experience: string;
    projects: string;
    education: string;
    skills: string;
    gpa: string;
  };
  notFound: { title: string; heading: string; code: string; body: string; home: string };
  projects: Project[];
  cipher: CipherText;
  roles: Role[];
  education: Education[];
  skills: SkillGroup[];
  meeting: MeetingText;
  /** The line under the meeting form for AI agents. "{mcp}" becomes the address of the MCP server. */
  agents: { mcpNote: string };
}
