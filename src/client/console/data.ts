/**
 * The facts the console commands print, copied from content/site.ts.
 *
 * They are copied, not imported, because content/site.ts is one object: importing it would put
 * every page's text into this lazily loaded file. tests/console.test.ts builds the same shape from
 * content/site.ts, draws the plate again with scripts/plate-art.ts, and fails when anything here
 * differs, so the copy cannot drift.
 */
export interface ConsoleData {
  origin: string;
  name: string;
  /** As printed on the landing page. */
  line: string;
  email: string;
  github: string;
  linkedin: string;
  /**
   * Name, what it is built with, first link, and the note printed under it where there is one.
   * The first project is the one that reads the hidden message.
   */
  projects: [name: string, stack: string, link: string, aside?: string][];
  /** Roles, then education: what, where, when. */
  history: [what: string, where: string, when: string][];
  /** The cipher plate on the Work page: its caption, how to read it, and the name of its button. */
  cipher: [caption: string, hint: string, button: string];
  /** The image on the Work page that carries a message in its least significant bits. */
  plate: string;
  /**
   * That image as the console draws it, 60 pixels by 20, made by scripts/plate-art.ts: its colours,
   * the paper first, and the left half of the picture row by row, one base-36 digit per pixel
   * naming a colour. The right half is the left one mirrored.
   */
  art: { inks: string[]; half: string };
}

export const data: ConsoleData = {
  origin: 'https://geraltheart.com',
  name: 'Geralt Heart',
  line: 'Software Engineer · Austin, TX',
  email: 'emailme@geraltheart.com',
  github: 'https://github.com/GHeart01',
  linkedin: 'https://www.linkedin.com/in/geraltheart001',
  projects: [
    [
      'Steganography Decoder',
      'JavaScript, WebGPU, Transformers.js',
      'https://huggingface.co/spaces/GHeart01/steganography-decoder',
    ],
    [
      'MakinoMCP',
      '.NET, MCP, SQL Server, GitHub Actions',
      'https://gheart01.github.io/Machine_Companion/',
      'Not made or endorsed by Makino.',
    ],
    [
      'AgentMailman',
      'Node.js, AWS Lambda, DynamoDB, CloudFront',
      'https://agentmailman.com',
    ],
    [
      'LiDAR Scout',
      'TypeScript, React Three Fiber, Vitest',
      'https://li-dar-scout.vercel.app',
    ],
  ],
  history: [
    ['Software Engineer I', 'Athena Manufacturing', 'Aug 2026 to Present'],
    ['Software Engineering Intern', 'Athena Manufacturing', 'May 2026 to Aug 2026'],
    ['AI Trainer', 'Handshake', 'Feb 2026 to May 2026'],
    ['M.S. Computer Science (Machine Learning and Robotics)', 'University of Colorado Boulder', 'Jan 2025 to May 2027 (expected)'],
    ['B.S. Applied Mathematics', 'University of Texas Rio Grande Valley', '2017 to 2020'],
  ],
  cipher: ['A note is printed under this pattern.', 'Slide the blue across it.', 'Decode'],
  plate: '/plate.png',
  art: {
    inks: ['#f6f1e6', '#5885d8', '#1a66c6', '#0938b9', '#49b8d3', '#499634', '#f6c439', '#f6a253', '#f68315', '#f65807'],
    half:
      '111111122222223333333333333333' +
      '011111111112222222333333333333' +
      '000001111111111222222223333333' +
      '000000001111111111222222222333' +
      '000000000011111111111222222224' +
      '000000000000111111111112244444' +
      '000000000000011111111100044444' +
      '000000000000000111100000004444' +
      '000000000000000110000000000444' +
      '000000000000000000000000000045' +
      '000000000000000000000000000065' +
      '000000000000000770000000000666' +
      '000000000000000777700000006666' +
      '000000000000077777777700066666' +
      '000000000000777777777778866666' +
      '000000000077777777777888888886' +
      '000000007777777777888888888999' +
      '000007777777777888888889999999' +
      '077777777778888888999999999999' +
      '777777788888889999999999999999',
  },
};

/**
 * Where this site's code lives. docs/design.md names the repository ("Deploy"); nothing in
 * content/site.ts does, so this is the one value here that the test cannot check.
 */
export const REPO = 'https://github.com/GHeart01/geraltheart.com';
