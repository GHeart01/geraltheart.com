/**
 * /mcp, driven by the official Model Context Protocol client. The client's transport is given a
 * fetch function that calls the handler directly, so nothing listens on a port. The client is a
 * devDependency for this file only: the server itself has no dependencies, and this test is what
 * shows when a new protocol revision leaves it behind.
 *
 * Every answer is compared with content/site.ts, the file the pages are generated from.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { site } from '../content/site';
import { DIST } from '../scripts/build';
import { MODERN } from '../worker/mcp/server';
import { SERVER_VERSION, answers, createSiteMcp, type MeetingOutcome } from '../worker/mcp/tools';

interface FakeEnv {
  calls: { input: unknown; meta: { source: string; clientKey: string | null } }[];
  outcome: MeetingOutcome;
}

const handle = createSiteMcp<FakeEnv>(site, async (input, env, meta) => {
  env.calls.push({ input, meta });
  return env.outcome;
});

const ENDPOINT = new URL(`${site.origin}/mcp`);
const RESOURCE = `${site.origin}/index.md`;
const TOOL_NAMES = ['get_profile', 'list_projects', 'get_project', 'get_experience', 'get_resume', 'request_meeting'];

async function connect(options: Record<string, unknown> = {}, env: FakeEnv = { calls: [], outcome: { ok: true } }) {
  const seen: string[] = [];
  const fetchImpl = async (input: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> => {
    const request = new Request(input, init);
    const body = request.method === 'POST' ? ((await request.clone().json()) as { method?: string }) : null;
    const response = await handle(request, { env, clientKey: '198.51.100.4' });
    seen.push([request.method, body?.method, response.status].filter((x) => x !== undefined).join(' '));
    return response;
  };
  const client = new Client({ name: 'vitest', version: '0.0.0' }, options);
  await client.connect(new StreamableHTTPClientTransport(ENDPOINT, { fetch: fetchImpl }));
  return { client, seen, env };
}

type Text = { type: string; text: string };
const firstText = (result: { content?: unknown }): string => (result.content as Text[])[0]?.text ?? '';

const MODES: [string, Record<string, unknown>][] = [
  ['the legacy handshake (the client default)', {}],
  ['2026-07-28, negotiated', { versionNegotiation: { mode: 'auto' } }],
  ['2026-07-28, pinned', { versionNegotiation: { mode: { pin: MODERN } } }],
];

describe.each(MODES)('/mcp with the official client: %s', (_label, options) => {
  it('lists the tools with their schemas and annotations', async () => {
    const { client } = await connect(options);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(TOOL_NAMES);
    for (const tool of tools) {
      expect(tool.inputSchema.type).toBe('object');
      expect(tool.annotations?.readOnlyHint).toBe(tool.name !== 'request_meeting');
      expect(tool.annotations?.openWorldHint).toBe(tool.name === 'request_meeting');
    }
    const meeting = tools.find((t) => t.name === 'request_meeting');
    expect(meeting?.inputSchema.required).toEqual(['name', 'email', 'topic', 'lengthMinutes', 'timeZone', 'times']);
    await client.close();
  });

  it('get_profile matches content/site.ts', async () => {
    const { client } = await connect(options);
    const result = await client.callTool({ name: 'get_profile', arguments: {} });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toEqual(answers.profileData(site));
    expect(result.structuredContent).toMatchObject({
      name: site.profile.name,
      role: site.profile.role,
      location: site.profile.location.display,
      summary: site.profile.summary,
      email: site.profile.email,
    });
    expect(JSON.parse(firstText(result))).toEqual(result.structuredContent);
    await client.close();
  });

  it('list_projects and get_project match content/site.ts', async () => {
    const { client } = await connect(options);
    const list = await client.callTool({ name: 'list_projects', arguments: {} });
    expect(list.structuredContent).toEqual({ projects: site.projects.map(answers.projectSummary) });
    for (const project of site.projects) {
      const one = await client.callTool({ name: 'get_project', arguments: { slug: project.id } });
      expect(one.structuredContent).toEqual(answers.projectDetail(project));
      expect(one.structuredContent).toMatchObject({ name: project.name, summary: project.lead, details: project.how, stack: project.stack });
      expect(firstText(one)).toContain(project.links[0]!.href);
    }
    await client.close();
  });

  it('get_project answers an unknown slug with a tool error that lists the slugs', async () => {
    const { client } = await connect(options);
    const result = await client.callTool({ name: 'get_project', arguments: { slug: 'nothing' } });
    expect(result.isError).toBe(true);
    for (const project of site.projects) expect(firstText(result)).toContain(project.id);
    await client.close();
  });

  it('get_experience matches content/site.ts', async () => {
    const { client } = await connect(options);
    const result = await client.callTool({ name: 'get_experience', arguments: {} });
    expect(result.structuredContent).toEqual(answers.experienceData(site));
    const text = firstText(result);
    for (const role of site.roles) {
      expect(text).toContain(role.org);
      for (const point of role.points) expect(text).toContain(JSON.stringify(point));
    }
    for (const school of site.education) expect(text).toContain(school.school);
    await client.close();
  });

  it('get_resume and the profile resource are /index.md', async () => {
    const { client } = await connect(options);
    const markdown = readFileSync(join(DIST, 'index.md'), 'utf8');
    expect(firstText(await client.callTool({ name: 'get_resume', arguments: {} }))).toBe(markdown);
    const { resources } = await client.listResources();
    expect(resources.map((r) => r.uri)).toEqual([RESOURCE]);
    expect(resources[0]?.mimeType).toBe('text/markdown');
    const read = await client.readResource({ uri: RESOURCE });
    expect(read.contents).toEqual([{ uri: RESOURCE, mimeType: 'text/markdown', text: markdown }]);
    expect((await client.listResourceTemplates()).resourceTemplates).toEqual([]);
    await client.close();
  });

  it('request_meeting reaches the meeting code once, with the arguments as given', async () => {
    const { client, env } = await connect(options);
    const args = {
      name: 'A Visitor',
      email: site.profile.email,
      topic: site.meeting.topics[1],
      lengthMinutes: site.meeting.defaultLength,
      timeZone: 'Europe/Berlin',
      times: ['2030-03-04T10:00:00+01:00'],
    };
    const result = await client.callTool({ name: 'request_meeting', arguments: args });
    expect(result.isError).toBeFalsy();
    expect(firstText(result)).toContain('was sent');
    expect(env.calls).toEqual([{ input: args, meta: { source: 'mcp', clientKey: '198.51.100.4' } }]);
    await client.close();
  });

  it('request_meeting reports a refusal as a tool error and sends nothing for bad arguments', async () => {
    const limited = await connect(options, { calls: [], outcome: { ok: false, status: 429, error: 'rate_limited' } });
    const args = { name: 'A Visitor', email: site.profile.email, topic: site.meeting.topics[0], lengthMinutes: 30, timeZone: 'UTC', times: ['2030-03-04T10:00:00Z'] };
    const refused = await limited.client.callTool({ name: 'request_meeting', arguments: args });
    expect(refused.isError).toBe(true);
    expect(firstText(refused)).toContain('too many requests');
    await limited.client.close();

    const { client, env } = await connect(options);
    const bad = await client.callTool({ name: 'request_meeting', arguments: { ...args, times: [] } });
    expect(bad.isError).toBe(true);
    expect(env.calls).toEqual([]);
    await client.close();
  });

  it('reports an unknown tool and an unknown resource as protocol errors', async () => {
    const { client } = await connect(options);
    await expect(client.callTool({ name: 'delete_everything', arguments: {} })).rejects.toThrow(/Unknown tool/);
    await expect(client.readResource({ uri: `${site.origin}/nothing.md` })).rejects.toThrow(/not found/i);
    await client.close();
  });
});

describe('/mcp with the official client: what goes over the wire', () => {
  it('legacy: initialize, the initialized notification, then a refused GET stream, and no session', async () => {
    const { client, seen } = await connect();
    expect(client.getServerVersion()).toMatchObject({ name: 'geraltheart.com', version: SERVER_VERSION });
    expect(client.getInstructions()).toContain('request_meeting');
    await client.listTools();
    await client.close();
    expect(seen.slice(0, 2)).toEqual(['POST initialize 200', 'POST notifications/initialized 202']);
    expect(seen).toContain('GET 405');
    expect(seen).toContain('POST tools/list 200');
    expect(seen.some((line) => line.startsWith('DELETE'))).toBe(false);
  });

  it('2026-07-28: server/discover and then the request, with no handshake', async () => {
    const { client, seen } = await connect({ versionNegotiation: { mode: 'auto' } });
    await client.readResource({ uri: RESOURCE });
    await client.close();
    expect(seen).toEqual(['POST server/discover 200', 'POST resources/read 200']);
  });
});
