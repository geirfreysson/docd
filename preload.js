// Bridge between the app chrome (index.html: toolbar, sidebar, terminal) and the main process.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const on = (channel) => (cb) => ipcRenderer.on(channel, (_e, payload) => cb(payload));

contextBridge.exposeInMainWorld('viewer', {
  open: () => ipcRenderer.send('open-dialog'),
  // An outline item (0-based index), or 'next' / 'prev' heading, or 'top'.
  nav: (target) => ipcRenderer.send('nav', target),
  exportPdf: () => ipcRenderer.send('export-pdf'),
  exportMenu: (x, y) => ipcRenderer.send('export-menu', { x, y }),
  stageRect: (r) => ipcRenderer.send('stage-rect', r),
  drawer: (open) => ipcRenderer.send('drawer', open),
  focusDoc: () => ipcRenderer.send('focus-doc'),
  focusUi: () => ipcRenderer.send('focus-ui'),
  // Dropped files. A FileList doesn't survive the context bridge, so the page passes
  // File objects one at a time to pathForFile and sends plain paths.
  pathForFile: (file) => { try { return webUtils.getPathForFile(file) || ''; } catch { return ''; } },
  // next: the heading (1-based) the target section ends before, null for the end, or
  // undefined for the section on screen.
  dropPaths: (paths, next) => ipcRenderer.send('drop-paths', { paths, next }),
  // Sections, by 1-based heading number; text guards against a stale outline.
  moveSection: (from, target, where, text) => ipcRenderer.send('move-section', { from, target, where, text }),
  deleteSection: (n, text) => ipcRenderer.send('delete-section', { n, text }),
  // Prompt history: put the document back as it was after prompt `id` ('start': before the first).
  revertPrompt: (id) => ipcRenderer.send('revert-prompt', id),

  agentStart: (size) => ipcRenderer.send('agent-start', size),
  agentStop: () => ipcRenderer.send('agent-stop'),
  agentRestart: (size) => ipcRenderer.send('agent-restart', size),
  ptyInput: (data) => ipcRenderer.send('pty-input', data),
  ptyResize: (cols, rows) => ipcRenderer.send('pty-resize', { cols, rows }),
  // Model sign-in for pi (the panel in the agent pane).
  loginStart: (req) => ipcRenderer.send('login-start', req),
  loginAnswer: (id, value) => ipcRenderer.send('login-answer', { id, value }),
  loginCancel: () => ipcRenderer.send('login-cancel'),
  loginUseClaude: () => ipcRenderer.send('login-use-claude'),
  loginOpenUrl: () => ipcRenderer.send('login-open-url'),
  openLink: (url) => ipcRenderer.send('open-link', url),
  // The new-version banner: 'download', 'notes', 'later' or 'skip'.
  updateAction: (action) => ipcRenderer.send('update-action', action),

  onState: on('state'),
  onOutline: on('outline'),
  onPrompts: on('prompts'),
  onUpdate: on('update'),
  onToggle: on('toggle'),
  onPtyData: on('pty-data'),
  onPtyExit: on('pty-exit'),
  onPtyStart: on('pty-start'),
  onAgentBusy: on('agent-busy'),
  onLoginShow: on('login-show'),
  onLoginEvent: on('login-event'),
  onLoginHide: on('login-hide'),
});
