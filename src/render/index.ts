import type { PageId, Site } from '../../content/types';
import type { Assets } from './assets';
import { contact } from './contact';
import { experience } from './experience';
import { landing } from './landing';
import { notFound } from './notfound';
import { resume } from './resume';
import { work } from './work';

export type { Assets } from './assets';
export { RESUME_PDF_PATH, SHARE_IMAGE } from './assets';

const PAGES: Record<PageId, (site: Site, assets: Assets) => string> = {
  home: landing,
  work,
  experience,
  contact,
  resume,
};

/** One complete HTML document. */
export function renderPage(id: PageId, site: Site, assets: Assets): string {
  return PAGES[id](site, assets);
}

/** The file each page is written to, relative to dist/. */
export function outputFile(site: Site, id: PageId): string {
  return `${site.pages[id].path.slice(1)}index.html`;
}

export function renderNotFound(site: Site, assets: Assets): string {
  return notFound(site, assets);
}

export const PAGE_IDS = Object.keys(PAGES) as PageId[];
