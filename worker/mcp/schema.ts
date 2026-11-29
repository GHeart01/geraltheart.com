/**
 * Checks a value against the small part of JSON Schema that the tool definitions in tools.ts use:
 * type, properties, required, additionalProperties: false, enum, items, minItems, maxItems,
 * minLength, maxLength, minimum and maximum. Anything else in a schema ("description", "format",
 * "title") is documentation for the client and is not enforced here.
 *
 * The same schema object is sent to clients in tools/list and enforced on tools/call, so what a
 * client is told and what the server accepts cannot drift apart.
 */
export type JsonSchema = {
  type?: 'object' | 'array' | 'string' | 'integer' | 'number' | 'boolean';
  description?: string;
  title?: string;
  format?: string;
  properties?: Record<string, JsonSchema>;
  required?: readonly string[];
  additionalProperties?: boolean;
  enum?: readonly (string | number)[];
  items?: JsonSchema;
  minItems?: number;
  maxItems?: number;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
};

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function typeOf(v: unknown): string {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  if (typeof v === 'number' && Number.isInteger(v)) return 'integer';
  return typeof v;
}

const NOUN = {
  object: 'an object',
  array: 'a list',
  string: 'a string',
  integer: 'a whole number',
  number: 'a number',
  boolean: 'true or false',
} as const;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Every way `value` breaks `schema`, as plain sentences. An empty list means the value is valid. */
export function violations(value: unknown, schema: JsonSchema, at = 'arguments'): string[] {
  const out: string[] = [];
  const actual = typeOf(value);

  if (schema.type) {
    const ok = schema.type === actual || (schema.type === 'number' && actual === 'integer');
    if (!ok) return [`${at} must be ${NOUN[schema.type]}`];
  }
  if (schema.enum && !schema.enum.includes(value as string | number)) {
    out.push(`${at} must be one of: ${schema.enum.map((v) => JSON.stringify(v)).join(', ')}`);
  }

  if (typeof value === 'string') {
    const length = [...value].length;
    if (schema.minLength !== undefined && length < schema.minLength) {
      out.push(schema.minLength === 1 ? `${at} must not be empty` : `${at} must have at least ${plural(schema.minLength, 'character')}`);
    }
    if (schema.maxLength !== undefined && length > schema.maxLength) out.push(`${at} must have at most ${plural(schema.maxLength, 'character')}`);
  }

  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) out.push(`${at} must be at least ${schema.minimum}`);
    if (schema.maximum !== undefined && value > schema.maximum) out.push(`${at} must be at most ${schema.maximum}`);
  }

  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) out.push(`${at} must have at least ${plural(schema.minItems, 'item')}`);
    if (schema.maxItems !== undefined && value.length > schema.maxItems) out.push(`${at} must have at most ${plural(schema.maxItems, 'item')}`);
    if (schema.items) value.forEach((item, i) => out.push(...violations(item, schema.items ?? {}, `${at}[${i}]`)));
  }

  if (isObject(value)) {
    const inside = (key: string) => (at === 'arguments' ? `"${key}"` : `${at}.${key}`);
    const properties = schema.properties ?? {};
    for (const key of schema.required ?? []) {
      if (!Object.hasOwn(value, key)) out.push(`${inside(key)} is required`);
    }
    for (const [key, item] of Object.entries(value)) {
      const rule = Object.hasOwn(properties, key) ? properties[key] : undefined;
      if (rule) out.push(...violations(item, rule, inside(key)));
      else if (schema.additionalProperties === false) out.push(`${inside(key)} is not a known field`);
    }
  }
  return out;
}
