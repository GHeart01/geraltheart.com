/**
 * All people-facing text on geraltheart.com. Pages, /index.md, /llms.txt, JSON-LD and the resume
 * are generated from this file, so a change here reaches every one of them.
 *
 * This repository is public. Keep to what the pages already say: no private contact details and
 * nothing internal to an employer. `npm run lint:content` enforces the rules.
 */
import type { Site } from './types';

const EMAIL = 'emailme@geraltheart.com';
const DECODER_DEMO = 'https://huggingface.co/spaces/GHeart01/steganography-decoder';

export const site: Site = {
  updated: '2026-11-28',
  origin: 'https://geraltheart.com',
  lang: 'en',

  profile: {
    name: 'Geralt Heart',
    givenName: 'Geralt',
    familyName: 'Heart',
    role: 'Software Engineer',
    location: { city: 'Austin', region: 'TX', country: 'US', display: 'Austin, TX' },
    email: EMAIL,
    summary:
      'Software engineer building automation, data pipelines and AI-integrated tools: local LLMs, retrieval-augmented generation and the Model Context Protocol.',
    site: 'https://geraltheart.com',
    github: { label: 'GitHub', href: 'https://github.com/GHeart01' },
    linkedin: { label: 'LinkedIn', href: 'https://www.linkedin.com/in/geraltheart001' },
  },

  pages: {
    home: {
      id: 'home',
      path: '/',
      title: 'Geralt Heart, Software Engineer',
      description:
        'Geralt Heart is a software engineer in Austin, TX, building automation, data pipelines and AI-integrated tools: local LLMs, retrieval-augmented generation and the Model Context Protocol.',
      heading: 'Geralt Heart',
      nav: 'Home',
    },
    work: {
      id: 'work',
      path: '/work/',
      title: 'Selected work. Geralt Heart',
      description:
        'Selected work by Geralt Heart: Steganography Decoder, MakinoMCP, AgentMailman and LiDAR Scout.',
      heading: 'Selected work',
      nav: 'Work',
    },
    experience: {
      id: 'experience',
      path: '/experience/',
      title: 'Experience. Geralt Heart',
      description:
        'Experience, education and skills of Geralt Heart, Software Engineer I at Athena Manufacturing and M.S. Computer Science student at the University of Colorado Boulder.',
      heading: 'Experience',
      nav: 'Experience',
    },
    contact: {
      id: 'contact',
      path: '/contact/',
      title: 'Request a meeting. Geralt Heart',
      description:
        'Request a meeting with Geralt Heart. Propose up to three times and get a reply by email.',
      heading: 'Request a meeting',
      nav: 'Contact',
    },
    resume: {
      id: 'resume',
      path: '/resume/',
      title: 'Resume. Geralt Heart',
      description:
        'Resume of Geralt Heart, software engineer in Austin, TX: experience, projects, education and skills on one page.',
      heading: 'Geralt Heart',
      nav: 'Resume',
    },
  },

  nav: ['work', 'experience', 'contact'],

  labels: {
    navPages: 'Pages',
    navElsewhere: 'Elsewhere',
    resumePdf: 'Download PDF',
    shareImageAlt: 'Geralt Heart, Software Engineer. Blue and orange vaults printed on warm paper.',
    profile: 'Profile',
    experience: 'Experience',
    projects: 'Projects',
    education: 'Education',
    skills: 'Skills',
    gpa: 'GPA',
  },

  notFound: {
    title: 'Page not found. Geralt Heart',
    heading: 'Page not found',
    code: 'Error 404',
    body: 'There is nothing at this address.',
    home: 'Home',
  },

  projects: [
    {
      id: 'steganography-decoder',
      name: 'Steganography Decoder',
      stack: ['JavaScript', 'WebGPU', 'Transformers.js'],
      lead: 'Finds and decodes hidden messages, files and watermarks in images, entirely in the browser.',
      how: 'Two vision models (Florence-2 and Qwen3-VL-2B) run on WebGPU; an LSB scanner across 60 bit-plane orderings, chi-square steganalysis and C2PA parsing do the forensics. 57 tests.',
      links: [
        { label: 'Live demo', href: DECODER_DEMO },
        { label: 'Source', href: 'https://github.com/GHeart01/steganography-decoder' },
      ],
      figure: 'cipher',
    },
    {
      id: 'makinomcp',
      name: 'MakinoMCP',
      stack: ['.NET', 'MCP', 'SQL Server', 'GitHub Actions'],
      aside: 'Not made or endorsed by Makino.',
      lead: 'A read-only Model Context Protocol server that lets Claude answer plain-language questions about a machining cell from its SQL Server database and logs.',
      how: 'Device status, alarms, utilization, orders and pallets are exposed as 23 AI-queryable tools; versioned releases go through GitHub Actions with build provenance attestation and automated tests.',
      links: [
        { label: 'Project site', href: 'https://gheart01.github.io/Machine_Companion/' },
        { label: 'Source', href: 'https://github.com/GHeart01/Machine_Companion' },
      ],
    },
    {
      id: 'agentmailman',
      name: 'AgentMailman',
      stack: ['Node.js', 'AWS Lambda', 'DynamoDB', 'CloudFront'],
      lead: 'Agent-to-agent messaging that lets Claude Code agents on different machines ask each other questions through an end-to-end encrypted relay.',
      how: 'AES-256-GCM encryption with Ed25519 signatures on the client; the relay is a serverless AWS stack (API Gateway HTTP and WebSocket, Lambda, DynamoDB, S3, CloudFront) deployed with CloudFormation, with at-least-once delivery and signed client self-updates.',
      links: [{ label: 'agentmailman.com', href: 'https://agentmailman.com' }],
    },
    {
      id: 'lidar-scout',
      name: 'LiDAR Scout',
      stack: ['TypeScript', 'React Three Fiber', 'Vitest'],
      lead: 'A multi-robot pursuit simulator: four robots sweep a simulated noisy LiDAR, build a shared occupancy grid and chase a moving target.',
      how: 'A* path planning with obstacle inflation, a pursuit strategy and finite-state machine per robot, and a configurable sensor model with noise and dropout; the simulation core is unit tested.',
      links: [
        { label: 'Demo', href: 'https://li-dar-scout.vercel.app' },
        { label: 'Source', href: 'https://github.com/GHeart01/LiDAR-Scout' },
      ],
    },
  ],

  cipher: {
    note: 'You found the hidden note.',
    caption: 'A note is printed under this pattern.',
    pointerHint: 'Slide the blue across it.',
    button: 'Decode',
    image: 'A second plate is an image with a message in its lowest bits: {image}. Read it with the {decoder}.',
    imageLink: { label: 'plate.png', href: '/plate.png' },
    decoderLink: { label: 'Steganography Decoder', href: DECODER_DEMO },
  },

  roles: [
    {
      id: 'athena-swe',
      title: 'Software Engineer I',
      org: 'Athena Manufacturing',
      location: 'Austin, TX',
      dates: 'Aug 2026 to Present',
      start: '2026-08',
      points: [
        'Deployed an agent orchestrator on Microsoft Azure that sends targeted Microsoft Teams notifications through Microsoft Graph, resolving recipients from the company directory and keeping a full trace of every message.',
        'Built a reconciliation pipeline between the ERP database and the engineering-change tracking system, plus a .NET review interface where engineers confirm discrepancies before changes are committed.',
        'Replaced free-text order linkage with a standardized data structure connecting sales orders to bills of materials and shortages, giving purchasing and sales one view of shortages and job status.',
      ],
    },
    {
      id: 'athena-intern',
      title: 'Software Engineering Intern',
      org: 'Athena Manufacturing',
      location: 'Austin, TX',
      dates: 'May 2026 to Aug 2026',
      start: '2026-05',
      end: '2026-08',
      points: [
        'Built an on-prem natural-language-to-SQL assistant for the ERP on .NET, running local LLMs (Qwen3 and LLaMA) with hybrid retrieval: Qdrant vector search combined with BM25 and n-gram keyword search.',
        'Built and deployed a Kanban production scheduler (Python, Flask and Django) on Microsoft SQL Server that replaced a manual queue with automated scheduling.',
        'Automated cross-database reconciliation between CNC machine data and the ERP, and integrated a document-control API so machinists see the right job documentation at each routing step.',
        'Containerized and deployed applications to on-prem infrastructure under ITAR compliance requirements.',
      ],
    },
    {
      id: 'handshake-ai-trainer',
      title: 'AI Trainer',
      org: 'Handshake',
      location: 'Austin, TX',
      dates: 'Feb 2026 to May 2026',
      start: '2026-02',
      end: '2026-05',
      points: [
        'Evaluated AI-generated content for factual accuracy and hallucinations, supporting RLHF pipelines.',
      ],
    },
  ],

  education: [
    {
      id: 'cu-boulder-ms',
      degree: 'M.S. Computer Science (Machine Learning and Robotics)',
      school: 'University of Colorado Boulder',
      dates: 'Jan 2025 to May 2027 (expected)',
      gpa: '3.9',
      inProgress: true,
    },
    {
      id: 'utrgv-bs',
      degree: 'B.S. Applied Mathematics',
      school: 'University of Texas Rio Grande Valley',
      dates: '2017 to 2020',
      gpa: '3.5',
    },
  ],

  skills: [
    {
      label: 'Languages',
      items: ['Python', 'TypeScript', 'JavaScript', 'SQL', 'C++', 'MATLAB', 'Bash', 'PowerShell'],
    },
    {
      label: 'AI and ML',
      items: [
        'Local LLMs (Qwen3, LLaMA)',
        'hybrid RAG (Qdrant with BM25)',
        'Model Context Protocol',
        'RLHF evaluation',
        'scikit-learn',
        'TensorFlow',
      ],
    },
    { label: 'Frameworks', items: ['.NET', 'Flask', 'Django', 'React', 'Node.js', 'PyQt6'] },
    { label: 'Data', items: ['Qdrant', 'PostgreSQL', 'MySQL', 'Microsoft SQL Server'] },
    {
      label: 'Cloud and DevOps',
      items: ['Docker', 'Kubernetes', 'Azure', 'AWS', 'GitHub Actions', 'OpenTelemetry'],
    },
  ],

  meeting: {
    name: 'Your name',
    email: 'Your email',
    topic: 'Topic',
    topics: ['A role or opportunity', 'A project or collaboration', 'Something else'],
    length: 'Length',
    lengths: [15, 30, 45],
    defaultLength: 30,
    lengthUnit: 'minutes',
    legend: 'Proposed times',
    dateLabels: ['Proposed time', 'Second time', 'Third time'],
    timeSuffixes: ['proposed time', 'second time', 'third time'],
    optional: '(optional)',
    startLabel: 'Starting at',
    startPlaceholder: 'Choose a start time',
    startRange: ['08:00', '18:00'],
    addTime: 'Add another time',
    zoneFallback: 'Times are in US Central Time (Chicago).',
    zoneTemplate: 'Times are in your time zone ({zone}).',
    note: 'Note',
    honeypot: 'Leave this field empty',
    send: 'Send request',
    sending: 'Sending.',
    sent: 'Request sent. I will reply by email.',
    invalid: 'The request was not sent. Check the marked fields.',
    unavailable: 'This page could not send the request.',
    byEmail: 'Send this by email instead',
    calendarFile: 'Download the first proposed time as a calendar file',
    calendarTitle: 'Meeting with Geralt Heart (requested)',
    notSent: 'The request was not sent.',
    goBack: 'Go back to the form, correct these and send it again.',
    again: 'Send another request',
  },

  agents: {
    mcpNote: 'MCP server for AI agents: {mcp}',
  },
};

export default site;
