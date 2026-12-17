// Screenshots and PDFs of a document, rendered by DOCD itself in a hidden, offscreen window
// (no Chrome). Used by the menu (Export as PDF) and by the agent through lib/app-socket.js
// (the skill's docd-app.mjs).

const { BrowserWindow } = require('electron');

const NO_MOTION_CSS = '*, *::before, *::after { animation: none !important; transition: none !important; }';

const frame = (wc) => wc.executeJavaScript(
  'new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))');

async function openDoc(file, width, height) {
  const win = new BrowserWindow({
    show: false, width, height, useContentSize: true, frame: false, enableLargerThanScreen: true,
    webPreferences: { offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  const wc = win.webContents;
  wc.setFrameRate(60);
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-navigate', (e) => e.preventDefault());
  wc.setAudioMuted(true);
  await wc.loadFile(file);
  return win;
}

const evaluate = (wc, expression) => wc.executeJavaScript(expression);

/**
 * The document as a reader sees it on screen, one image per screenful from the top.
 * @param {string} file
 * @param {object} o
 * @param {number} [o.width=900] [o.height=1200]  viewport in CSS px (the page body is ~800 px)
 * @param {number} [o.max=30]  most screens to capture
 * @param {number[]|null} [o.screens]  1-based screens to capture (null: all, up to max)
 * @returns {Promise<{index:number, total:number, image:Electron.NativeImage}[]>}
 */
async function captureScreens(file, { width = 900, height = 1200, max = 30, screens = null } = {}) {
  const win = await openDoc(file, width, height);
  try {
    const wc = win.webContents;
    await wc.insertCSS(NO_MOTION_CSS);
    await evaluate(wc, 'document.fonts.ready.then(() => true)');
    const full = await evaluate(wc, 'Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0)');
    const total = Math.max(1, Math.ceil((full || height) / height));
    const want = (screens || [...Array(Math.min(total, max)).keys()].map((i) => i + 1)).filter((n) => n >= 1 && n <= total);
    const out = [];
    for (const n of want) {
      await evaluate(wc, `window.scrollTo(0, ${(n - 1) * height}), true`);
      await frame(wc).catch(() => {});
      wc.invalidate();
      await new Promise((r) => setTimeout(r, 60));
      out.push({ index: n - 1, total, image: await wc.capturePage() });
    }
    return out;
  } finally {
    win.destroy();
  }
}

/**
 * Print the document to PDF with its own @page size and margins, backgrounds on, and the
 * headings as the PDF's bookmarks.
 * @returns {Promise<{data: Buffer, pages: number}>}
 */
async function printPdf(file) {
  const win = await openDoc(file, 900, 1200);
  try {
    const wc = win.webContents;
    await evaluate(wc, 'document.fonts.ready.then(() => true)');
    const data = await wc.printToPDF({
      printBackground: true,
      preferCSSPageSize: true,
      displayHeaderFooter: false,
      generateDocumentOutline: true,
      generateTaggedPDF: true,
    });
    const pages = (data.toString('latin1').match(/\/Type\s*\/Page(?!s)/g) || []).length;
    return { data, pages };
  } finally {
    win.destroy();
  }
}

module.exports = { captureScreens, printPdf };
