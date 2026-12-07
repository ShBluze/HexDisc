const labels = {
  photos: 'Fotos', videos: 'Vídeos', audio: 'Audio', documents: 'Documentos',
  games: 'Videojuegos', programs: 'Programas', config: 'Configuración',
  ai: 'IA', downloads: 'Descargas', other: 'Otros', free: 'Libre', unallocated: 'Sin desglosar',
};
const blockCount = 500;
const numberFormat = new Intl.NumberFormat('es');
const decimalFormat = new Intl.NumberFormat('es', { maximumFractionDigits: 1 });
const percentFormat = new Intl.NumberFormat('es', { style: 'percent', maximumFractionDigits: 2 });
const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB', 'EB'];
const byId = (id) => document.getElementById(id);
const grid = byId('grid');
let activeCategory;
let selectedMount;

function formatBytes(bytes) {
  let divisor = 1n;
  let unit = 0;
  while (unit < units.length - 1 && bytes >= divisor * 1000n) {
    divisor *= 1000n;
    unit++;
  }
  if (unit === 0) return `${numberFormat.format(bytes)} B`;
  const tenths = (bytes * 10n + divisor / 2n) / divisor;
  return `${decimalFormat.format(Number(tenths) / 10)} ${units[unit]}`;
}

function share(bytes, total) {
  if (total === 0n) return '—';
  if (bytes > 0n && bytes * 10000n < total) return '< 0,01 %';
  return percentFormat.format(Number((bytes * 10000n + total / 2n) / total) / 10000);
}

function setStatus(text, warning = false) {
  const status = byId('status');
  status.textContent = text;
  status.dataset.warning = warning;
}

function setBusy(busy, scanning = false) {
  byId('choose-file').disabled = busy;
  byId('choose-folder').disabled = busy;
  byId('cancel').hidden = !scanning;
  byId('cancel').disabled = false;
}

