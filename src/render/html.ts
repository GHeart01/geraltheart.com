/**
 * A small tagged template for HTML. Every interpolated value is escaped unless it is already
 * Markup (the result of another html`` call, or raw()). Arrays are joined; null, undefined and
 * false render as nothing.
 */

export class Markup {
  constructor(readonly value: string) {}
  toString(): string {
    return this.value;
  }
}

export type Child = Markup | string | number | null | undefined | false | readonly Child[];

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/** Escapes text for use in element content and in quoted attribute values. */
export function esc(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ESCAPES[c] ?? c);
}

function render(child: Child): string {
  if (child === null || child === undefined || child === false) return '';
  if (child instanceof Markup) return child.value;
  if (typeof child === 'string') return esc(child);
  if (typeof child === 'number') return String(child);
  return child.map(render).join('');
}

export function html(strings: TemplateStringsArray, ...values: Child[]): Markup {
  let out = strings[0] ?? '';
  values.forEach((v, i) => {
    out += render(v) + (strings[i + 1] ?? '');
  });
  return new Markup(out);
}

/**
 * Escaped text in which a one-letter prefix stays with its word: "n-gram" is never broken at its
 * hyphen, which reads badly and loses the hyphen when text is extracted from the PDF. Used for the
 * resume's role bullets, the text that is printed.
 */
export function prose(text: string): Markup {
  return new Markup(esc(text).replace(/\b[A-Za-z]-[A-Za-z]+\b/g, '<span class="nb">$&</span>'));
}

/** Marks a string as trusted markup. Use only for text this build produced itself. */
export function raw(value: string): Markup {
  return new Markup(value);
}

/** Joins markup fragments with a separator (a newline by default). */
export function join(children: readonly Child[], separator = '\n'): Markup {
  return new Markup(children.map(render).filter(Boolean).join(separator));
}
