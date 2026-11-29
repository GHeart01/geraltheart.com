/** Paths of the built files a page links to. Produced by scripts/build.ts, absolute from the site root. */
export interface Assets {
  css: { site: string; desktop: string; phone: string; print: string };
  js: { boot: string };
  fonts: { sans: string; serif: string };
  /** True when public/geralt-heart-resume.pdf exists at build time. */
  resumePdf: boolean;
  /** True when public/og.png exists at build time. */
  shareImage: boolean;
}

/** Made from /resume/ by scripts/render-public.ts and committed to public/. */
export const RESUME_PDF_PATH = '/geralt-heart-resume.pdf';
/** The image shown when a link to the site is shared: the landing poster. Same script. */
export const SHARE_IMAGE = { path: '/og.png', width: 1200, height: 630 } as const;
