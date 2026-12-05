/**
 * Single source of truth for the marketing/landing copy that used to live in the
 * separate `landing/` Next.js project. The unified web platform (src/web) now
 * serves every route directly from the main backend, so these constants and the
 * FAQ list are shared by the home page and the /features, /how-it-works,
 * /pricing, /privacy, /beta-terms and /releases routes.
 */

export const APP_VERSION = '0.1.5';

export const RELEASES_BASE_URL =
  'https://github.com/iamsouravmourya-jpg/ShadRox/releases';

export const RELEASES_URL = RELEASES_BASE_URL;

export const LATEST_RELEASE_URL = `${RELEASES_BASE_URL}/tag/v${APP_VERSION}`;

const BASE_RELEASE_URL = `${RELEASES_BASE_URL}/download/v${APP_VERSION}`;

export const WINDOWS_DOWNLOAD_URL = `${BASE_RELEASE_URL}/ShadRox-v${APP_VERSION}-Setup.exe`;

export const INSTALLER_DOWNLOAD_URL = WINDOWS_DOWNLOAD_URL;

export const INSTALLER_NAME = `ShadRox-v${APP_VERSION}-Setup.exe`;

export const VERIFY_COMMAND = `Get-FileHash .\\${INSTALLER_NAME} -Algorithm SHA512`;

export interface LandingFaq {
  q: string;
  a: string;
}

export const FAQS: LandingFaq[] = [
  {
    q: 'Can I download ShadRox now?',
    a: `Yes. The latest beta installer (v${APP_VERSION}) is for Windows 10 or 11, 64-bit. The Windows build is unsigned, so SmartScreen may show a warning — verify the download source before choosing More → Run anyway.`
  },
  {
    q: 'Do I need an account?',
    a: 'A Google account connects your web dashboard and the desktop app. ShadRox stores only your email, name, avatar URL, app version, and platform. There is no password to create.'
  },
  {
    q: 'Does ShadRox store my project in the cloud?',
    a: 'No. Project files are opened and edited on your computer. ShadRox does not sync project folders to a cloud workspace.'
  },
  {
    q: 'What is sent when I use AI?',
    a: 'Only the prompt and project context you choose are sent to the AI provider configured for that request. AI providers process that data under their own data-handling terms.'
  },
  {
    q: 'Which AI providers are supported?',
    a: 'Google Gemini, Groq, and custom OpenAI-compatible endpoints, including compatible local gateways such as Ollama and LM Studio. Model availability and charges depend on your provider.'
  },
  {
    q: 'Where is my AI key stored?',
    a: 'The desktop app stores provider keys in OS-backed encrypted storage. AI requests go from your machine to the configured provider; the key is not sent to ShadRox.'
  },
  {
    q: 'Can the agent make changes on its own?',
    a: 'Not silently. Inspection tools are read-only across 37 native tools. Shell commands are parsed and risk-tiered per segment: read-only checks, builds/tests, and package installs run confined inside your opened folder, while file-mutating, network, and dangerous commands open a native approval dialog first. Before completing a code turn, Verification Gates 0–6 verify real compiler and test outcomes.'
  },
  {
    q: 'How do updates work?',
    a: 'The app checks for a newer release about 15 seconds after start and every 6 hours after that, and shows a badge when an update is ready. Nothing is downloaded or installed automatically — you download the installer from the release page and run it when you choose.'
  },
  {
    q: 'What does ShadRox cost?',
    a: 'The Free BYOK tier is ₹0 forever — bring your own Gemini, Groq, Anthropic, OpenAI, or local Ollama key with zero platform markup. Optional ShadRox Starter is a fixed ₹649 one-time purchase that adds a 10M input + 3M output token pool with 90/10 smart model routing and never renews.'
  },
  {
    q: 'Can I preview any project?',
    a: 'ShadRox supports Markdown, static sites, detected Node web projects, and detected Python, Go, PHP, Java, and .NET backends. The project runtime must be installed, and not every configuration is supported.'
  },
  {
    q: 'Can I preview a README or Markdown file?',
    a: 'Yes. Select any .md or .markdown file and use the Preview button beside its name. Switch back to Source to edit it.'
  },
  {
    q: 'Can I send a follow-up message while the AI is working?',
    a: 'Yes. Follow-up messages are held in a small queue and sent after the current turn finishes, rather than interrupting it.'
  },
  {
    q: 'Who is behind ShadRox?',
    a: 'ShadRox is proprietary software founded and built by Sourav Maurya, a full-stack developer and AI engineer based in Delhi, India. There is no outside company behind it — the app, the website, and all releases are built and owned by its founder.'
  },
  {
    q: 'Can I undo or review a bad AI change?',
    a: `Yes. Toggle Auto-Save OFF in the top bar to hold AI edits in a Cursor-style Pending Changes Bar above the composer so you can Accept All or Reject individual files before flushing to disk. Every edit is also recorded in the signed .shadrox/proof-ledgers/ audit trail, and Source Control provides inline diffs plus Git Push, Pull, and Sync.`
  },
  {
    q: 'Where does feedback go?',
    a: "The Feedback button in the app sends only the message you type — tagged as a bug or a feature — plus the date, into the maker's private Google Sheet in three columns: date, bug and feature. Nothing else is attached, and no ShadRox server sits in this path."
  }
];