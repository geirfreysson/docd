import {useEffect, useState} from 'react';
import clsx from 'clsx';
import Link from '@docusaurus/Link';
import useBaseUrl from '@docusaurus/useBaseUrl';
import Layout from '@theme/Layout';
import Heading from '@theme/Heading';
import styles from './index.module.css';

const RELEASES = 'https://github.com/geirfreysson/docd/releases/latest';
const DOWNLOADS = {
  macos: {
    label: 'Download for macOS',
    name: 'macOS',
    spec: 'Apple Silicon · signed and notarized',
    href: `${RELEASES}/download/DOCD-mac-arm64.dmg`,
  },
  windows: {
    label: 'Download for Windows',
    name: 'Windows',
    spec: 'x64 installer · not yet code-signed',
    href: `${RELEASES}/download/DOCD-windows-x64-setup.exe`,
  },
  linux: {
    label: 'Download for Linux',
    name: 'Linux',
    spec: 'x64 AppImage · a .deb is on the releases page',
    href: `${RELEASES}/download/DOCD-linux-x86_64.AppImage`,
  },
};

function platformFor(ua) {
  if (/Windows/i.test(ua)) return 'windows';
  if (/Linux|X11/i.test(ua) && !/Android/i.test(ua)) return 'linux';
  return 'macos';
}

function DownloadIcon() {
  return (
    <svg aria-hidden="true" className={styles.downloadIcon} fill="none" height="18" width="18"
      stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" viewBox="0 0 24 24">
      <path d="M12 3v12" /><path d="m7 11 5 5 5-5" /><path d="M4 20h16" />
    </svg>
  );
}

function DownloadAction() {
  // Server rendering has no user agent: start on macOS and correct once in the browser.
  const [platform, setPlatform] = useState('macos');
  useEffect(() => setPlatform(platformFor(navigator.userAgent)), []);
  const current = DOWNLOADS[platform];
  const others = Object.keys(DOWNLOADS).filter((k) => k !== platform);

  return (
    <div className={styles.downloadAction}>
      <Link className={styles.primaryButton} to={current.href}>
        <DownloadIcon />
        {current.label}
      </Link>
      <div className={styles.downloadSpec}>{current.spec}</div>
      <div className={styles.downloadAlternatives}>
        Also for{' '}
        {others.map((key, i) => (
          <span key={key}>
            {i > 0 && <span aria-hidden="true"> · </span>}
            <Link to={DOWNLOADS[key].href}>{DOWNLOADS[key].name}</Link>
          </span>
        ))}
        <span aria-hidden="true"> · </span>
        <Link to={RELEASES}>All releases</Link>
      </div>
    </div>
  );
}

function Hero() {
  const demo = useBaseUrl('/demo/docd-demo.docd.html');
  return (
    <header className={styles.hero}>
      <p className={styles.eyebrow}>DOCD · documents by prompting</p>
      <Heading as="h1" className={styles.heroTitle}>
        Word is <span>Dead</span>
      </Heading>
      <div className={styles.heroSlogan}>Stop fighting the ruler bar.</div>
      <p className={styles.heroBody}>
        Prompt your documents instead. Tell DOCD what the report should say and an AI agent
        writes it while you read. Then keep prompting: every change appears straight away.
      </p>
      <DownloadAction />

      <div className={styles.demoFrame}>
        <div className={styles.demoBar}>
          <span className={styles.dots} aria-hidden="true"><i /><i /><i /></span>
          <span className={styles.demoName}>docd-demo.docd.html</span>
          <a className={styles.demoOpen} href={demo} target="_blank" rel="noopener">Open on its own ↗</a>
        </div>
        <iframe
          className={styles.demoDeck}
          src={demo}
          title="A live DOCD document about DOCD"
          loading="lazy"
        />
      </div>
      <div className={styles.demoCaption}>
        That's a real DOCD document, not a screenshot. Scroll it, or open it on its own and print it.
      </div>
    </header>
  );
}

const PROMPTS = [
  {
    title: 'Ask for a document',
    prompt: 'Write a two-page assessment of our backup setup.',
    body: 'The agent writes the document and DOCD opens it the moment it is saved. No templates to pick, no styles to fiddle with.',
  },
  {
    title: 'Talk about what you read',
    prompt: 'Make this section shorter and add a table.',
    body: 'Every message carries the section on screen, so "this" means the section you are reading. Changes appear in place, and you keep your place.',
  },
  {
    title: 'Hand it the material',
    prompt: 'Turn this spreadsheet into section 3.',
    body: 'Drop a Word, Excel or PowerPoint file on the window and the agent gets its contents, pictures included, to work from.',
  },
];

