/**
 * The cipher plate on the Work page. The Decode button slides the sheet across and back; the
 * movement itself is a CSS transition on a custom property.
 *
 * The note under the pattern is hidden from assistive technology in the markup, because at rest
 * it is not readable on screen either. When the plate is decoded the note is written into a
 * status element, which announces it; closing the plate clears it again.
 *
 * /work/#decoded opens the page with the plate already decoded, so the state can be linked to.
 */
export interface Cipher {
  box: HTMLElement;
  decoded(): boolean;
  /** Runs whenever the Decode button changes the state, before the plate is updated. */
  onToggle(listener: () => void): void;
}

export function initCipher(): Cipher | null {
  const box = document.getElementById('cipher');
  const button = document.getElementById('decode');
  if (!box || !button) return null;
  const status = document.getElementById('cipher-status');
  const note = box.querySelector('.cipher__note')?.textContent ?? '';

  const listeners: (() => void)[] = [];
  const decoded = () => box.dataset.decoded === 'true';
  const setDecoded = (on: boolean) => {
    for (const l of listeners) l();
    box.removeAttribute('data-follow');
    box.style.removeProperty('--x');
    box.dataset.decoded = String(on);
    button.setAttribute('aria-pressed', String(on));
    if (status) status.textContent = on ? note : '';
  };
  button.addEventListener('click', () => setDecoded(!decoded()));
  if (/decoded/.test(location.hash)) setDecoded(true);

  return { box, decoded, onToggle: (l) => listeners.push(l) };
}
