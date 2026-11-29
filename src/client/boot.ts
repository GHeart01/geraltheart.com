/**
 * The only script a page links. What both devices need at once (the Decode button, the meeting
 * form's controls, and resting the colour fields while nobody can see them) is bundled into this
 * one file and started here, so each control works after a single request. The fields themselves
 * move by CSS alone and do not wait for this.
 *
 * Everything else is a separate file that is fetched only where it is used, and once:
 * - shared/meeting.ts (validation, sending, the calendar file): by form.ts, on the contact page.
 * - shared/webmcp.ts: on the contact page, in a browser that has the WebMCP API.
 * - desktop.ts (the lens): on the Work page, wherever the phone stylesheet does not apply. The
 *   viewport is looked at once, at load, with the query the stylesheet links use; it does not
 *   switch on resize. A phone has no behaviour of its own and makes no such request: see phone.ts.
 * - console/index.ts (the console easter egg): on every page, when the browser is idle.
 */
import { initCipher } from './shared/cipher';
import { initForm } from './shared/form';
import { initMotion } from './shared/motion';

initMotion();
const cipher = initCipher();
initForm();
// WebMCP: only a browser that has the API, on the page that has the form, downloads shared/webmcp.ts.
// Chrome moved it from navigator.modelContext to document.modelContext; either one counts.
if (('modelContext' in document || 'modelContext' in navigator) && document.getElementById('request')) {
  void import('./shared/webmcp').then((m) => m.initWebMcp());
}

// "Not the phone query", as on the desktop stylesheet link: a zoomed browser can report a width
// between 640 and 641px, which "(min-width: 641px)" would miss.
const wide = !matchMedia('(max-width: 640px)').matches;
if (wide && cipher) void import('./desktop').then((m) => m.init(cipher));

const whenIdle: (run: () => void) => void =
  typeof requestIdleCallback === 'function'
    ? (run) => requestIdleCallback(run, { timeout: 4000 })
    : (run) => setTimeout(run, 1500);
whenIdle(() => {
  void import('./console/index').then((m) => m.init());
});
