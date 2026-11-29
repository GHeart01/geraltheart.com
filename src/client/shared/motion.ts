/**
 * The colour fields breathe by CSS alone and need no script to run. This only rests them where
 * nobody can see them, to save battery: while the tab is hidden, and for plates that are scrolled
 * out of view. The stylesheet pauses the fields under the two attributes set here.
 */
export function initMotion(): void {
  const root = document.documentElement;

  // A page opened in a background tab is hidden from the start, with no event to say so.
  const syncHidden = () => root.toggleAttribute('data-hidden', document.hidden);
  syncHidden();
  document.addEventListener('visibilitychange', syncHidden);

  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) e.target.toggleAttribute('data-off', !e.isIntersecting);
    });
    document.querySelectorAll('.plate').forEach((p) => io.observe(p));
  }
}
