/**
 * A stateless Model Context Protocol server over Streamable HTTP, with no dependencies. It uses only
 * Request, Response, TextDecoder and atob, so it runs unchanged in a Worker and in Node (the tests).
 *
 * It serves both protocol eras on one endpoint, as the specification allows:
 *   modern  2026-07-28: no handshake. Every request carries its protocol version and capabilities in
 *           params._meta, and the server describes itself through server/discover.
 *   legacy  2025-03-26 to 2025-11-25: the initialize handshake and ping, served without sessions.
 * A request is modern if and only if its _meta envelope names a protocol version. The method name
 * does not decide it.
 *
 * Two kinds of failure are kept apart. A problem with the request itself (unknown method, unknown
 * tool, a malformed envelope) is a JSON-RPC error. A problem the caller can fix by calling the tool
 * again with other arguments is a normal result with isError: true and a plain sentence.
 *
 * Deliberate limits: no batches, no streaming, no sessions, no pagination, no subscriptions.
 */
import { violations, type JsonSchema } from './schema';

export const MODERN = '2026-07-28';
export const LEGACY = ['2025-11-25', '2025-06-18', '2025-03-26'];
export const SUPPORTED = [MODERN, ...LEGACY];
/** A meeting request with a long note is under 4 KB; nothing this server accepts needs more. */
export const MAX_BODY_BYTES = 16 * 1024;

const NS = 'io.modelcontextprotocol/';
/** Methods whose target must be repeated in the Mcp-Name header, and the parameter that names it. */
const NAMED: Record<string, string> = { 'tools/call': 'name', 'resources/read': 'uri', 'prompts/get': 'name' };
const BOTH = ['tools/list', 'tools/call', 'resources/list', 'resources/templates/list', 'resources/read'];
const MODERN_METHODS = new Set(['server/discover', ...BOTH]);
const LEGACY_METHODS = new Set(['initialize', 'ping', ...BOTH]);
const CORS_HEADERS = 'Content-Type, Accept, MCP-Protocol-Version, Mcp-Method, Mcp-Name, Mcp-Session-Id, Last-Event-ID';

type Json = Record<string, unknown>;

export interface ToolResult {
  content: { type: 'text'; text: string }[];
  /** Must be an object, and must match the tool's outputSchema when it declares one. */
  structuredContent?: Json;
  isError?: boolean;
}

export interface ToolAnnotations {
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

export interface McpTool<C> {
  name: string;
  title?: string;
  description: string;
  /** Sent to clients and enforced on every call: see schema.ts for what is checked. */
  inputSchema: JsonSchema;
  outputSchema?: JsonSchema;
  annotations?: ToolAnnotations;
  /** Receives arguments that already satisfy inputSchema. */
  run(args: Json, ctx: C): ToolResult | Promise<ToolResult>;
}

export interface McpResource {
  uri: string;
  name: string;
  title?: string;
  description?: string;
  mimeType: string;
  text(): string;
}

export interface McpConfig<C> {
  serverInfo: { name: string; title?: string; version: string };
  instructions?: string;
  tools: McpTool<C>[];
  resources: McpResource[];
  /** Called only when the request has an Origin header. Return false to answer 403. */
  allowOrigin(origin: string): boolean;
  /** How long a client may cache the lists and resources, in milliseconds. Modern era only. */
  ttlMs?: number;
}

class RpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
    readonly http = 200,
    readonly data?: unknown,
  ) {
    super(message);
  }
}

const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

/** A plain-text tool result. */
export function textResult(text: string, isError = false): ToolResult {
  return isError ? { content: [{ type: 'text', text }], isError: true } : { content: [{ type: 'text', text }] };
}

/** A structured tool result, with the same JSON as text for clients that only read `content`. */
export function jsonResult(data: Json): ToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }], structuredContent: data };
}

/** A header value that is not plain ASCII arrives as =?base64?...?= and is decoded before comparing. */
function decodeHeaderValue(value: string): string {
  const m = /^=\?base64\?(.*)\?=$/.exec(value);
  if (!m) return value;
  return new TextDecoder().decode(Uint8Array.from(atob(m[1] ?? ''), (c) => c.charCodeAt(0)));
}

