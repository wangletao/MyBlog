import { createHash } from 'node:crypto';
import { lstat, readFile, readdir } from 'node:fs/promises';
import { join, parse } from 'node:path';
import sharp from 'sharp';

// Leave room for photos.json, index.html and _headers on the gallery Worker.
const maxPhotos = Math.floor((20_000 - 3) / 2);
const fields = ['id', 'album', 'title', 'width', 'height', 'thumb', 'large'];
const validLabel = value => typeof value === 'string' && value.trim() && !/[\/\\\x00-\x1F]/.test(value);
const validDimension = value => Number.isInteger(value) && value > 0 && value <= 2400;

export function assertAssetSize(key, bytes) {
  if (!Number.isSafeInteger(bytes) || bytes < 0 || bytes > 25 * 1024 ** 2) {
    throw new Error(`${key} 大小无效，单个静态文件不得超过 25 MiB。`);
  }
}

function checkCount(count) {
  if (count > maxPhotos) throw new Error(`相册最多可放 ${maxPhotos} 张照片，静态文件总数上限为 20,000。`);
}

// Validate paths before using a downloaded manifest to read, fetch or write files.
export function validateManifest(index) {
  if (!Array.isArray(index)) throw new Error('相册索引必须是数组。');
  checkCount(index.length);
  const seen = new Set();
  for (const [i, item] of index.entries()) {
    if (!item || typeof item !== 'object' || Object.keys(item).length !== fields.length ||
        !fields.every(key => Object.hasOwn(item, key)) ||
        typeof item.id !== 'string' || !/^[a-f0-9]{64}$/.test(item.id) ||
        !validLabel(item.album) || !validLabel(item.title) ||
        !validDimension(item.width) || !validDimension(item.height) ||
        item.thumb !== `/media/${item.id}/thumb.webp` || item.large !== `/media/${item.id}/large.webp`) {
      throw new Error(`相册索引第 ${i + 1} 项的字段或路径无效。`);
    }
    if (seen.has(item.id)) throw new Error('相册索引包含重复的照片 ID。');
    seen.add(item.id);
  }
  assertAssetSize('photos.json', Buffer.byteLength(JSON.stringify(index, null, 2)) + 1);
  return index;
}

export function parseManifest(text) {
  assertAssetSize('photos.json', Buffer.byteLength(text));
  return validateManifest(JSON.parse(text));
}

export function photoId(album, large, thumb) {
  return createHash('sha256').update(album).update('\0').update(large).update(thumb).digest('hex');
}

function resize(source, max, quality) {
  // Apply orientation before Sharp strips EXIF, XMP and other metadata.
  return sharp(source).rotate()
    .resize({ width: max, height: max, fit: 'inside', withoutEnlargement: true })
    .webp({ quality }).toBuffer({ resolveWithObject: true });
}

async function photo(folder, album, name) {
  const source = await readFile(join(folder, name));
  const { data: large, info } = await resize(source, 2400, 86);
  const { data: thumb } = await resize(source, 600, 76);
  const id = photoId(album, large, thumb);
  const entry = {
    id, album, title: parse(name).name.normalize('NFC'),
    width: info.width, height: info.height,
    thumb: `/media/${id}/thumb.webp`, large: `/media/${id}/large.webp`,
  };
  return { entry, large, thumb };
}

// Stage one photo at a time. A failed batch never modifies the previous index.
export async function prepareAlbum(root, album, previous, save) {
  validateManifest(previous);
  if (!validLabel(album) || album.startsWith('.')) {
    throw new Error('请指定 photos 下的一个相册文件夹名称。');
  }
  const folder = join(root, album);
  if (!(await lstat(root)).isDirectory() || !(await lstat(folder)).isDirectory()) {
    throw new Error('请使用本地相册目录，不能使用符号链接。');
  }
  const files = (await readdir(folder, { withFileTypes: true }))
    .filter(file => file.isFile() && !file.name.startsWith('.') && /\.(jpe?g|png|webp|avif)$/i.test(file.name))
    .map(file => file.name)
    .sort((a, b) => a.localeCompare(b, 'zh', { numeric: true }));
  if (!files.length) throw new Error('相册内没有支持的照片。请使用 JPEG、PNG、WebP 或 AVIF。');

  const existing = new Map(previous.map(item => [item.id, item]));
  const batch = new Map();
  const additions = [];
  for (const file of files) {
    const { entry, thumb, large } = await photo(folder, album.normalize('NFC'), file);
    if (batch.has(entry.id)) continue;
    if (!existing.has(entry.id)) additions.push(entry);
    checkCount(previous.length + additions.length);
    assertAssetSize(entry.thumb, thumb.length);
    assertAssetSize(entry.large, large.length);
    await save(entry.thumb.slice(1), thumb);
    await save(entry.large.slice(1), large);
    batch.set(entry.id, existing.get(entry.id) ?? entry);
  }
  return { batch: [...batch.values()], index: validateManifest([...additions, ...previous]) };
}
