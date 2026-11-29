/**
 * WebMCP: offers the meeting form to an agent in the browser as one tool, request_meeting.
 *
 * Progressive enhancement only. WebMCP is a draft that so far exists in Chrome behind an origin
 * trial or a flag, so boot.ts imports this file only when the API exists and the page has the form:
 * everywhere else it is never downloaded. The API is document.modelContext; the first builds of the
 * origin trial named it navigator.modelContext, which is used only where the newer name is missing. There is no polyfill, and the form carries
 * no declarative tool attributes, because those expose every named control as a parameter, the
 * hidden honeypot field included. Here the parameters are listed by hand, so the tool has exactly
 * the fields a visitor can see.
 *
 * The tool does what a visitor does: it fills the fields and submits the form, so the request goes
 * through the same checks and the same code as a press of the Send button (form.ts), and the answer
 * it returns is the sentence the page shows. It depends on the page only through its markup: the
 * form (#request), the names of its fields, and the status line (#sent).
 */
type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

interface ModelContext {
  registerTool(tool: object, options?: { signal?: AbortSignal }): Promise<void> | void;
  waitForToolsUntil?(promise: Promise<unknown>): void;
}

/** The fields a visitor can see, in page order. The honeypot is not among them. */
const PARAMS: Record<string, string> = {
  name: 'Full name of the person asking for the meeting.',
  email: 'Their email address. The reply goes here.',
  topic: 'What the meeting is about.',
  length: 'Length of the meeting in minutes.',
  date1: 'Date of the first proposed time, as YYYY-MM-DD.',
  time1: 'Start of the first proposed time, as 24-hour HH:MM in the time zone the page names.',
  date2: 'Date of a second proposed time, as YYYY-MM-DD. Optional.',
  time2: 'Start of the second proposed time. Give it together with date2.',
  date3: 'Date of a third proposed time, as YYYY-MM-DD. Optional.',
  time3: 'Start of the third proposed time. Give it together with date3.',
  note: 'Optional context for the meeting.',
};

const WAIT_MS = 30_000;

const isControl = (el: unknown): el is Control =>
  el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement;

const choices = (el: Control): string[] => (el instanceof HTMLSelectElement ? [...el.options].map((o) => o.value).filter(Boolean) : []);

/** Resolves when the status line holds an outcome: some text other than the "sending" notice. */
function outcome(status: HTMLElement, busy: string | undefined, signal?: AbortSignal): Promise<string> {
  const read = () => {
    const text = (status.textContent ?? '').trim();
    return text && text !== busy ? text : '';
  };
  return new Promise((resolve) => {
    const finish = () => {
      observer.disconnect();
      clearTimeout(timer);
      resolve(read());
    };
    const observer = new MutationObserver(() => {
      if (read()) finish();
    });
    const timer = setTimeout(finish, WAIT_MS);
    if (read()) return finish();
    observer.observe(status, { childList: true, characterData: true, subtree: true });
    signal?.addEventListener('abort', finish, { once: true });
  });
}

/** Registers the tool. Returns a controller whose abort() removes it, or null where nothing was registered. */
export function initWebMcp(): AbortController | null {
  const mc =
    (document as Document & { modelContext?: ModelContext }).modelContext ??
    (navigator as Navigator & { modelContext?: ModelContext }).modelContext;
  const found = document.querySelector<HTMLFormElement>('#request');
  const line = document.getElementById('sent');
  if (!mc || typeof mc.registerTool !== 'function' || !found || !line) return null;
  const form: HTMLFormElement = found;
  const status: HTMLElement = line;

  const control = (field: string): Control | null => {
    const el = form.elements.namedItem(field);
    return isControl(el) ? el : null;
  };

  const properties: Record<string, { type: 'string'; description: string; enum?: string[] }> = {};
  const required: string[] = [];
  for (const [field, description] of Object.entries(PARAMS)) {
    const el = control(field);
    if (!el) continue;
    const options = choices(el);
    properties[field] = { type: 'string', description, ...(options.length ? { enum: options } : {}) };
    if (el.required) required.push(field);
  }

  async function execute(input: Record<string, unknown> | null | undefined, options?: { signal?: AbortSignal }): Promise<string> {
    for (const field of Object.keys(properties)) {
      const value = input?.[field];
      const el = control(field);
      if (!el || value === undefined || value === null) continue;
      const text = String(value);
      const before = el.value;
      el.value = text;
      if (el.value !== text.trim() && el.value !== text) {
        // A select or a date field that cannot hold the value is left as it was, not left empty.
        el.value = before;
        const allowed = choices(el);
        return `Nothing was sent. "${field}" cannot be ${JSON.stringify(text)}.${allowed.length ? ` Use one of: ${allowed.join(', ')}.` : ''}`;
      }
      const row = el.closest<HTMLElement>('.time');
      if (row) row.hidden = false;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
    const add = document.getElementById('add-time');
    if (add && !form.querySelector('.time[hidden]')) add.hidden = true;

    // The same path as the Send button: the form's own submit handler checks and sends.
    status.textContent = '';
    form.requestSubmit();
    const said = await outcome(status, form.dataset.sending, options?.signal);
    if (!said) return 'The form was submitted, but the page has not shown a result yet. Ask the visitor to look at the page.';
    const problems = [...form.querySelectorAll<HTMLElement>('[aria-invalid]')].map((el) => {
      const note = document.getElementById(el.getAttribute('aria-describedby') ?? '')?.textContent ?? '';
      return `"${el.getAttribute('name')}": ${note}`;
    });
    return [said, ...problems].join(' ');
  }

  const controller = new AbortController();
  const registered = Promise.resolve()
    .then(() =>
      mc.registerTool(
        {
          name: 'request_meeting',
          title: 'Request a meeting',
          description:
            'Fills in the meeting request form on this page and sends it, as pressing its Send button does. ' +
            'This emails the request to the site owner, who replies to the address given. ' +
            'Use it only when the visitor has asked for a meeting. Fields left out keep what the form already holds.',
          inputSchema: { type: 'object', properties, required, additionalProperties: false },
          annotations: { readOnlyHint: false, consequentialHint: true },
          execute,
        },
        { signal: controller.signal },
      ),
    )
    // A browser whose version of the draft refuses this definition simply has no tool.
    .catch(() => {});
  mc.waitForToolsUntil?.(registered);
  return controller;
}
