/**
 * What a program finds before it connects to /mcp: the MCP Server Card, the domain's AI Catalog,
 * and the short document a GET of /mcp returns. All are generated from content/site.ts and served
 * by the Worker (worker/discovery.ts), which sets their media types and headers.
 *
 * Server Card: SEP-2127 (Final), wire format in modelcontextprotocol/ext-server-card, schema v1.
 *   Required: $schema, name (reverse-DNS, one "/"), version, description (at most 100 characters).
 *   The card deliberately lists no tools, capabilities or credentials: a client learns those from
 *   the server itself. Served at /mcp/server-card (the recommended place) and, for clients written
 *   for the earlier draft, at /.well-known/mcp/server-card.json.
 * AI Catalog: Agent-Card/ai-catalog, v0.9 (release candidate for 1.0), at /.well-known/ai-catalog.json.
 *   It holds one entry that links to the card.
 *
 * Like markdown.ts this is bundled into the Worker, so it imports nothing but content and agents.ts.
 * tests/discovery.test.ts checks the card's limits, and that its versions match what /mcp serves.
 */
import { site as defaultSite } from '../../../content/site';
import type { Site } from '../../../content/types';
import { MCP_ALL_PROTOCOLS, MCP_MEETING_TOOL, MCP_READ_TOOLS, MCP_SERVER_VERSION, agentAddresses } from './agents';

export const SERVER_CARD_SCHEMA = 'https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json';
export const SERVER_CARD_TYPE = 'application/mcp-server-card+json';
export const AI_CATALOG_TYPE = 'application/ai-catalog+json';
export const AI_CATALOG_SPEC_VERSION = '0.9';

/** "geraltheart.com" becomes "com.geraltheart", the namespace the card and the MCP Registry use. */
export function reverseDns(s: Site): string {
  return new URL(s.origin).hostname.split('.').reverse().join('.');
}

export function serverCard(s: Site = defaultSite): Record<string, unknown> {
  const a = agentAddresses(s);
  return {
    $schema: SERVER_CARD_SCHEMA,
    name: `${reverseDns(s)}/profile`,
    version: MCP_SERVER_VERSION,
    title: s.profile.name,
    description: `Profile, projects and experience of ${s.profile.name}, and meeting requests by email.`,
    websiteUrl: `${s.origin}/`,
    icons: [{ src: `${s.origin}/favicon.svg`, mimeType: 'image/svg+xml', sizes: ['any'] }],
    remotes: [{ type: 'streamable-http', url: a.mcp, supportedProtocolVersions: [...MCP_ALL_PROTOCOLS] }],
  };
}

export function aiCatalog(s: Site = defaultSite): Record<string, unknown> {
  const a = agentAddresses(s);
  const host = new URL(s.origin).hostname;
  return {
    specVersion: AI_CATALOG_SPEC_VERSION,
    entries: [
      {
        identifier: `urn:air:${host}:profile:mcp`,
        type: SERVER_CARD_TYPE,
        url: a.serverCard,
        displayName: s.profile.name,
        description: serverCard(s).description as string,
        version: MCP_SERVER_VERSION,
      },
    ],
  };
}

/** The document a plain GET of /mcp returns, as blocks both the markdown and the HTML form are made from. */
export interface McpInfo {
  title: string;
  paragraphs: string[];
  example: string;
  links: { label: string; href: string }[];
}

export function mcpInfo(s: Site = defaultSite): McpInfo {
  const a = agentAddresses(s);
  const tools = [...MCP_READ_TOOLS, MCP_MEETING_TOOL].map((t) => `\`${t}\``).join(', ');
  return {
    title: `${s.profile.name}: MCP server`,
    paragraphs: [
      `This address is a Model Context Protocol server for the site of ${s.profile.name}. It speaks Streamable HTTP and needs no authentication. Calls go by POST; a plain GET, like this one, returns this description. Add ${a.mcp} to an MCP client as a remote (HTTP) server.`,
      `Tools: ${tools}. The first five read the profile, the projects and the experience; \`${MCP_MEETING_TOOL}\` emails a meeting request, and should be called only when the person you act for has asked for a meeting.`,
      `Protocol versions: ${MCP_ALL_PROTOCOLS.join(', ')}.`,
      'An example call, listing the tools:',
    ],
    example: `curl -s -X POST ${a.mcp} -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'`,
    links: [
      { label: 'MCP Server Card', href: a.serverCard },
      { label: 'AI Catalog', href: a.aiCatalog },
      { label: 'Full profile as markdown', href: a.markdown },
      { label: 'llms.txt', href: a.llms },
      { label: 'Website', href: `${s.origin}/` },
    ],
  };
}

export function mcpInfoMarkdown(s: Site = defaultSite): string {
  const info = mcpInfo(s);
  return [
    `# ${info.title}`,
    '',
    ...info.paragraphs.flatMap((p) => [p, '']),
    '```sh',
    info.example,
    '```',
    '',
    ...info.links.map((l) => `- [${l.label}](${l.href})`),
    '',
  ].join('\n');
}