function showCapacity({ total, used, available }) {
  for (const [id, bytes] of Object.entries({ total, used, available })) {
    byId(id).textContent = formatBytes(bytes);
  }
  byId('free-space-value').textContent = formatBytes(available);
  byId('volume').hidden = false;
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function staggerHexRows() {
  if (grid.clientWidth === 0 || !grid.children.length) return;
  const columns = getComputedStyle(grid).gridTemplateColumns.split(' ').length;
  for (let index = 0; index < grid.children.length; index++) {
    grid.children[index].classList.toggle('block--offset', Math.floor(index / columns) % 2 === 1);
  }
}

new ResizeObserver(staggerHexRows).observe(grid);

function drawGrid(rows, denominator) {
  grid.replaceChildren();
  if (denominator === 0n) return;

  // Largest remainder rounding preserves the total number of blocks.
  const counts = rows.map(({ weight }, order) => {
    const scaled = weight * BigInt(blockCount);
    return { order, count: Number(scaled / denominator), remainder: scaled % denominator };
  });
  const remaining = blockCount - counts.reduce((sum, { count }) => sum + count, 0);
  const ranked = [...counts].sort((a, b) => {
    if (a.remainder === b.remainder) return a.order - b.order;
    return a.remainder > b.remainder ? -1 : 1;
  });
  for (let index = 0; index < remaining; index++) ranked[index].count++;
  const blocks = document.createDocumentFragment();
  for (const { order, count } of counts) {
    for (let index = 0; index < count; index++) {
      blocks.append(element('span', `block ${rows[order].id}`));
    }
  }
  grid.append(blocks);
}

function showItems(id, items) {
  const list = byId(id);
  list.replaceChildren();
  if (items.length === 0) list.append(element('li', 'muted', 'Sin elementos con espacio asignado.'));
  for (const { path, bytes } of items) {
    const item = element('li');
    item.append(element('span', 'item-path', path), element('span', 'item-size', formatBytes(bytes)));
    list.append(item);
  }
}

function showDetails(row) {
  activeCategory = activeCategory === row.id ? undefined : row.id;
  for (const button of byId('legend').querySelectorAll('button')) {
    button.setAttribute('aria-expanded', String(button.dataset.category === activeCategory));
  }
  byId('details').hidden = !activeCategory;
  if (!activeCategory) return;
  byId('details-heading').textContent = labels[row.id];
  showItems('largest-files', row.files);
  showItems('largest-folders', row.folders);
  byId('details-heading').focus();
}

function showLegend(rows, total) {
  const legend = byId('legend');
  legend.replaceChildren();
  for (const row of rows) {
    const item = element('li');
    const entry = element(row.files ? 'button' : 'div', 'legend-row');
    if (row.files) {
      entry.type = 'button';
      entry.dataset.category = row.id;
      entry.setAttribute('aria-expanded', 'false');
      entry.setAttribute('aria-controls', 'details');
      entry.addEventListener('click', () => showDetails(row));
    }
    const swatch = element('span', `swatch ${row.id}`);
    swatch.setAttribute('aria-hidden', 'true');
    entry.append(swatch, element('span', null, labels[row.id]),
      element('span', 'legend-value', `${formatBytes(row.bytes)} · ${share(row.bytes, total)}`));
    item.append(entry);
    legend.append(item);
  }
}

function showResult(result) {
  showCapacity(result.capacity);
  const { total, used, available } = result.capacity;
  const reserved = total - used - available;
  const overcount = result.measured > used;
  const unallocated = reserved + (overcount ? 0n : used - result.measured);
  const scale = overcount ? result.measured : 1n;
  const rows = result.categories.map((row) => ({
    ...row,
    weight: row.bytes * (overcount ? used : 1n),
  }));
  rows.push({ id: 'free', bytes: available, weight: available * scale },
    { id: 'unallocated', bytes: unallocated, weight: unallocated * scale });

  const note = byId('chart-note');
  note.hidden = !overcount && total !== 0n;
  note.textContent = total === 0n ? 'Este volumen no informa una capacidad medible.' :
    'La suma del escaneo supera el espacio usado que informa el volumen. La cuadrícula ajusta las proporciones al espacio usado; la leyenda muestra los valores medidos.';
  drawGrid(rows, total * scale);
  showLegend(rows, total);
  byId('breakdown').hidden = false;
  staggerHexRows();

  const issues = [];
  if (result.limitedRoot) issues.push('El montaje solo expone una parte del sistema de archivos.');
  if (result.topologyChanged) issues.push('La tabla de montajes cambió durante el recorrido.');
  if (result.skipped) {
    issues.push(`Rutas omitidas por errores de lectura o cambios: ${numberFormat.format(result.skipped)}.`);
    for (const { path, code } of result.issueExamples) issues.push(`${path} (${code})`);
  }
  byId('issue-list').replaceChildren(...issues.map((issue) => element('li', null, issue)));
  byId('issues').hidden = issues.length === 0;
  const summary = `${numberFormat.format(result.files)} archivos revisados · ${formatBytes(result.measured)} atribuidos`;
  setStatus(`${issues.length ? 'Resultado parcial' : 'Escaneo completado'}: ${summary}.`, issues.length > 0);
}

async function choose(select) {
  setBusy(true);
  const previousStatus = byId('status').textContent;
  const previousWarning = byId('status').dataset.warning === 'true';
  setStatus('Selecciona una ruta en el diálogo.');
  try {
    if (!await select()) {
      setBusy(false);
      setStatus(previousStatus, previousWarning);
    }
  } catch (error) {
    setBusy(false);
    setStatus(error.message.replace(/^Error invoking remote method '[^']+': Error: /, ''), true);
  }
}

byId('choose-file').addEventListener('click', () => choose(window.disk.chooseFile));
byId('choose-folder').addEventListener('click', () => choose(window.disk.chooseFolder));
byId('cancel').addEventListener('click', async () => {
  byId('cancel').disabled = true;
  setStatus('Cancelando el escaneo…');
  try {
    await window.disk.cancel();
  } catch (error) {
    byId('cancel').disabled = false;
    setStatus(`No se pudo cancelar: ${error.message}`, true);
  }
});

window.disk.onUpdate((message) => {
  switch (message.type) {
    case 'started': {
      activeCategory = undefined;
      selectedMount = message.mountPoint;
      const freeSpaceVolume = byId('free-space-volume');
      freeSpaceVolume.textContent = `Volumen: ${selectedMount}`;
      freeSpaceVolume.title = selectedMount;
      byId('breakdown').hidden = true;
      byId('details').hidden = true;
      byId('issues').hidden = true;
      byId('mount-point').textContent = message.mountPoint;
      const scanRoot = byId('scan-root');
      scanRoot.hidden = message.scanRoot === message.mountPoint;
      scanRoot.textContent = `Raíz del escaneo: ${message.scanRoot}`;
      showCapacity(message.capacity);
      setBusy(true, true);
      setStatus('Escaneando el volumen…');
      break;
    }
    case 'progress':
      if (!byId('cancel').disabled) {
        const skipped = message.skipped ? ` · ${numberFormat.format(message.skipped)} rutas omitidas` : '';
        setStatus(`Escaneando: ${numberFormat.format(message.files)} archivos · ${numberFormat.format(message.directories)} carpetas · ${formatBytes(message.bytes)} atribuidos${skipped}.`);
      }
      break;
    case 'result':
      setBusy(false);
      showResult(message);
      break;
    case 'canceled':
      setBusy(false);
      setStatus('Escaneo cancelado.');
      break;
    case 'error':
      setBusy(false);
      setStatus(`No se pudo completar el escaneo: ${message.message}`, true);
      break;
  }
});

window.disk.getSystemFreeSpace().then((available) => {
  if (selectedMount === undefined) byId('free-space-value').textContent = formatBytes(available);
}).catch(() => {
  if (selectedMount === undefined) byId('free-space-volume').textContent = 'Volumen del sistema no disponible';
});