/** The request body as text, or null when it is larger than the limit. Stops reading at the limit. */
async function readBody(req: Request, limit: number): Promise<string | null> {
  if (Number(req.headers.get('Content-Length') ?? 0) > limit) return null;
  if (!req.body) return '';
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

export function createMcp<C>(cfg: McpConfig<C>): (req: Request, ctx: C) => Promise<Response> {
  const capabilities = { tools: {}, resources: {} };
  const tools = cfg.tools.map(({ run: _run, ...def }) => def);
  const resources = cfg.resources.map(({ text: _text, ...def }) => def);

  async function dispatch(method: string, params: Json, ctx: C, modern: boolean): Promise<Json> {
    const cache = modern ? { ttlMs: cfg.ttlMs ?? 300_000, cacheScope: 'public' } : {};
    const instructions = cfg.instructions ? { instructions: cfg.instructions } : {};
    switch (method) {
      case 'server/discover':
        return { supportedVersions: SUPPORTED, capabilities, ...instructions, ...cache };
      case 'initialize': {
        const wanted = params.protocolVersion;
        const protocolVersion = typeof wanted === 'string' && LEGACY.includes(wanted) ? wanted : LEGACY[0];
        return { protocolVersion, capabilities, serverInfo: cfg.serverInfo, ...instructions };
      }
      case 'ping':
        return {};
      case 'tools/list':
        return { tools, ...cache };
      case 'resources/list':
        return { resources, ...cache };
      case 'resources/templates/list':
        return { resourceTemplates: [], ...cache };
      case 'resources/read': {
        const found = cfg.resources.find((r) => r.uri === params.uri);
        if (!found) throw new RpcError(modern ? -32602 : -32002, 'Resource not found', 200, { uri: params.uri });
        return { contents: [{ uri: found.uri, mimeType: found.mimeType, text: found.text() }], ...cache };
      }
      case 'tools/call': {
        const tool = cfg.tools.find((t) => t.name === params.name);
        if (!tool) throw new RpcError(-32602, `Unknown tool: ${String(params.name)}`);
        const args = params.arguments ?? {};
        if (!isObject(args)) throw new RpcError(-32602, 'Invalid params: arguments must be an object');
        const problems = violations(args, tool.inputSchema);
        if (problems.length) return { ...textResult(`The arguments are not valid: ${problems.join('; ')}.`, true) };
        try {
          return { ...(await tool.run(args, ctx)) };
        } catch {
          // Whatever was thrown stays on the server: it may name internals.
          return { ...textResult('The tool failed. Try again later.', true) };
        }
      }
    }
    throw new RpcError(-32601, `Method not found: ${method}`);
  }

  return async function handle(req: Request, ctx: C): Promise<Response> {
    const origin = req.headers.get('Origin');
    const cors: Record<string, string> =
      origin === null
        ? {}
        : {
            'Access-Control-Allow-Origin': origin,
            'Access-Control-Allow-Methods': 'POST, OPTIONS',
            'Access-Control-Allow-Headers': CORS_HEADERS,
            'Access-Control-Max-Age': '86400',
            Vary: 'Origin',
          };
    const reply = (status: number, id: unknown, body: Json, extra: Record<string, string> = {}) =>
      new Response(JSON.stringify({ jsonrpc: '2.0', ...(id === undefined ? {} : { id }), ...body }), {
        status,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...cors, ...extra },
      });
    const fail = (status: number, code: number, message: string, id?: unknown, data?: unknown, extra?: Record<string, string>) =>
      reply(status, id, { error: { code, message, ...(data === undefined ? {} : { data }) } }, extra);

    // A browser on another site must not be able to call request_meeting with its visitor's address.
    // Requests with no Origin header come from programs, not pages, and are let through.
    if (origin !== null && !cfg.allowOrigin(origin)) {
      return new Response(JSON.stringify({ jsonrpc: '2.0', error: { code: -32600, message: 'Forbidden: origin not allowed' } }), {
        status: 403,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
      });
    }
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (req.method !== 'POST') return fail(405, -32600, 'Method not allowed: use POST', undefined, undefined, { Allow: 'POST, OPTIONS' });
    if (!/^application\/json\s*(;|$)/i.test(req.headers.get('Content-Type') ?? '')) {
      return fail(415, -32600, 'Unsupported media type: Content-Type must be application/json');
    }
    const raw = await readBody(req, MAX_BODY_BYTES);
    if (raw === null) return fail(413, -32600, `Payload too large: the limit is ${MAX_BODY_BYTES} bytes`);
    let msg: unknown;
    try {
      msg = JSON.parse(raw);
    } catch {
      return fail(400, -32700, 'Parse error: invalid JSON');
    }
    // Batches (arrays) and posted responses are not accepted: this server never sends requests.
    if (!isObject(msg) || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
      return fail(400, -32600, 'Invalid Request: expected one JSON-RPC request or notification');
    }
    const hasId = 'id' in msg;
    if (hasId && typeof msg.id !== 'string' && typeof msg.id !== 'number') return fail(400, -32600, 'Invalid Request: bad id');
    const id = msg.id;
    const method = msg.method;
    const params = isObject(msg.params) ? msg.params : {};
    const meta = isObject(params._meta) ? params._meta : {};
    const claimed = meta[`${NS}protocolVersion`];
    const header = req.headers.get('MCP-Protocol-Version')?.trim() ?? null;
    const modern = claimed !== undefined;

    try {
      if (modern) {
        // The order is the specification's: envelope, header agreement, version, method, name headers.
        if (typeof claimed !== 'string' || !isObject(meta[`${NS}clientCapabilities`])) {
          throw new RpcError(-32602, 'Invalid params: malformed _meta envelope', 400);
        }
        if (header !== null && header !== claimed) throw new RpcError(-32020, 'Header mismatch: MCP-Protocol-Version', 400);
        if (claimed !== MODERN) {
          throw new RpcError(-32022, 'Unsupported protocol version', 400, { supported: SUPPORTED, requested: claimed });
        }
        if (hasId) {
          if (!MODERN_METHODS.has(method)) throw new RpcError(-32601, `Method not found: ${method}`, 404);
          if (header === null) throw new RpcError(-32020, 'Header mismatch: MCP-Protocol-Version is required', 400);
          if (req.headers.get('Mcp-Method')?.trim() !== method) throw new RpcError(-32020, 'Header mismatch: Mcp-Method', 400);
          const key = NAMED[method];
          const named = key ? params[key] : undefined;
          if (typeof named === 'string') {
            const nameHeader = req.headers.get('Mcp-Name');
            let decoded: string | null = null;
            try {
              decoded = nameHeader === null ? null : decodeHeaderValue(nameHeader.trim());
            } catch {
              /* invalid Base64 falls through to the mismatch below */
            }
            if (decoded !== named) throw new RpcError(-32020, 'Header mismatch: Mcp-Name', 400);
          }
        }
      } else if (header === MODERN) {
        if (hasId) throw new RpcError(-32602, `Invalid params: MCP-Protocol-Version names ${MODERN} but the _meta envelope is missing`, 400);
      } else if (header !== null && !LEGACY.includes(header)) {
        throw new RpcError(-32600, `Bad Request: unsupported MCP-Protocol-Version (supported: ${SUPPORTED.join(', ')})`, 400);
      } else if (hasId && !LEGACY_METHODS.has(method)) {
        throw new RpcError(-32601, `Method not found: ${method}`);
      }
      if (!hasId) return new Response(null, { status: 202, headers: cors }); // notifications: accepted, no body
      const result = await dispatch(method, params, ctx, modern);
      return reply(200, id, {
        result: modern ? { resultType: 'complete', ...result, _meta: { [`${NS}serverInfo`]: cfg.serverInfo } } : result,
      });
    } catch (e) {
      if (e instanceof RpcError) return fail(e.http, e.code, e.message, hasId ? id : undefined, e.data);
      return fail(500, -32603, 'Internal error', hasId ? id : undefined);
    }
  };
}
