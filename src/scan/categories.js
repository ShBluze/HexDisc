const path = require('node:path');

const ids = ['photos', 'videos', 'audio', 'documents', 'games', 'programs', 'config', 'ai', 'downloads', 'other'];
const extensionGroups = {
  photos: 'avif bmp gif heic heif ico jpeg jpg jxl png raw cr2 cr3 dng nef arw svg tif tiff webp xcf',
  videos: 'avi flv m2ts m4v mkv mov mp4 mpeg mpg ts webm wmv',
  audio: 'aac aiff alac flac m4a mp3 ogg opus wav wma',
  documents: 'csv doc docx epub html md odf odp ods odt pdf ppt pptx rtf tex txt xls xlsx',
  games: 'nes snes sfc gbc gba n64 nds rom',
  programs: 'appimage apk deb dll exe flatpak jar msi rpm snap so',
  config: 'cfg conf desktop env ini service toml yaml yml',
  ai: 'ggml gguf onnx safetensors tflite',
};
const extensions = new Map();
for (const [category, list] of Object.entries(extensionGroups)) {
  for (const extension of list.split(' ')) extensions.set(`.${extension}`, category);
}
const programRoots = ['/usr/bin', '/usr/sbin', '/usr/lib', '/usr/libexec', '/usr/share', '/usr/local',
  '/opt', '/var/lib/flatpak', '/var/lib/snapd', '/bin', '/sbin', '/lib', '/lib64', '/snap'];

function within(file, root) {
  return root && (file === root || file.startsWith(root.endsWith('/') ? root : `${root}/`));
}

function classifier({ downloads, ollamaModels, platform = process.platform }) {
  const windows = platform === 'win32';
  const normalize = (value) => windows && value ? value.replaceAll('\\', '/').toLowerCase() : value;
  const downloadsPath = normalize(downloads);
  const modelsPath = normalize(ollamaModels);
  return (filePath) => {
    const file = normalize(filePath);
    const segments = file.toLowerCase().split('/');
    const name = segments.pop();

    if (within(file, modelsPath) || /\/(?:\.ollama|ollama)\/models(?:\/|$)/i.test(file)) return 'ai';
    if (segments.includes('steamapps') || (windows && segments.includes('xboxgames')) ||
        /\/(?:\.steam\/steam|\.local\/share\/steam|\.var\/app\/com\.valvesoftware\.steam)(?:\/|$)/i.test(file)) return 'games';
    if (segments.includes('.config') || within(file, '/etc') ||
        (windows && /\/windows\/system32\/config\//.test(file))) return 'config';
    if (windows && /^[a-z]:\/(?:windows|program files(?: \(x86\))?|programdata)\//.test(file)) return 'programs';
    if (programRoots.some((root) => within(file, root)) ||
        /\/\.local\/(?:bin|share\/flatpak)(?:\/|$)/i.test(file)) return 'programs';
    if (within(file, downloadsPath) || segments.includes('downloads') || segments.includes('descargas')) return 'downloads';
    if (name === '.env' || name.startsWith('.env.')) return 'config';
    return extensions.get(path.extname(name)) ?? 'other';
  };
}

module.exports = { ids, classifier };
