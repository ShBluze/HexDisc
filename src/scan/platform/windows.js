const fs = require('node:fs/promises');
const path = require('node:path').win32;
const koffi = require('koffi');

const kernel = koffi.load('kernel32.dll');
const volumePath = kernel.func('int __stdcall GetVolumePathNameW(str16, void *, uint32_t)');
const diskSpace = kernel.func('int __stdcall GetDiskFreeSpaceExW(str16, void *, void *, void *)');
const createFile = kernel.func('intptr_t __stdcall CreateFileW(str16, uint32_t, uint32_t, void *, uint32_t, uint32_t, intptr_t)');
const fileInfo = kernel.func('int __stdcall GetFileInformationByHandle(intptr_t, void *)');
const closeHandle = kernel.func('int __stdcall CloseHandle(intptr_t)');
const lastError = kernel.func('uint32_t __stdcall GetLastError()');

const pathLength = 32768;
const readAttributes = 0x80;
const shareReadWrite = 0x3;
const openExisting = 3;
const backupSemantics = 0x02000000;
const openReparsePoint = 0x00200000;
const directoryAttribute = 0x10;
const reparseAttribute = 0x400;

function windowsError(message) {
  return Object.assign(new Error(message), { code: `WIN32_${lastError()}` });
}

function findMount(selection) {
  const output = Buffer.alloc(pathLength * 2);
  if (!volumePath(path.toNamespacedPath(selection), output, pathLength)) {
    throw windowsError('No se pudo identificar el volumen.');
  }
  // GetVolumePathNameW returns an extended path when the input is extended.
  const root = output.toString('utf16le').split('\0', 1)[0]
    .replace(/^\\\\\?\\UNC\\/i, '\\\\').replace(/^\\\\\?\\(?=[a-z]:)/i, '');
  return root.endsWith('\\') ? root : `${root}\\`;
}

function capacity(root) {
  const availableOut = Buffer.alloc(8);
  const totalOut = Buffer.alloc(8);
  const freeOut = Buffer.alloc(8);
  if (!diskSpace(path.toNamespacedPath(root), availableOut, totalOut, freeOut)) {
    throw windowsError('No se pudo consultar el espacio del volumen.');
  }
  const total = totalOut.readBigUInt64LE();
  const available = availableOut.readBigUInt64LE();
  const free = freeOut.readBigUInt64LE();
  // Total can reflect the caller's quota, while free is for the whole volume.
  const effectiveFree = free < total ? free : total;
  return {
    total,
    used: total - effectiveFree,
    available: available < effectiveFree ? available : effectiveFree,
  };
}

async function resolveVolume(selection) {
  const selectedPath = path.resolve(selection);
  const stats = await fs.stat(selectedPath, { bigint: true });
  if (!stats.isFile() && !stats.isDirectory()) throw new Error('La selección debe ser un archivo o una carpeta.');
  const mountPoint = findMount(selectedPath);
  const root = await fs.stat(mountPoint, { bigint: true });
  if (!root.isDirectory() || root.dev !== stats.dev) throw new Error('El volumen cambió durante la selección.');
  return {
    mountPoint,
    scanRoot: mountPoint,
    scanPoint: mountPoint,
    device: root.dev,
    rootInode: root.ino,
    limitedRoot: false,
    capacity: capacity(mountPoint),
  };
}

function lockDirectory(directory, stats, allowMountedRoot = false) {
  const flags = backupSemantics | (allowMountedRoot ? 0 : openReparsePoint);
  // Keep the directory from being replaced with a junction while its children are visited.
  const handle = createFile(path.toNamespacedPath(directory), readAttributes, shareReadWrite,
    null, openExisting, flags, 0);
  if (handle === -1 || handle === -1n) throw windowsError('No se pudo abrir la carpeta.');
  try {
    const info = Buffer.alloc(52); // BY_HANDLE_FILE_INFORMATION
    if (!fileInfo(handle, info)) throw windowsError('No se pudo comprobar la carpeta.');
    const attributes = info.readUInt32LE(0);
    const device = BigInt(info.readUInt32LE(28));
    const inode = (BigInt(info.readUInt32LE(44)) << 32n) | BigInt(info.readUInt32LE(48));
    if (!(attributes & directoryAttribute) || (attributes & reparseAttribute && !allowMountedRoot) ||
        device !== stats.dev || inode !== BigInt.asUintN(64, stats.ino)) {
      throw Object.assign(new Error('La carpeta cambió durante el escaneo.'), { code: 'RUTA_MODIFICADA' });
    }
    return handle;
  } catch (error) {
    closeHandle(handle);
    throw error;
  }
}

async function openScan({ scanPoint, device, rootInode }) {
  const stats = await fs.stat(scanPoint, { bigint: true });
  if (!stats.isDirectory() || stats.dev !== device || stats.ino !== rootInode) {
    throw new Error('El montaje cambió antes del escaneo.');
  }
  const handle = lockDirectory(scanPoint, stats, true);
  return {
    root: { path: scanPoint, stats, handle },
    displayPath: (value) => value,
    list: (node) => fs.opendir(node.path),
    childPath: (node, entry) => path.join(node.path, entry.name),
    async openChild(_node, entry, child) {
      // libuv reports Windows reparse points as links during enumeration.
      if (entry.isSymbolicLink()) return null;
      const childStats = await fs.lstat(child, { bigint: true });
      if (childStats.isSymbolicLink() || childStats.dev !== device) return null;
      const childHandle = childStats.isDirectory() ? lockDirectory(child, childStats) : undefined;
      return { path: child, stats: childStats, handle: childHandle };
    },
    close(node) {
      if (node.handle !== undefined) closeHandle(node.handle);
    },
    async finish() {
      const latest = await fs.stat(scanPoint, { bigint: true });
      return { topologyChanged: latest.dev !== device || latest.ino !== rootInode, capacity: capacity(scanPoint) };
    },
  };
}

function resolveSystemVolume() {
  return resolveVolume(process.env.SystemRoot || `${process.env.SystemDrive || 'C:'}\\Windows`);
}

module.exports = { resolveVolume, resolveSystemVolume, openScan };
