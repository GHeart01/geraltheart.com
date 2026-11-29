/**
 * The only script a page links. Everything both devices need (the pause control, the Decode
 * button, the meeting form) is bundled into this one file and started here, so each control works
 * after a single request and a remembered pause is applied by the first script that runs.
 *
 * It then looks at the viewport once, at load, and imports the device bundle; it does not switch
 * on resize. The query is the same one the stylesheet links use. Only the desktop has behaviour of
 * its own (the lens on the Work page), so a phone makes no second request: see phone.ts.
 * The console easter egg is imported later, when the browser is idle.
 */
import { initCipher } from './shared/cipher';
import { initForm } from './shared/form';
import { initMotion } from './shared/motion';

initMotion();
const cipher = initCipher();
initForm();

const wide = matchMedia('(min-width: 641px)').matches;
if (wide && cipher) void import('./desktop').then((m) => m.init(cipher));

const whenIdle: (run: () => void) => void =
  typeof requestIdleCallback === 'function'
    ? (run) => requestIdleCallback(run, { timeout: 4000 })
    : (run) => setTimeout(run, 1500);
whenIdle(() => {
  void import('./console/index').then((m) => m.init());
});
