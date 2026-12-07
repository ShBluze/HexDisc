const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { Worker } = require('node:worker_threads');
const { app, BrowserWindow, dialog, ipcMain } = require('electron');
const { resolveVolume, resolveSystemVolume } = require('../scan/platform');

const page = path.join(__dirname, '../renderer/index.html');
const pageUrl = pathToFileURL(page).href;
const icon = path.join(__dirname, '../../assets/icons/hexdisc.png');
let window;
let choosing = false;
let activeScan;

function assertWindow(event) {
  if (event.sender !== window?.webContents || event.senderFrame !== event.sender.mainFrame ||
      event.senderFrame?.url !== pageUrl) {
    throw new Error('Solicitud no permitida.');
  }
}

function send(contents, data) {
  if (!contents.isDestroyed()) contents.send('scan:update', data);
}

function scanVolume(contents, volume) {
  const cancelBuffer = new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT);
  const cancel = new Int32Array(cancelBuffer);
  const worker = new Worker(path.join(__dirname, '../scan/worker.js'), {
    workerData: {
      volume,
      downloads: app.getPath('downloads'),
      ollamaModels: process.env.OLLAMA_MODELS ? path.resolve(process.env.OLLAMA_MODELS) : null,
      cancelBuffer,
    },
  });
  const job = { worker, cancel };
  activeScan = job;

  function finish(message) {
    if (activeScan !== job) return;
    clearTimeout(job.cancelTimeout);
    activeScan = undefined;
    send(contents, Atomics.load(cancel, 0) ? { type: 'canceled' } : message);
  }

  worker.on('message', (message) => {
    if (message.type === 'progress') {
      if (activeScan === job && !Atomics.load(cancel, 0)) send(contents, message);
    } else {
      finish(message);
    }
  });
  worker.on('error', (error) => finish({ type: 'error', message: error.message }));
  worker.on('exit', () => finish({ type: 'error', message: 'El escaneo terminó sin devolver un resultado.' }));
  send(contents, {
    type: 'started',
    mountPoint: volume.mountPoint,
    scanRoot: volume.scanRoot,
    capacity: volume.capacity,
  });
}

ipcMain.handle('volume:system-free', async (event) => {
  assertWindow(event);
  const { capacity } = await resolveSystemVolume();
  return capacity.available;
});

ipcMain.handle('scan:choose', async (event, kind) => {
  assertWindow(event);
  if (kind !== 'file' && kind !== 'folder') throw new Error('Tipo de selección no válido.');
  if (choosing || activeScan) throw new Error('Ya hay una operación en curso.');
  choosing = true;
  try {
    const result = await dialog.showOpenDialog(window, {
      title: kind === 'file' ? 'Elegir un archivo' : 'Elegir una carpeta',
      properties: [kind === 'file' ? 'openFile' : 'openDirectory', 'showHiddenFiles'],
    });
    if (result.canceled || !result.filePaths.length || event.sender.isDestroyed()) return false;
    const volume = await resolveVolume(result.filePaths[0]);
    if (event.sender.isDestroyed()) return false;
    scanVolume(event.sender, volume);
    return true;
  } catch (error) {
    throw new Error(`No se pudo iniciar el escaneo: ${error.message}`);
  } finally {
    choosing = false;
  }
});

ipcMain.handle('scan:cancel', (event) => {
  assertWindow(event);
  const job = activeScan;
  if (!job || Atomics.exchange(job.cancel, 0, 1)) return;
  job.cancelTimeout = setTimeout(() => {
    job.worker.terminate().catch(() => {});
  }, 1500);
});

function createWindow() {
  window = new BrowserWindow({
    width: 1100,
    height: 820,
    minWidth: 400,
    minHeight: 500,
    backgroundColor: '#000000',
    icon,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  window.on('closed', () => {
    window = undefined;
    if (activeScan) {
      Atomics.store(activeScan.cancel, 0, 1);
      activeScan.worker.terminate().catch(() => {});
    }
  });
  window.loadFile(page);
}

app.whenReady().then(() => {
  if (process.platform === 'win32') app.setAppUserModelId('org.hexdisc.app');
  createWindow();
});
app.on('window-all-closed', () => app.quit());