function Prompts() {
  return (
    <section className={styles.section}>
      <div className={styles.sectionHeading}>
        <p className={styles.eyebrow}>How it works</p>
        <Heading as="h2">You prompt. It writes the document.</Heading>
      </div>
      <div className={styles.promptGrid}>
        {PROMPTS.map((p, i) => (
          <article className={styles.promptCard} key={p.title}>
            <span className={styles.step}>{i + 1}</span>
            <h3>{p.title}</h3>
            <div className={styles.promptQuote}>
              <span aria-hidden="true">&gt;</span>
              <q>{p.prompt}</q>
            </div>
            <p>{p.body}</p>
          </article>
        ))}
      </div>
    </section>
  );
}

const FEATURES = [
  {icon: '☰', title: 'An outline that keeps up', body: 'Headings, tables, diagrams and charts in the sidebar, built from the document as it changes. Click to jump; the section you are reading is highlighted.'},
  {icon: '⇅', title: 'Edit by hand too', body: 'Drag a heading to move its whole section, delete one, or drop in an image. ⌘Z undoes it, and the agent hears about it.'},
  {icon: '↺', title: 'Go back to any prompt', body: 'Optionally keep every prompt with the document and rewind to any point. Nothing is lost.'},
  {icon: '⎙', title: 'PDF in one click', body: 'Export an A4 PDF with its own page breaks and a bookmark for every heading, or print it.'},
];

function Features() {
  return (
    <section className={styles.section}>
      <div className={styles.featureGrid}>
        {FEATURES.map((f) => (
          <article className={styles.featureCard} key={f.title}>
            <span className={styles.featureIcon} aria-hidden="true">{f.icon}</span>
            <h3>{f.title}</h3>
            <p>{f.body}</p>
          </article>
        ))}
      </div>
    </section>
  );
}

function FileFormat() {
  return (
    <section className={clsx(styles.section, styles.formatSection)}>
      <div className={styles.formatText}>
        <p className={styles.eyebrow}>One file</p>
        <Heading as="h2">Send it the way you'd send a PDF.</Heading>
        <p>
          A document is a single HTML file with every image inside it. It opens in any browser,
          prints to A4 from there too, and needs nothing installed to read.
        </p>
        <ul>
          <li>No scripts: safe to open anywhere</li>
          <li>Nothing loaded from the internet</li>
          <li>Plain headings, tables and SVG figures any tool can write</li>
        </ul>
        <Link className={styles.secondaryButton} to="/docs/file-format">Read about the format</Link>
      </div>
      <pre className={styles.formatCode} aria-label="Outline of a document file">
{`backup-assessment.docd.html
<meta name="docd" content="1">
<style> @page { size: A4; } … </style>

<h1>Backup assessment</h1>
<h2 id="findings">1. Findings</h2>
<table><caption>What is backed up</caption>…</table>
<figure class="diagram"><svg>…</svg>
  <figcaption>Figure 1 — …</figcaption>
</figure>`}
      </pre>
    </section>
  );
}

function Agents() {
  return (
    <section className={styles.section}>
      <div className={styles.sectionHeading}>
        <p className={styles.eyebrow}>The agent</p>
        <Heading as="h2">Nothing else to install.</Heading>
      </div>
      <div className={styles.agentRow}>
        <p>
          DOCD comes with <Link to="https://github.com/earendil-works/pi">Pi</Link>, an
          open-source coding agent, built in. Sign in once with your <strong>ChatGPT</strong> (Plus or
          Pro) or <strong>Claude</strong> (Pro or Max) account, or paste an{' '}
          <strong>Anthropic API key</strong>. Already use <strong>Claude Code</strong> or{' '}
          <strong>Antigravity CLI</strong>? Choose it in View › Agent instead.
        </p>
        <p className={styles.agentMore}>
          <Link to="/docs/pi">More about Pi in DOCD</Link>
        </p>
      </div>
    </section>
  );
}

function CTA() {
  return (
    <section className={styles.cta}>
      <Heading as="h2">Write your next report with a prompt.</Heading>
      <p>Free and open source. A sibling of <Link to="https://geirfreysson.github.io/pptd/">PPTD</Link>, which does the same for slides.</p>
      <Link className={styles.primaryButton} to="/docs/getting-started">Get started</Link>
    </section>
  );
}

export default function Home() {
  return (
    <Layout
      title="Word is Dead"
      description="DOCD is a desktop app where an AI agent writes your documents while you read. Each document is one HTML file that opens anywhere and prints to PDF.">
      <main className={styles.page}>
        <Hero />
        <Prompts />
        <Features />
        <FileFormat />
        <Agents />
        <CTA />
      </main>
    </Layout>
  );
}
