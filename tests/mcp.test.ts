/**
 * /mcp, request by request, in both protocol eras: the legacy handshake (2025-03-26 to 2025-11-25)
 * and the per-request envelope of 2026-07-28. The handler is called directly with Request objects,
 * so no server and no port are involved. tests/mcp-client.test.ts drives the same handler with the
 * official client.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { site } from '../content/site';
import { DIST } from '../scripts/build';
import { violations, type JsonSchema } from '../worker/mcp/schema';
import { LEGACY, MAX_BODY_BYTES, MODERN, SUPPORTED, createMcp, textResult } from '../worker/mcp/server';
import { SERVER_VERSION, answers, createSiteMcp, type MeetingOutcome, type ToolContext } from '../worker/mcp/tools';

const ENDPOINT = `${site.origin}/mcp`;
const NS = 'io.modelcontextprotocol/';
const RESOURCE = `${site.origin}/index.md`;
const TOOL_NAMES = ['get_profile', 'list_projects', 'get_project', 'get_experience', 'get_resume', 'request_meeting'];

interface FakeEnv {
  calls: { input: unknown; meta: { source: string; clientKey: string | null } }[];
  outcome: MeetingOutcome;
}

const newEnv = (outcome: MeetingOutcome = { ok: true }): FakeEnv => ({ calls: [], outcome });

const handle = createSiteMcp<FakeEnv>(site, async (input, env, meta) => {
  env.calls.push({ input, meta });
  return env.outcome;
});

const context = (env: FakeEnv = newEnv()): ToolContext<FakeEnv> => ({ env, clientKey: '203.0.113.7' });

type Body = {
  jsonrpc: string;
  id?: string | number;
  result?: Record<string, any>;
  error?: { code: number; message: string; data?: Record<string, any> };
};

interface Answer {
  status: number;
  headers: Headers;
  body: Body;
}

async function send(request: Request, env?: FakeEnv): Promise<Answer> {
  const response = await handle(request, context(env));
  const text = await response.text();
  return { status: response.status, headers: response.headers, body: text ? (JSON.parse(text) as Body) : ({} as Body) };
}

function post(message: unknown, headers: Record<string, string> = {}): Request {
  return new Request(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers },
    body: typeof message === 'string' ? message : JSON.stringify(message),
  });
}

/** A legacy request: no _meta envelope. */
function legacy(method: string, params?: Record<string, unknown>, headers: Record<string, string> = {}): Request {
  return post({ jsonrpc: '2.0', id: 1, method, ...(params ? { params } : {}) }, headers);
}

const ENVELOPE = { [`${NS}protocolVersion`]: MODERN, [`${NS}clientCapabilities`]: {}, [`${NS}clientInfo`]: { name: 'vitest', version: '0' } };

/** A modern request: the envelope in params._meta and the headers that must repeat it. */
function modern(method: string, params: Record<string, unknown> = {}, headers: Record<string, string | null> = {}): Request {
  const name = method === 'tools/call' ? params.name : method === 'resources/read' ? params.uri : undefined;
  const all: Record<string, string | null> = {
    'MCP-Protocol-Version': MODERN,
    'Mcp-Method': method,
    ...(typeof name === 'string' ? { 'Mcp-Name': name } : {}),
    ...headers,
  };
  const kept = Object.fromEntries(Object.entries(all).filter((e): e is [string, string] => e[1] !== null));
  return post({ jsonrpc: '2.0', id: 'a', method, params: { ...params, _meta: ENVELOPE } }, kept);
}

const meetingArgs = () => ({
  name: 'A Visitor',
  email: site.profile.email,
  topic: site.meeting.topics[0],
  lengthMinutes: site.meeting.lengths[0],
  timeZone: 'America/Chicago',
  times: ['2030-01-15T15:00:00-06:00', '2030-01-16T09:30:00-06:00'],
  note: 'About the Work page.',
});

