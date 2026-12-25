import { app, BrowserWindow, ipcMain, Menu, net, protocol, screen, shell } from 'electron';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, normalize, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const game = app.isPackaged ? join(process.resourcesPath, 'game') : join(here, '..', 'dist');
const HOME = 'app://orion/index.html';

// Ask laptops for the fast graphics chip, and never slow down behind another window's edge.
app.commandLine.appendSwitch('force_high_performance_gpu');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

// A real origin, so saves, workers and streaming compile behave as they do on the web.
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
  },
]);

const stateFile = () => join(app.getPath('userData'), 'window.json');
const load = () => {
  try {
    return JSON.parse(readFileSync(stateFile(), 'utf8'));
  } catch {
    return { fullscreen: true };
  }
};

function open() {
  const saved = load();
  const { width, height } = screen.getPrimaryDisplay().workAreaSize;
  const windowed = process.argv.includes('--windowed');
  const win = new BrowserWindow({
    width: saved.width ?? Math.min(1600, width),
    height: saved.height ?? Math.min(900, height),
    minWidth: 960,
    minHeight: 540,
    fullscreen: saved.fullscreen && !windowed,
    backgroundColor: '#0b0a0d',
    title: 'Orion',
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(here, 'preload.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      spellcheck: false,
    },
  });
  win.once('ready-to-show', () => win.show());
  win.on('close', () => {
    const [w, h] = win.isFullScreen() ? [saved.width, saved.height] : win.getSize();
    mkdirSync(dirname(stateFile()), { recursive: true });
    writeFileSync(
      stateFile(),
      JSON.stringify({ width: w, height: h, fullscreen: win.isFullScreen() }),
    );
  });
  win.webContents.on('before-input-event', (event, input) => {
    const toggle = input.key === 'F11' || (input.key === 'Enter' && input.alt);
    if (input.type !== 'keyDown' || input.isAutoRepeat || !toggle) return;
    event.preventDefault();
    win.setFullScreen(!win.isFullScreen());
  });
  // Links leave the game; nothing else may load inside it.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('app://orion/')) event.preventDefault();
  });
  win.webContents.session.setPermissionRequestHandler((_, permission, done) =>
    done(permission === 'pointerLock' || permission === 'fullscreen'),
  );
  void win.loadURL(HOME);
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win?.isMinimized()) win.restore();
    win?.focus();
  });
  ipcMain.on('quit', () => app.quit());
  ipcMain.on('fullscreen', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    win?.setFullScreen(!win.isFullScreen());
  });
  void app.whenReady().then(() => {
    protocol.handle('app', (request) => {
      const path = decodeURIComponent(new URL(request.url).pathname);
      const file = normalize(join(game, path));
      if (!file.startsWith(game + sep) || !existsSync(file))
        return new Response('Not found', { status: 404 });
      return net.fetch(pathToFileURL(file).href);
    });
    // Without a menu, macOS loses Cmd+Q; elsewhere the bar only gets in the way.
    Menu.setApplicationMenu(
      process.platform === 'darwin'
        ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'windowMenu' }])
        : null,
    );
    open();
  });
  app.on('window-all-closed', () => app.quit());
}
