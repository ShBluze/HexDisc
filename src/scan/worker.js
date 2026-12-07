const { parentPort, workerData } = require('node:worker_threads');
const { ids, classifier } = require('./categories');
const { openScan } = require('./platform');

const DETAIL_LIMIT = 20;
const PROGRESS_INTERVAL = 200;
const canceled = new Int32Array(workerData.cancelBuffer);
const cancelSignal = Symbol('canceled');
const classify = classifier(workerData);
const totals = ids.map(() => 0n);
const ranks = new Map(ids.map((id, index) => [id, index]));
const largest = ids.map(() => ({ files: [], folders: [] }));
const seenLinks = new Set();
let bytes = 0n;
let files = 0;
let directories = 0;
let skipped = 0;
let lastProgress = 0;
const issueExamples = [];

function checkCanceled() {
  if (Atomics.load(canceled, 0)) throw cancelSignal;
}

function reportProgress() {
  const now = performance.now();
  if (now - lastProgress < PROGRESS_INTERVAL) return;
  lastProgress = now;
  parentPort.postMessage({ type: 'progress', files, directories, bytes, skipped });
}

function recordIssue(path, code) {
  skipped++;
  if (issueExamples.length < 5) issueExamples.push({ path, code });
}

function keepLargest(list, path, bytes) {
  if (bytes === 0n) return;
  const index = list.findIndex((item) => item.bytes < bytes ||
    (item.bytes === bytes && item.path > path));
  if (index < 0 && list.length === DETAIL_LIMIT) return;
  list.splice(index < 0 ? list.length : index, 0, { path, bytes });
  if (list.length > DETAIL_LIMIT) list.pop();
}

function accountFile(stats, path, subtotal) {
  files++;
  if (stats.nlink > 1n) {
    if (seenLinks.has(stats.ino)) return;
    seenLinks.add(stats.ino);
  }
  const index = ranks.get(classify(path));
  const allocated = stats.blocks * 512n;
  subtotal[index] += allocated;
  totals[index] += allocated;
  bytes += allocated;
  keepLargest(largest[index].files, path, allocated);
}

async function walk(source, node, isRoot = false) {
  const subtotal = ids.map(() => 0n);
  const displayPath = source.displayPath(node.path);
  directories++;
  reportProgress();

  try {
    const dir = await source.list(node);
    for await (const entry of dir) {
      checkCanceled();
      reportProgress();
      const childPath = source.childPath(node, entry);
      const childDisplay = source.displayPath(childPath);

      try {
        const child = await source.openChild(node, entry, childPath);
        if (!child) continue;
        try {
          if (child.stats.isFile()) accountFile(child.stats, childDisplay, subtotal);
          if (child.stats.isDirectory()) {
            const childTotals = await walk(source, child);
            for (let index = 0; index < ids.length; index++) subtotal[index] += childTotals[index];
          }
        } finally {
          await source.close(child);
        }
      } catch (error) {
        if (!error.code) throw error;
        recordIssue(childDisplay, error.code);
      }
    }
  } catch (error) {
    if (!error.code) throw error;
    recordIssue(displayPath, error.code);
  }
  if (!isRoot) {
    for (let index = 0; index < ids.length; index++) {
      keepLargest(largest[index].folders, displayPath, subtotal[index]);
    }
  }
  return subtotal;
}

async function scan() {
  const { volume } = workerData;
  checkCanceled();
  const source = await openScan(volume);
  const { root } = source;
  try {
    if (root.stats.isDirectory()) {
      await walk(source, root, true);
    } else if (root.stats.isFile()) {
      accountFile(root.stats, source.displayPath(root.path), ids.map(() => 0n));
    } else {
      throw new Error('La raíz del montaje no se puede escanear.');
    }
    checkCanceled();

    const { capacity, topologyChanged } = await source.finish();
    checkCanceled();
    parentPort.postMessage({
      type: 'result',
      capacity,
      categories: ids.map((id, index) => ({ id, bytes: totals[index], ...largest[index] })),
      measured: bytes,
      files,
      directories,
      skipped,
      issueExamples,
      limitedRoot: volume.limitedRoot,
      topologyChanged,
    });
  } finally {
    await source.close(root);
  }
}

scan().catch((error) => {
  if (error === cancelSignal) parentPort.postMessage({ type: 'canceled' });
  else parentPort.postMessage({ type: 'error', message: error.message });
});
