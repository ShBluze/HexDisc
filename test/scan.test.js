const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { Worker } = require('node:worker_threads');
const { resolveSystemVolume, resolveVolume } = require('../src/scan/platform');

const isWindows = process.platform === 'win32';

function scan(volume, canceled = false) {
  const cancelBuffer = new SharedArrayBuffer(4);
  if (canceled) Atomics.store(new Int32Array(cancelBuffer), 0, 1);
  return new Promise((resolve, reject) => {
    const worker = new Worker(path.join(__dirname, '../src/scan/worker.js'), {
      workerData: { volume, cancelBuffer },
    });
    worker.on('message', (message) => {
      if (message.type === 'error') reject(new Error(message.message));
      if (message.type === 'result' || message.type === 'canceled') resolve(message);
    });
    worker.on('error', reject);
    worker.on('exit', (code) => reject(new Error(`Worker exited without a result (${code})`)));
  });
}

test('system volume reports capacity and available bytes', async () => {
  const { mountPoint, capacity } = await resolveSystemVolume();
  assert.ok(path.isAbsolute(mountPoint));
  assert.ok(capacity.total > 0n);
  assert.ok(capacity.used >= 0n && capacity.available >= 0n);
  assert.ok(capacity.used + capacity.available <= capacity.total);
});

test('volume worker classifies allocated bytes, ignores links and lists largest items', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'hexdisc-test-'));
  try {
    const root = path.join(temp, 'scan');
    const outside = path.join(temp, 'outside');
    const photos = path.join(root, 'photos');
    const downloads = path.join(root, 'Downloads');
    const models = path.join(downloads, '.ollama', 'models');
    await Promise.all([fs.mkdir(photos, { recursive: true }), fs.mkdir(models, { recursive: true }), fs.mkdir(outside)]);

    const photo = path.join(photos, 'foto-á.jpg');
    const model = path.join(models, 'foto.jpg');
    const audio = path.join(downloads, 'audio.mp3');
    const content = Buffer.alloc(16384, 1);
    await Promise.all([photo, model, audio, path.join(outside, 'outside.jpg')]
      .map((file) => fs.writeFile(file, content)));
    await fs.link(photo, path.join(photos, 'copia.jpg'));
    await fs.symlink(outside, path.join(root, 'linked-folder'), isWindows ? 'junction' : 'dir');

    const selected = await resolveVolume(photo);
    assert.equal((await resolveVolume(root)).mountPoint, selected.mountPoint);
    const rootStats = await fs.stat(root, { bigint: true });
    const volume = {
      ...selected,
      // Scan just the temporary fixture using the same platform traversal.
      scanPoint: isWindows ? root : Buffer.from(root).toString('latin1'),
      rootInode: rootStats.ino,
    };
    const result = await scan(volume);
    assert.equal(result.type, 'result');
    assert.equal(result.skipped, 0, JSON.stringify(result.issueExamples));
    assert.equal(result.files, 4);
    const categories = new Map(result.categories.map((category) => [category.id, category]));
    let expected = 0n;
    for (const [id, file] of [['photos', photo], ['ai', model], ['downloads', audio]]) {
      const bytes = (await fs.stat(file, { bigint: true })).blocks * 512n;
      const category = categories.get(id);
      assert.ok(bytes > 0n);
      assert.equal(category.bytes, bytes, id);
      assert.equal(category.files.length, 1, id);
      assert.equal(category.folders[0].bytes, bytes, id);
      expected += bytes;
    }
    assert.equal(result.measured, expected);
    assert.equal((await scan(volume, true)).type, 'canceled');
  } finally {
    await fs.rm(temp, { recursive: true, force: true });
  }
});
