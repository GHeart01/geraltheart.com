/**
 * Desktop behaviour: the sheet that follows the pointer across the cipher plate on the Work page.
 * boot.ts imports this file only where the desktop stylesheet applies (any viewport wider than
 * 640px), and only on a page that has the plate. It
 * imports nothing but a type, so the shared code stays in boot.js.
 */
import type { Cipher } from './shared/cipher';

/** Tablets get this bundle too, so the lens is still gated on a pointer that can hover. */
const FINE_POINTER = '(hover: hover) and (pointer: fine)';

export function init(cipher: Cipher): void {
  if (!matchMedia(FINE_POINTER).matches) return;
  const { box } = cipher;
  // The stylesheet shows the "slide the blue across it" hint only once this is set, so the hint
  // never appears where no lens is wired.
  box.setAttribute('data-lens', '');
  let raf = 0;
  let x = 0;
  const cancel = () => {
    cancelAnimationFrame(raf);
    raf = 0;
  };
  cipher.onToggle(cancel);

  box.addEventListener(
    'pointermove',
    (e) => {
      if (cipher.decoded()) return;
      x = e.clientX - box.getBoundingClientRect().left;
      raf ||= requestAnimationFrame(() => {
        raf = 0;
        if (cipher.decoded()) return;
        box.setAttribute('data-follow', '');
        box.style.setProperty('--x', `${Math.round(x)}px`);
      });
    },
    { passive: true },
  );
  box.addEventListener('pointerleave', () => {
    cancel(); // a frame queued by the last move must not re-open the sheet
    if (cipher.decoded()) return;
    box.removeAttribute('data-follow');
    box.style.removeProperty('--x');
  });
}
