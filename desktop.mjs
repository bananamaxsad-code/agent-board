import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, shell } from 'electron';
import { once } from 'node:events';
import { constants, copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { browserLink } from './team-chat.mjs';

const sourceDir = dirname(fileURLToPath(import.meta.url));
let window;
let stopServer;

function useExistingHistory(dataDir) {
  const launcherDir = process.env.PORTABLE_EXECUTABLE_DIR;
  const directories = launcherDir ? [launcherDir, dirname(launcherDir)] : [sourceDir];
  const previous = directories.map((folder) => join(folder, '.agent-board'))
    .find((folder) => existsSync(join(folder, 'board.json')));
  if (!previous) return;
  mkdirSync(dataDir, { recursive: true });
  for (const name of ['board.json', 'github-repositories.json']) {
    const from = join(previous, name);
    if (!existsSync(from)) continue;
    try {
      copyFileSync(from, join(dataDir, name), constants.COPYFILE_EXCL);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
}

async function open() {
  const override = process.env.AGENT_BOARD_DATA_DIR;
  const dataDir = override ? resolve(override) : join(app.getPath('userData'), 'board-data');
  if (!override) useExistingHistory(dataDir);
  process.env.AGENT_BOARD_DATA_DIR = dataDir;
  process.env.AGENT_BOARD_PORT = '0';
  process.env.AGENT_BOARD_CLI_DIR = app.getPath('home');
  const backend = await import('./server.mjs');
  stopServer = backend.stopServer;
  if (!backend.server.listening) await once(backend.server, 'listening');
  const origin = `http://127.0.0.1:${backend.server.address().port}`;

  Menu.setApplicationMenu(null);
  window = new BrowserWindow({
    width: 1400,
    height: 980,
    minWidth: 720,
    minHeight: 610,
    show: false,
    backgroundColor: '#101011',
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#101011', symbolColor: '#eeeeee', height: 49 },
    icon: join(sourceDir, 'build', 'icon.ico'),
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, preload: join(sourceDir, 'preload.cjs') },
  });
  const isLocal = (url) => {
    try {
      return new URL(url).origin === origin;
    } catch {
      return false;
    }
  };
  const trusted = (event) => event.sender === window.webContents &&
    event.senderFrame === window.webContents.mainFrame && isLocal(event.senderFrame.url);
  ipcMain.handle('pick-project', async (event) => {
    if (!trusted(event)) return '';
    const selected = await dialog.showOpenDialog(window, { title: 'Выбрать проект', properties: ['openDirectory'] });
    return selected.filePaths[0] || '';
  });
  ipcMain.on('titlebar-theme', (event, theme) => {
    if (!trusted(event)) return;
    const light = theme === 'light';
    const color = light ? '#fafafa' : theme === 'black' ? '#000000' : '#101011';
    window.setTitleBarOverlay({ color, symbolColor: light ? '#17171a' : '#eeeeee' });
  });
  window.webContents.session.setPermissionRequestHandler((contents, permission, callback) => {
    callback(isLocal(contents.getURL()) && permission === 'clipboard-sanitized-write');
  });
  window.webContents.session.setPermissionCheckHandler((_contents, permission, requestingOrigin) =>
    isLocal(requestingOrigin) && permission === 'clipboard-sanitized-write');
  window.webContents.setWindowOpenHandler(({ url }) => {
    const target = browserLink(url);
    if (target && !isLocal(target)) void shell.openExternal(target).catch(() => {});
    return { action: 'deny' };
  });
  for (const event of ['will-navigate', 'will-redirect']) {
    window.webContents.on(event, (action, url) => {
      if (!isLocal(url)) action.preventDefault();
    });
  }
  window.once('ready-to-show', () => window.show());
  await window.loadURL(`${origin}/?desktop=1`);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.setAppUserModelId('local.agentboard.desktop');
  app.on('second-instance', () => {
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', () => stopServer?.());
  app.whenReady().then(open).catch((error) => {
    dialog.showErrorBox('Agent Board', `Не удалось запустить приложение.\n\n${error.message}`);
    app.quit();
  });
}
