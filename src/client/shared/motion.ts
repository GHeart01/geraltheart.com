/**
 * Ambient motion control. The fields are animated by CSS alone; this only decides when they are
 * paused: by the Pause motion button (remembered), while the tab is hidden, and for plates that
 * are scrolled out of view.
 */
const KEY = 'motion';

function stored(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function initMotion(): void {
  const root = document.documentElement;
  const btn = document.querySelector<HTMLButtonElement>('.motion');
  const label = btn?.querySelector<HTMLElement>('.motion__text') ?? null;
  const pauseText = label?.textContent ?? '';
  const playText = btn?.dataset.play ?? pauseText;

  const setMotion = (on: boolean, save: boolean) => {
    root.toggleAttribute('data-motion', !on);
    if (!on) root.setAttribute('data-motion', 'off');
    if (btn) {
      // One signal only: the button's name says what a press will do. It carries no aria-pressed,
      // which next to a changing name would read as "Play motion, pressed". The icon is drawn from
      // the root attribute.
      if (label) label.textContent = on ? pauseText : playText;
      if (btn.title) btn.title = on ? pauseText : playText;
    }
    if (save) {
      try {
        localStorage.setItem(KEY, on ? 'on' : 'off');
      } catch {
        /* storage is unavailable: the choice lasts for this page only */
      }
    }
  };
  setMotion(stored() !== 'off', false);
  btn?.addEventListener('click', () => setMotion(root.getAttribute('data-motion') === 'off', true));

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