describe('/mcp transport', () => {
  it('answers GET and DELETE with 405 and an Allow header', async () => {
    for (const method of ['GET', 'DELETE', 'PUT']) {
      const r = await send(new Request(ENDPOINT, { method }));
      expect(r.status, method).toBe(405);
      expect(r.headers.get('Allow')).toBe('POST, OPTIONS');
      expect(r.body.error?.code).toBe(-32600);
    }
  });

  it('accepts requests with no Origin header and sends no CORS headers', async () => {
    const r = await send(legacy('ping'));
    expect(r.status).toBe(200);
    expect(r.headers.get('Access-Control-Allow-Origin')).toBeNull();
    expect(r.headers.get('Cache-Control')).toBe('no-store');
    expect(r.headers.get('Content-Type')).toBe('application/json');
  });

  it("accepts the site's own origin and this machine, and echoes the origin", async () => {
    for (const origin of [site.origin, 'http://localhost:6274', 'http://127.0.0.1:8791', 'http://localhost', 'http://[::1]:3000']) {
      const r = await send(legacy('ping', undefined, { Origin: origin }));
      expect(r.status, origin).toBe(200);
      expect(r.headers.get('Access-Control-Allow-Origin')).toBe(origin);
      expect(r.headers.get('Vary')).toBe('Origin');
    }
  });

  it('refuses every other browser origin with 403, before anything runs', async () => {
    const origins = ['https://example.com', 'https://geraltheart.com.example.com', 'http://geraltheart.com', 'https://localhost:6274', 'http://localhost.example.com', 'null'];
    for (const origin of origins) {
      const env = newEnv();
      const call = modern('tools/call', { name: 'request_meeting', arguments: meetingArgs() }, { Origin: origin });
      const r = await send(call, env);
      expect(r.status, origin).toBe(403);
      expect(r.headers.get('Access-Control-Allow-Origin')).toBeNull();
      expect(env.calls).toEqual([]);
      const preflight = await send(new Request(ENDPOINT, { method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': 'POST' } }));
      expect(preflight.status, origin).toBe(403);
    }
  });

  it('answers a preflight from an allowed origin with the headers a client sends', async () => {
    const response = await handle(new Request(ENDPOINT, { method: 'OPTIONS', headers: { Origin: site.origin } }), context());
    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(site.origin);
    expect(response.headers.get('Access-Control-Allow-Methods')).toBe('POST, OPTIONS');
    const allowed = (response.headers.get('Access-Control-Allow-Headers') ?? '').toLowerCase();
    for (const header of ['content-type', 'accept', 'mcp-protocol-version', 'mcp-method', 'mcp-name']) expect(allowed).toContain(header);
  });

  it('requires a JSON content type', async () => {
    for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'application/jsonp']) {
      const r = await send(new Request(ENDPOINT, { method: 'POST', headers: { 'Content-Type': type }, body: '{"jsonrpc":"2.0","id":1,"method":"ping"}' }));
      expect(r.status, type).toBe(415);
    }
    const ok = await send(post({ jsonrpc: '2.0', id: 1, method: 'ping' }, { 'Content-Type': 'application/json; charset=utf-8' }));
    expect(ok.status).toBe(200);
  });

  it('refuses a body over the limit, whether or not its length is declared', async () => {
    const big = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping', params: { pad: 'x'.repeat(MAX_BODY_BYTES) } });
    expect((await send(post(big))).status).toBe(413);
    const declared = await send(post({ jsonrpc: '2.0', id: 1, method: 'ping' }, { 'Content-Length': String(MAX_BODY_BYTES + 1) }));
    expect(declared.status).toBe(413);
    const under = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping', params: { pad: 'x'.repeat(MAX_BODY_BYTES - 200) } });
    expect((await send(post(under))).status).toBe(200);
  });

  it('answers malformed messages with 400 and the JSON-RPC code', async () => {
    const cases: [string, number][] = [
      ['{not json', -32700],
      ['[{"jsonrpc":"2.0","id":1,"method":"ping"}]', -32600],
      ['{"jsonrpc":"1.0","id":1,"method":"ping"}', -32600],
      ['{"jsonrpc":"2.0","id":1}', -32600],
      ['{"jsonrpc":"2.0","id":1,"result":{}}', -32600],
      ['{"jsonrpc":"2.0","id":null,"method":"ping"}', -32600],
      ['{"jsonrpc":"2.0","id":{"a":1},"method":"ping"}', -32600],
      ['"ping"', -32600],
    ];
    for (const [body, code] of cases) {
      const r = await send(post(body));
      expect(r.status, body).toBe(400);
      expect(r.body.error?.code, body).toBe(code);
    }
  });

  it('issues no session id in either era', async () => {
    const init = await send(legacy('initialize', { protocolVersion: LEGACY[0], capabilities: {}, clientInfo: { name: 't', version: '0' } }));
    expect(init.headers.get('Mcp-Session-Id')).toBeNull();
    expect((await send(modern('server/discover'))).headers.get('Mcp-Session-Id')).toBeNull();
  });
});

describe('/mcp legacy era', () => {
  it('initialize answers with the requested version when it is served', async () => {
    for (const version of LEGACY) {
      const r = await send(legacy('initialize', { protocolVersion: version, capabilities: {}, clientInfo: { name: 't', version: '0' } }));
      expect(r.status).toBe(200);
      expect(r.body.id).toBe(1);
      expect(r.body.result).toEqual({
        protocolVersion: version,
        capabilities: { tools: {}, resources: {} },
        serverInfo: { name: 'geraltheart.com', title: site.profile.name, version: SERVER_VERSION },
        instructions: expect.stringContaining('request_meeting'),
      });
    }
  });

  it('initialize answers with its newest legacy version when asked for one it does not serve', async () => {
    for (const version of ['2024-11-05', '1999-01-01', MODERN]) {
      const r = await send(legacy('initialize', { protocolVersion: version, capabilities: {}, clientInfo: { name: 't', version: '0' } }));
      expect(r.body.result?.protocolVersion, version).toBe(LEGACY[0]);
    }
  });

  it('accepts notifications with 202 and no body', async () => {
    for (const method of ['notifications/initialized', 'notifications/cancelled', 'notifications/roots/list_changed']) {
      const response = await handle(post({ jsonrpc: '2.0', method }), context());
      expect(response.status, method).toBe(202);
      expect(await response.text()).toBe('');
    }
  });

  it('ping answers with an empty result', async () => {
    const r = await send(legacy('ping'));
    expect(r.body).toEqual({ jsonrpc: '2.0', id: 1, result: {} });
  });

  it('tools/list returns the six tools in a stable order, without modern fields', async () => {
    const r = await send(legacy('tools/list'));
    const again = await send(legacy('tools/list', undefined, { 'MCP-Protocol-Version': LEGACY[1]! }));
    expect(Object.keys(r.body.result ?? {})).toEqual(['tools']);
    expect(r.body.result?.tools.map((t: { name: string }) => t.name)).toEqual(TOOL_NAMES);
    expect(again.body.result).toEqual(r.body.result);
  });

  it('tools/call returns content and structuredContent, without resultType', async () => {
    const r = await send(legacy('tools/call', { name: 'get_profile', arguments: {} }));
    expect(r.status).toBe(200);
    expect(Object.keys(r.body.result ?? {}).sort()).toEqual(['content', 'structuredContent']);
    expect(r.body.result?.structuredContent).toEqual(answers.profileData(site));
  });

  it('tools/call treats missing arguments as none', async () => {
    const r = await send(legacy('tools/call', { name: 'list_projects' }));
    expect(r.body.result?.structuredContent.projects).toHaveLength(site.projects.length);
  });

  it('lists and reads the profile resource', async () => {
    const list = await send(legacy('resources/list'));
    expect(list.body.result).toEqual({
      resources: [{ uri: RESOURCE, name: 'profile', title: expect.any(String), description: expect.any(String), mimeType: 'text/markdown' }],
    });
    expect((await send(legacy('resources/templates/list'))).body.result).toEqual({ resourceTemplates: [] });
    const read = await send(legacy('resources/read', { uri: RESOURCE }));
    expect(read.body.result).toEqual({ contents: [{ uri: RESOURCE, mimeType: 'text/markdown', text: readFileSync(join(DIST, 'index.md'), 'utf8') }] });
  });

  it('answers an unknown resource with -32002 at HTTP 200', async () => {
    const r = await send(legacy('resources/read', { uri: `${site.origin}/nothing.md` }));
    expect(r.status).toBe(200);
    expect(r.body.error).toMatchObject({ code: -32002, data: { uri: `${site.origin}/nothing.md` } });
  });

  it('answers an unknown method with -32601 at HTTP 200', async () => {
    for (const method of ['prompts/list', 'server/discover', 'logging/setLevel', 'resources/subscribe', 'nothing']) {
      const r = await send(legacy(method));
      expect(r.status, method).toBe(200);
      expect(r.body.error?.code, method).toBe(-32601);
      expect(r.body.id).toBe(1);
    }
  });

  it('answers an unknown tool, or arguments that are not an object, with -32602 at HTTP 200', async () => {
    for (const params of [{ name: 'delete_everything', arguments: {} }, { arguments: {} }, { name: 'get_profile', arguments: [] }, { name: 'get_profile', arguments: 'x' }]) {
      const r = await send(legacy('tools/call', params));
      expect(r.status).toBe(200);
      expect(r.body.error?.code).toBe(-32602);
    }
  });

  it('accepts each legacy version in the header and refuses an unknown one with 400', async () => {
    for (const version of LEGACY) expect((await send(legacy('ping', undefined, { 'MCP-Protocol-Version': version }))).status).toBe(200);
    const r = await send(legacy('ping', undefined, { 'MCP-Protocol-Version': '2024-11-05' }));
    expect(r.status).toBe(400);
    expect(r.body.error?.message).toContain(LEGACY[0]);
  });
});

describe('/mcp modern era (2026-07-28)', () => {
  const serverInfo = { name: 'geraltheart.com', title: site.profile.name, version: SERVER_VERSION };

  it('server/discover describes the server, with cache hints', async () => {
    const r = await send(modern('server/discover'));
    expect(r.status).toBe(200);
    expect(r.body.id).toBe('a');
    expect(r.body.result).toEqual({
      resultType: 'complete',
      supportedVersions: SUPPORTED,
      capabilities: { tools: {}, resources: {} },
      instructions: expect.stringContaining('request_meeting'),
      ttlMs: expect.any(Number),
      cacheScope: 'public',
      _meta: { [`${NS}serverInfo`]: serverInfo },
    });
    expect(SUPPORTED[0]).toBe(MODERN);
    expect(Number.isInteger(r.body.result?.ttlMs) && r.body.result?.ttlMs >= 0).toBe(true);
  });

  it('every list and read carries resultType, ttlMs, cacheScope and serverInfo', async () => {
    const requests = [modern('tools/list'), modern('resources/list'), modern('resources/templates/list'), modern('resources/read', { uri: RESOURCE })];
    for (const request of requests) {
      const r = await send(request);
      expect(r.status).toBe(200);
      expect(r.body.result).toMatchObject({ resultType: 'complete', cacheScope: 'public', ttlMs: expect.any(Number), _meta: { [`${NS}serverInfo`]: serverInfo } });
    }
  });

  it('tools/list is the same list as in the legacy era', async () => {
    const m = await send(modern('tools/list'));
    const l = await send(legacy('tools/list'));
    expect(m.body.result?.tools).toEqual(l.body.result?.tools);
  });

  it('tools/call returns the result with resultType and no cache hints', async () => {
    const r = await send(modern('tools/call', { name: 'get_experience', arguments: {} }));
    expect(r.body.result?.resultType).toBe('complete');
    expect(r.body.result?.structuredContent).toEqual(answers.experienceData(site));
    expect(r.body.result).not.toHaveProperty('ttlMs');
  });

  it('resources/read returns /index.md, and accepts a Base64 Mcp-Name header', async () => {
    const text = readFileSync(join(DIST, 'index.md'), 'utf8');
    const plain = await send(modern('resources/read', { uri: RESOURCE }));
    expect(plain.body.result?.contents).toEqual([{ uri: RESOURCE, mimeType: 'text/markdown', text }]);
    const encoded = await send(modern('resources/read', { uri: RESOURCE }, { 'Mcp-Name': `=?base64?${btoa(RESOURCE)}?=` }));
    expect(encoded.body.result?.contents[0].text).toBe(text);
  });

  it('answers an unknown resource with -32602 and the uri, at HTTP 200', async () => {
    const uri = `${site.origin}/nothing.md`;
    const r = await send(modern('resources/read', { uri }));
    expect(r.status).toBe(200);
    expect(r.body.error).toMatchObject({ code: -32602, data: { uri } });
  });

  it('answers methods it does not serve with HTTP 404 and -32601', async () => {
    for (const method of ['initialize', 'ping', 'prompts/list', 'subscriptions/listen', 'nothing']) {
      const r = await send(modern(method));
      expect(r.status, method).toBe(404);
      expect(r.body.error?.code, method).toBe(-32601);
      expect(r.body.id).toBe('a');
    }
  });

  it('answers an unknown tool with -32602 at HTTP 200', async () => {
    const r = await send(modern('tools/call', { name: 'delete_everything', arguments: {} }));
    expect(r.status).toBe(200);
    expect(r.body.error?.code).toBe(-32602);
  });

  it('accepts a notification with 202', async () => {
    const request = post({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { _meta: ENVELOPE } }, { 'MCP-Protocol-Version': MODERN });
    expect((await handle(request, context())).status).toBe(202);
  });

  it('refuses a modern header with no envelope: 400, -32602', async () => {
    const r = await send(legacy('tools/list', undefined, { 'MCP-Protocol-Version': MODERN, 'Mcp-Method': 'tools/list' }));
    expect(r.status).toBe(400);
    expect(r.body.error?.code).toBe(-32602);
  });

  it('refuses a malformed envelope: 400, -32602', async () => {
    const envelopes = [
      { [`${NS}protocolVersion`]: MODERN },
      { [`${NS}protocolVersion`]: MODERN, [`${NS}clientCapabilities`]: 'none' },
      { [`${NS}protocolVersion`]: 20260728, [`${NS}clientCapabilities`]: {} },
    ];
    for (const _meta of envelopes) {
      const request = post({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: { _meta } }, { 'MCP-Protocol-Version': MODERN, 'Mcp-Method': 'tools/list' });
      const r = await send(request);
      expect(r.status).toBe(400);
      expect(r.body.error?.code).toBe(-32602);
    }
  });

  it('refuses headers that are missing or disagree with the body: 400, -32020', async () => {
    const cases: Request[] = [
      modern('tools/list', {}, { 'MCP-Protocol-Version': LEGACY[0]! }),
      modern('tools/list', {}, { 'MCP-Protocol-Version': null }),
      modern('tools/list', {}, { 'Mcp-Method': null }),
      modern('tools/list', {}, { 'Mcp-Method': 'resources/list' }),
      modern('tools/call', { name: 'get_profile', arguments: {} }, { 'Mcp-Name': null }),
      modern('tools/call', { name: 'get_profile', arguments: {} }, { 'Mcp-Name': 'request_meeting' }),
      modern('resources/read', { uri: RESOURCE }, { 'Mcp-Name': '=?base64?***?=' }),
      modern('resources/read', { uri: RESOURCE }, { 'Mcp-Name': `=?base64?${btoa('https://example.com/index.md')}?=` }),
    ];
    for (const [i, request] of cases.entries()) {
      const r = await send(request);
      expect(r.status, `case ${i}`).toBe(400);
      expect(r.body.error?.code, `case ${i}`).toBe(-32020);
    }
  });

  it('refuses a version it does not serve: 400, -32022, with the supported list', async () => {
    const _meta = { ...ENVELOPE, [`${NS}protocolVersion`]: '2027-01-01' };
    const request = post({ jsonrpc: '2.0', id: 3, method: 'tools/list', params: { _meta } }, { 'MCP-Protocol-Version': '2027-01-01', 'Mcp-Method': 'tools/list' });
    const r = await send(request);
    expect(r.status).toBe(400);
    expect(r.body.error).toMatchObject({ code: -32022, data: { supported: SUPPORTED, requested: '2027-01-01' } });
  });

  it('checks header agreement before version support, and version before method', async () => {
    const future = { ...ENVELOPE, [`${NS}protocolVersion`]: '2027-01-01' };
    const mismatch = await send(post({ jsonrpc: '2.0', id: 4, method: 'nothing', params: { _meta: future } }, { 'MCP-Protocol-Version': MODERN, 'Mcp-Method': 'nothing' }));
    expect(mismatch.body.error?.code).toBe(-32020);
    const version = await send(post({ jsonrpc: '2.0', id: 5, method: 'nothing', params: { _meta: future } }, { 'MCP-Protocol-Version': '2027-01-01', 'Mcp-Method': 'nothing' }));
    expect(version.body.error?.code).toBe(-32022);
    const method = await send(modern('nothing', {}, { 'Mcp-Method': 'something-else' }));
    expect(method.status).toBe(404);
  });
});

describe('/mcp tools', () => {
  const call = (name: string, args: unknown, env?: FakeEnv) => send(modern('tools/call', { name, arguments: args }), env);
  const textOf = (r: Answer): string => r.body.result?.content[0].text ?? '';

  it('marks the read tools read-only and closed-world, and request_meeting as neither', async () => {
    const tools: { name: string; annotations: Record<string, boolean>; inputSchema: JsonSchema; description: string; title: string }[] =
      (await send(modern('tools/list'))).body.result?.tools;
    for (const tool of tools) {
      expect(tool.name).toMatch(/^[A-Za-z0-9_.-]{1,128}$/);
      expect(tool.title.length).toBeGreaterThan(3);
      expect(tool.description.length).toBeGreaterThan(20);
      expect(tool.inputSchema.type).toBe('object');
      expect(tool.inputSchema.additionalProperties).toBe(false);
      if (tool.name === 'request_meeting') {
        expect(tool.annotations).toEqual({ readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true });
      } else {
        expect(tool.annotations).toEqual({ readOnlyHint: true, openWorldHint: false });
      }
    }
    expect(JSON.stringify(tools)).not.toMatch(/[\u2013\u2014]/);
  });

  it('get_profile answers from content/site.ts', async () => {
    const data = (await call('get_profile', {})).body.result?.structuredContent;
    const p = site.profile;
    expect(data).toMatchObject({ name: p.name, role: p.role, location: p.location.display, summary: p.summary, email: p.email, website: `${site.origin}/` });
    expect(data.profiles).toEqual([
      { label: p.github.label, url: p.github.href },
      { label: p.linkedin.label, url: p.linkedin.href },
    ]);
    expect(data.pages.map((x: { url: string }) => x.url)).toEqual(['work', 'experience', 'resume', 'contact'].map((id) => site.origin + site.pages[id as 'work'].path));
    expect(data.markdown).toBe(RESOURCE);
  });

  it('list_projects and get_project answer from content/site.ts', async () => {
    const list = (await call('list_projects', {})).body.result?.structuredContent;
    expect(list.projects.map((x: { slug: string }) => x.slug)).toEqual(site.projects.map((x) => x.id));
    for (const project of site.projects) {
      const summary = list.projects.find((x: { slug: string }) => x.slug === project.id);
      expect(summary).toEqual({ slug: project.id, name: project.name, summary: project.lead, stack: project.stack, ...(project.aside ? { note: project.aside } : {}) });
      const detail = (await call('get_project', { slug: project.id })).body.result?.structuredContent;
      expect(detail).toEqual({ ...summary, details: project.how, links: project.links.map((l) => ({ label: l.label, url: l.href })) });
    }
  });

  it('keeps the MakinoMCP disclaimer in every answer that describes the project', async () => {
    const line = 'Not made or endorsed by Makino.';
    expect(textOf(await call('list_projects', {}))).toContain(line);
    expect(textOf(await call('get_project', { slug: 'makinomcp' }))).toContain(line);
    expect(textOf(await call('get_resume', {}))).toContain(line);
  });

  it('get_experience answers from content/site.ts', async () => {
    const data = (await call('get_experience', {})).body.result?.structuredContent;
    expect(data.roles.map((r: { title: string }) => r.title)).toEqual(site.roles.map((r) => r.title));
    expect(data.roles.map((r: { highlights: string[] }) => r.highlights)).toEqual(site.roles.map((r) => r.points));
    expect(data.roles.map((r: { current: boolean }) => r.current)).toEqual(site.roles.map((r) => !r.end));
    expect(data.education.map((e: { school: string }) => e.school)).toEqual(site.education.map((e) => e.school));
    expect(data.skills).toEqual(site.skills.map((g) => ({ group: g.label, items: g.items })));
  });

  it('get_resume returns /index.md, byte for byte', async () => {
    const r = await call('get_resume', {});
    expect(textOf(r)).toBe(readFileSync(join(DIST, 'index.md'), 'utf8'));
    expect(r.body.result).not.toHaveProperty('isError');
  });

  it('returns structured content that satisfies each declared output schema, with the same JSON as text', async () => {
    const tools: { name: string; outputSchema?: JsonSchema }[] = (await send(modern('tools/list'))).body.result?.tools;
    const args: Record<string, unknown> = { get_project: { slug: site.projects[1]!.id } };
    let checked = 0;
    for (const tool of tools) {
      if (!tool.outputSchema) continue;
      const result = (await call(tool.name, args[tool.name] ?? {})).body.result;
      expect(violations(result?.structuredContent, tool.outputSchema, 'result'), tool.name).toEqual([]);
      expect(JSON.parse(result?.content[0].text)).toEqual(result?.structuredContent);
      checked++;
    }
    expect(checked).toBe(4);
  });

  it('answers arguments that break the schema with an isError result, not a protocol error', async () => {
    const cases: [string, unknown, string][] = [
      ['get_profile', { extra: 1 }, '"extra" is not a known field'],
      ['get_project', {}, '"slug" is required'],
      ['get_project', { slug: 'nothing' }, '"slug" must be one of'],
      ['get_project', { slug: 7 }, '"slug" must be a string'],
    ];
    for (const [name, args, sentence] of cases) {
      const r = await call(name, args);
      expect(r.status).toBe(200);
      expect(r.body.error).toBeUndefined();
      expect(r.body.result?.isError).toBe(true);
      expect(textOf(r)).toContain(sentence);
    }
  });

  it('request_meeting hands the arguments to the meeting code, marked as coming from MCP', async () => {
    const env = newEnv();
    const r = await call('request_meeting', meetingArgs(), env);
    expect(r.status).toBe(200);
    expect(r.body.result?.isError).toBeUndefined();
    expect(textOf(r)).toContain('was sent');
    expect(env.calls).toEqual([{ input: meetingArgs(), meta: { source: 'mcp', clientKey: '203.0.113.7' } }]);
  });

  it('request_meeting works in the legacy era too', async () => {
    const env = newEnv();
    const r = await send(legacy('tools/call', { name: 'request_meeting', arguments: meetingArgs() }), env);
    expect(textOf(r)).toContain('was sent');
    expect(env.calls).toHaveLength(1);
  });

  it('request_meeting accepts a request with no note and with one to three times', async () => {
    for (const count of [1, 2, 3]) {
      const env = newEnv();
      const { note: _note, ...args } = meetingArgs();
      const times = ['2030-01-15T15:00:00-06:00', '2030-01-16T15:00:00Z', '2030-01-17T15:00:00+01:00'].slice(0, count);
      expect((await call('request_meeting', { ...args, times }, env)).body.result?.isError).toBeUndefined();
      expect(env.calls).toHaveLength(1);
    }
  });

  it('request_meeting refuses arguments that break its schema, and sends nothing', async () => {
    const cases: [Record<string, unknown>, string][] = [
      [{ name: undefined }, '"name" is required'],
      [{ name: '' }, '"name" must not be empty'],
      [{ email: 42 }, '"email" must be a string'],
      [{ topic: 'Selling you something' }, '"topic" must be one of'],
      [{ lengthMinutes: 20 }, '"lengthMinutes" must be one of'],
      [{ lengthMinutes: '30' }, '"lengthMinutes" must be a whole number'],
      [{ times: [] }, '"times" must have at least 1 item'],
      [{ times: ['a', 'b', 'c', 'd'] }, '"times" must have at most 3 items'],
      [{ times: '2030-01-15T15:00:00Z' }, '"times" must be a list'],
      [{ times: [5] }, '"times"[0] must be a string'],
      [{ note: 'x'.repeat(2001) }, '"note" must have at most 2000 characters'],
      [{ website: 'https://example.com' }, '"website" is not a known field'],
    ];
    for (const [change, sentence] of cases) {
      const env = newEnv();
      const args = JSON.parse(JSON.stringify({ ...meetingArgs(), ...change })) as Record<string, unknown>;
      const r = await call('request_meeting', args, env);
      expect(r.body.result?.isError, sentence).toBe(true);
      expect(textOf(r)).toContain(sentence);
      expect(env.calls).toEqual([]);
    }
  });

  it('request_meeting reports each failure of the meeting code as an isError result', async () => {
    const outcomes: [MeetingOutcome, string][] = [
      [{ ok: false, status: 400, error: 'invalid', errors: [{ field: 'times', message: 'The first time is in the past.' }] }, 'times: The first time is in the past.'],
      [{ ok: false, status: 400, error: 'invalid' }, 'Check the arguments'],
      [{ ok: false, status: 429, error: 'rate_limited' }, 'too many requests'],
      [{ ok: false, status: 503, error: 'not_configured' }, site.profile.email],
      [{ ok: false, status: 502, error: 'send_failed' }, 'could not be delivered'],
    ];
    for (const [outcome, sentence] of outcomes) {
      const r = await call('request_meeting', meetingArgs(), newEnv(outcome));
      expect(r.status).toBe(200);
      expect(r.body.result?.isError).toBe(true);
      expect(textOf(r)).toContain(sentence);
      expect(textOf(r)).toContain('not sent');
    }
  });

  it('never passes on what a tool throws', async () => {
    const failing = createMcp<null>({
      serverInfo: { name: 'test', version: '0' },
      allowOrigin: () => false,
      resources: [],
      tools: [
        { name: 'boom', description: 'Throws.', inputSchema: { type: 'object', additionalProperties: false }, run: () => { throw new Error('secret detail'); } },
        { name: 'slow_boom', description: 'Rejects.', inputSchema: { type: 'object' }, run: async () => Promise.reject(new Error('secret detail')) },
        { name: 'fine', description: 'Works.', inputSchema: { type: 'object' }, run: () => textResult('ok') },
      ],
    });
    for (const name of ['boom', 'slow_boom']) {
      const response = await failing(legacy('tools/call', { name, arguments: {} }), null);
      const text = await response.text();
      expect(response.status).toBe(200);
      expect(text).not.toContain('secret');
      expect(JSON.parse(text).result).toEqual({ content: [{ type: 'text', text: 'The tool failed. Try again later.' }], isError: true });
    }
    const fine = await failing(legacy('tools/call', { name: 'fine', arguments: {} }), null);
    expect(((await fine.json()) as Body).result).toEqual({ content: [{ type: 'text', text: 'ok' }] });
  });
});

describe('argument checking (worker/mcp/schema.ts)', () => {
  const schema: JsonSchema = {
    type: 'object',
    properties: {
      word: { type: 'string', minLength: 2, maxLength: 4 },
      count: { type: 'integer', minimum: 1, maximum: 3 },
      ratio: { type: 'number' },
      flag: { type: 'boolean' },
      list: { type: 'array', minItems: 1, maxItems: 2, items: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'], additionalProperties: false } },
    },
    required: ['word'],
    additionalProperties: false,
  };

  it('accepts a value that fits', () => {
    expect(violations({ word: 'abc', count: 2, ratio: 0.5, flag: true, list: [{ id: 'x' }] }, schema)).toEqual([]);
    expect(violations({ word: 'ab', ratio: 2 }, schema)).toEqual([]);
  });

  it('names every problem in a plain sentence', () => {
    expect(violations({}, schema)).toEqual(['"word" is required']);
    expect(violations([], schema)).toEqual(['arguments must be an object']);
    expect(violations(null, schema)).toEqual(['arguments must be an object']);
    expect(violations({ word: 'a' }, schema)).toEqual(['"word" must have at least 2 characters']);
    expect(violations({ word: 'abcde' }, schema)).toEqual(['"word" must have at most 4 characters']);
    expect(violations({ word: 'ab', count: 1.5 }, schema)).toEqual(['"count" must be a whole number']);
    expect(violations({ word: 'ab', count: 0 }, schema)).toEqual(['"count" must be at least 1']);
    expect(violations({ word: 'ab', count: 4 }, schema)).toEqual(['"count" must be at most 3']);
    expect(violations({ word: 'ab', flag: 'yes' }, schema)).toEqual(['"flag" must be true or false']);
    expect(violations({ word: 'ab', list: [] }, schema)).toEqual(['"list" must have at least 1 item']);
    expect(violations({ word: 'ab', list: [{ id: 'x' }, { id: 1 }, {}] }, schema)).toEqual([
      '"list" must have at most 2 items',
      '"list"[1].id must be a string',
      '"list"[2].id is required',
    ]);
    expect(violations({ word: 'ab', other: 1, another: 2 }, schema)).toEqual(['"other" is not a known field', '"another" is not a known field']);
  });

  it('counts characters, not UTF-16 units, and is not fooled by inherited property names', () => {
    expect(violations({ word: '\u{1F600}\u{1F600}\u{1F600}\u{1F600}' }, schema)).toEqual([]);
    expect(violations(JSON.parse('{"word":"ab","__proto__":1,"constructor":2}'), schema)).toEqual([
      '"__proto__" is not a known field',
      '"constructor" is not a known field',
    ]);
  });
});
