/**
 * What the site offers to programs rather than to people: where the MCP server and the meeting API
 * are and what they take. /index.md and /llms.txt both print these lines, so they say the same thing.
 *
 * The tool names and protocol versions are written out here, not imported from the Worker, so that
 * the templates do not depend on the server. tests/ai.test.ts fails if they stop matching what
 * /mcp answers.
 */
import type { Site } from '../../../content/types';
import { LIMITS } from '../../../shared/meeting';

export const MCP_PATH = '/mcp';
export const MEETING_API_PATH = '/api/meeting';

/** The newest protocol revision of each era the server speaks. */
export const MCP_PROTOCOLS = ['2026-07-28', '2025-11-25'] as const;

export const MCP_READ_TOOLS = ['get_profile', 'list_projects', 'get_project', 'get_experience', 'get_resume'] as const;
export const MCP_MEETING_TOOL = 'request_meeting';

export interface AgentAddresses {
  mcp: string;
  meetingApi: string;
  markdown: string;
  llms: string;
  resume: string;
  contact: string;
}

export function agentAddresses(s: Site): AgentAddresses {
  return {
    mcp: s.origin + MCP_PATH,
    meetingApi: s.origin + MEETING_API_PATH,
    markdown: `${s.origin}/index.md`,
    llms: `${s.origin}/llms.txt`,
    resume: s.origin + s.pages.resume.path,
    contact: s.origin + s.pages.contact.path,
  };
}

const code = (text: string) => `\`${text}\``;

/** "a, b and c" */
function list(items: readonly string[], last = 'and'): string {
  return items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} ${last} ${items[items.length - 1]}`;
}

/** One sentence each: the server, and what its tools do. */
export function mcpSentences(s: Site): string[] {
  const a = agentAddresses(s);
  return [
    `An MCP server is available at ${a.mcp} (Streamable HTTP, POST only, no authentication; protocol ${MCP_PROTOCOLS[0]}, and ${MCP_PROTOCOLS[1]} for older clients).`,
    `Its tools ${list(MCP_READ_TOOLS.map(code))} return the profile, the projects and the experience from the same source as the pages, and ${code(MCP_MEETING_TOOL)} sends a meeting request to ${s.profile.name} by email.`,
  ];
}

/** The fields of a meeting request, as the API and the request_meeting tool take them. */
export function meetingApiSentences(s: Site): string[] {
  const a = agentAddresses(s);
  const m = s.meeting;
  return [
    `Meeting requests can also be sent with ${code(`POST ${a.meetingApi}`)} and a JSON body: ${code('name')}, ${code('email')}, ${code('topic')} (one of: ${m.topics.join('; ')}), ` +
      `${code('lengthMinutes')} (${list(m.lengths.map(String), 'or')}), ${code('timeZone')} (an IANA name such as America/Chicago), ` +
      `${code('times')} (1 to ${LIMITS.times} start times within the next ${LIMITS.daysAhead} days, each an ISO 8601 instant with an offset such as 2027-01-12T15:00:00-06:00) and an optional ${code('note')}.`,
    `The request is emailed to ${s.profile.name}, who replies to the address given to confirm a time. Send one only when the person you are acting for has asked for a meeting.`,
  ];
}
