import { createHash, randomUUID } from 'node:crypto';
import { lstat, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import { join, parse } from 'node:path';
import { HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import sharp from 'sharp';

function resize(source, max, quality) {
  // Sharp drops EXIF, XMP and other metadata by default. Apply orientation first.
  return sharp(source).rotate()
    .resize({ width: max, height: max, fit: 'inside', withoutEnlargement: true })
    .webp({ quality }).toBuffer({ resolveWithObject: true });
}

async function photo(folder, album, name) {
  const source = await readFile(join(folder, name));
  const { data: large, info } = await resize(source, 2400, 86);
  const { data: thumb } = await resize(source, 600, 76);
  const id = createHash('sha256').update(album).update('\0').update(large).update(thumb).digest('hex');
  const entry = {
    id, album, title: parse(name).name.normalize('NFC'),
    width: info.width, height: info.height,
    thumb: `/media/${id}/thumb.webp`, large: `/media/${id}/large.webp`,
  };
  return { entry, large, thumb };
}

// Keep only one photo's source and variants in memory at a time.
// Only return a new index once all uploads have been verified.
export async function prepareAlbum(root, album, previous, save) {
  if (!album?.trim() || /^[.]/.test(album) || /[\/\\\x00-\x1F]/.test(album)) {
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

  const existing = new Set(previous.map(item => item.id));
  const batch = new Map();
  for (const file of files) {
    const { entry, thumb, large } = await photo(folder, album.normalize('NFC'), file);
    if (batch.has(entry.id)) continue;
    await save(entry.thumb.slice(1), thumb);
    await save(entry.large.slice(1), large);
    batch.set(entry.id, entry);
  }
  const photos = [...batch.values()];
  const additions = photos.filter(entry => !existing.has(entry.id));
  return { batch: photos, index: [...additions, ...previous] };
}

export function connectR2(env) {
  for (const key of ['CLOUDFLARE_ACCOUNT_ID', 'R2_BUCKET', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY']) {
    if (!env[key]) throw new Error(`请在 .env.local 设置 ${key}。`);
  }
  if (!/^[a-f\d]{32}$/i.test(env.CLOUDFLARE_ACCOUNT_ID)) throw new Error('Cloudflare 账户 ID 格式有误。');
  const client = new S3Client({
    endpoint: `https://${env.CLOUDFLARE_ACCOUNT_ID}.r2.cloudflarestorage.com`,
    region: 'auto',
    credentials: { accessKeyId: env.R2_ACCESS_KEY_ID, secretAccessKey: env.R2_SECRET_ACCESS_KEY },
    requestChecksumCalculation: 'WHEN_REQUIRED',
  });
  return writer(client, env.R2_BUCKET);
}

export function writer(client, bucket) {
  return async (key, data) => {
    const params = { Bucket: bucket, Key: key };
    const digest = createHash('sha256').update(data).digest('hex');
    const head = () => client.send(new HeadObjectCommand(params));
    let object;
    try {
      object = await head();
    } catch (error) {
      if (error.$metadata?.httpStatusCode !== 404) throw error;
      await client.send(new PutObjectCommand({
        ...params, Body: data, ContentType: 'image/webp', Metadata: { sha256: digest },
      }));
      object = await head();
    }
    if (object.ContentLength !== data.length || object.Metadata?.sha256 !== digest) {
      throw new Error(`R2 校验失败，已停止发布 ${key}。`);
    }
  };
}

export async function replaceIndex(file, before, after) {
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, after, { flag: 'wx' });
    if (await readFile(file, 'utf8') !== before) throw new Error('上传期间相册索引发生变化，请重试。');
    await rename(temporary, file);
  } finally {
    await unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; });
  }
}
