const fs = require('node:fs/promises');
const { constants } = require('node:fs');

// Linux O_PATH opens a reference without opening the file for I/O.
const PATH_ONLY = 0o10000000 | constants.O_NOFOLLOW;

function descriptorPath(handle) {
  return `/proc/self/fd/${handle.fd}`;
}

async function mountId(handle) {
  const info = await fs.readFile(`/proc/self/fdinfo/${handle.fd}`, 'utf8');
  const match = /^mnt_id:\s*(\d+)/m.exec(info);
  if (!match) throw new Error('No se pudo identificar el montaje.');
  return match[1];
}

async function readMounts() {
  // Keep path bytes intact, including Linux filenames that are not valid UTF-8.
  const info = await fs.readFile('/proc/self/mountinfo', 'latin1');
  const decode = (value) => value.replace(/\\([0-7]{3})/g, (_, octal) =>
    String.fromCharCode(Number.parseInt(octal, 8)));

  return info.trimEnd().split('\n').map((line) => {
    const [id, , device, root, point] = line.split(' ');
    return { id, device, root: decode(root), point: decode(point) };
  });
}

async function capacity(handle) {
  const { blocks, bsize, bfree, bavail } = await fs.statfs(descriptorPath(handle), { bigint: true });
  return {
    total: blocks * bsize,
    used: (blocks - bfree) * bsize,
    available: bavail * bsize,
  };
}

async function resolveVolume(selection) {
  const path = await fs.realpath(selection, { encoding: 'buffer' });
  const selected = await fs.open(path, PATH_ONLY);
  try {
    const stats = await selected.stat();
    if (!stats.isFile() && !stats.isDirectory()) {
      throw new Error('La selección debe ser un archivo o una carpeta.');
    }

    const id = await mountId(selected);
    const mounts = await readMounts();
    const mount = mounts.find((entry) => entry.id === id);
    if (!mount) throw new Error('El montaje cambió durante la selección.');

    // A bind mount can expose only one subtree. Prefer a visible mount of
    // that same filesystem's root when one exists.
    let scanMount = mount;
    if (mount.root !== '/') {
      for (const candidate of mounts) {
        if (candidate.device !== mount.device || candidate.root !== '/') continue;
        try {
          const handle = await fs.open(Buffer.from(candidate.point, 'latin1'), PATH_ONLY);
          try {
            if (await mountId(handle) !== candidate.id || !(await handle.stat()).isDirectory()) continue;
            scanMount = candidate;
            break;
          } finally {
            await handle.close();
          }
        } catch (error) {
          if (!['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM', 'ESTALE'].includes(error.code)) throw error;
        }
      }
    }

    return {
      mountPoint: Buffer.from(mount.point, 'latin1').toString(),
      scanRoot: Buffer.from(scanMount.point, 'latin1').toString(),
      scanPoint: scanMount.point,
      scanMountId: scanMount.id,
      limitedRoot: scanMount.root !== '/' || (!stats.isDirectory() && path.equals(Buffer.from(mount.point, 'latin1')) && scanMount === mount),
      capacity: await capacity(selected),
    };
  } finally {
    await selected.close();
  }
}

function displayPath(path) {
  return Buffer.from(path, 'latin1').toString();
}

async function visibleMounts(root) {
  const prefix = root === '/' ? root : `${root}/`;
  const relevant = (await readMounts()).filter(({ point }) => point === root || point.startsWith(prefix));
  return {
    boundaries: new Set(relevant.filter(({ point }) => point !== root).map(({ point }) => point)),
    fingerprint: relevant.map(({ id, point }) => `${id}:${point}`).sort().join('\0'),
  };
}

async function openScan({ scanPoint, scanMountId }) {
  const mountTable = await visibleMounts(scanPoint);
  const handle = await fs.open(Buffer.from(scanPoint, 'latin1'), PATH_ONLY);
  try {
    if (await mountId(handle) !== scanMountId) throw new Error('El montaje cambió antes del escaneo.');
    const stats = await handle.stat({ bigint: true });
    return {
      root: { path: scanPoint, stats, handle },
      displayPath,
      list: (node) => fs.opendir(descriptorPath(node.handle), { encoding: 'buffer' }),
      childPath(node, entry) {
        const name = entry.name.toString('latin1');
        return node.path === '/' ? `/${name}` : `${node.path}/${name}`;
      },
      async openChild(node, entry, child) {
        if (mountTable.boundaries.has(child)) return null;
        const anchored = Buffer.from(`${descriptorPath(node.handle)}/${entry.name.toString('latin1')}`, 'latin1');
        const childStats = await fs.lstat(anchored, { bigint: true });
        if (childStats.dev !== stats.dev) return null;
        if (!childStats.isDirectory()) return { path: child, stats: childStats };

        const childHandle = await fs.open(anchored, PATH_ONLY);
        try {
          if (await mountId(childHandle) !== scanMountId) {
            throw Object.assign(new Error('El montaje cambió durante el escaneo.'), { code: 'MONTAJE_MODIFICADO' });
          }
          const opened = await childHandle.stat({ bigint: true });
          if (!opened.isDirectory() || opened.ino !== childStats.ino || opened.dev !== stats.dev) {
            throw Object.assign(new Error('La carpeta cambió durante el escaneo.'), { code: 'RUTA_MODIFICADA' });
          }
          return { path: child, stats: opened, handle: childHandle };
        } catch (error) {
          await childHandle.close();
          throw error;
        }
      },
      close: (node) => node.handle?.close(),
      async finish() {
        return {
          topologyChanged: (await visibleMounts(scanPoint)).fingerprint !== mountTable.fingerprint,
          capacity: await capacity(handle),
        };
      },
    };
  } catch (error) {
    await handle.close();
    throw error;
  }
}

module.exports = { resolveVolume, resolveSystemVolume: () => resolveVolume('/'), openScan };
