import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { copyFile, lstat, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseManifest, photoId, prepareAlbum, assertAssetSize } from './photos-lib.mjs';

const origin = 'https://lt-photos.wangletao.workers.dev';
const cache = '.cache/lt-photos';

async function request(path, type) {
  const response = await fetch(origin + path, {
    redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(30000),
  }).catch(() => { throw new Error(`无法连接 ${origin}，请检查网络和 HTTPS_PROXY 设置。`); });
  if (!response.ok || response.headers.get('content-type')?.split(';')[0] !== type) {
    throw new Error(`读取 ${path} 失败（HTTP ${response.status}），请检查相册站点。`);
  }
  assertAssetSize(path, Number(response.headers.get('content-length')));
  const buffer = Buffer.from(await response.arrayBuffer());
  assertAssetSize(path, buffer.length);
  return buffer;
}

async function liveIndex() {
  return parseManifest((await request('/photos.json', 'application/json')).toString('utf8'));
}

async function oldPair(item, download, directory) {
  const get = async path => {
    const local = join(directory, path.slice(1));
    try {
      const info = await lstat(local);
      if (!info.isFile()) throw new Error('相册缓存文件类型无效。');
      assertAssetSize(path, info.size);
      return await readFile(local);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      return download(path, 'image/webp');
    }
  };
  const large = await get(item.large);
  const thumb = await get(item.thumb);
  if (photoId(item.album, large, thumb) !== item.id) {
    throw new Error(`旧照片「${item.title}」校验失败，请检查本地缓存与线上资源。`);
  }
  return { large, thumb };
}

// Workers replaces the entire static version on deploy. Build a fresh snapshot
// from the live index, never from the unfiltered contents of a user's folder.
export async function stageGallery({ album, previous, site, directory = cache, download = request, root = 'photos' }) {
  const save = async (key, bytes) => {
    const file = join(site, key);
    await mkdir(resolve(file, '..'), { recursive: true });
    await writeFile(file, bytes, { flag: 'wx' });
  };
  const { batch, index } = await prepareAlbum(root, album, previous, save);
  const prepared = new Set(batch.map(item => item.id));
  for (const item of previous) {
    if (prepared.has(item.id)) continue;
    const { large, thumb } = await oldPair(item, download, directory);
    await save(item.large.slice(1), large);
    await save(item.thumb.slice(1), thumb);
  }
  for (const file of ['index.html', '_headers']) {
    const bytes = await readFile(join(import.meta.dirname, '..', 'gallery/static', file));
    assertAssetSize(file, bytes.length);
    await save(file, bytes);
  }
  await save('photos.json', JSON.stringify(index, null, 2) + '\n');
  return { batch, index };
}

async function remember(site, index) {
  for (const { id, large, thumb } of index) {
    const folder = join(cache, 'media', id);
    await mkdir(folder, { recursive: true });
    for (const key of [large, thumb]) {
      const path = key.slice(1);
      const temp = join(folder, randomUUID());
      await copyFile(join(site, path), temp);
      await rename(temp, join(cache, path));
    }
  }
}

async function verify(index, batch) {
  for (let attempt = 0; attempt < 8; attempt++) {
    if (attempt) await delay(3000);
    if (JSON.stringify(await liveIndex()) !== JSON.stringify(index)) continue;
    for (const item of batch) {
      const large = await request(item.large, 'image/webp');
      const thumb = await request(item.thumb, 'image/webp');
      if (photoId(item.album, large, thumb) !== item.id) throw new Error('线上照片内容校验失败。');
    }
    return;
  }
  throw new Error('线上目录尚未更新，稍后重试即可核对，重复照片会自动跳过。');
}

export async function publishAlbum(album, publish) {
  await mkdir(cache, { recursive: true });
  const lock = join(cache, 'publishing');
  try { await mkdir(lock); } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    throw new Error('有相册任务正在执行。如果上次意外退出，请确认没有发布进程再清理空的 publishing 目录。');
  }
  let site;
  try {
    const previous = await liveIndex();
    site = await mkdtemp(join(cache, 'stage-'));
    const { batch, index } = await stageGallery({ album, previous, site });
    const added = index.length - previous.length;
    console.log(`「${album}」本批 ${batch.length} 张，新增 ${added} 张。合计 ${index.length} / 9998 张。`);
    if (publish && !added) {
      await verify(index, batch);
      console.log('照片已在线，内容一致，已跳过重复部署。');
      return;
    }
    if (publish && JSON.stringify(await liveIndex()) !== JSON.stringify(previous)) {
      throw new Error('准备期间线上相册发生变动，已停止部署，请重试。');
    }
    const command = [
      resolve('node_modules/wrangler/bin/wrangler.js'), 'deploy',
      '--config', resolve('gallery/wrangler.jsonc'), '--assets', resolve(site),
      '--name', 'lt-photos', '--no-autoconfig',
    ];
    if (!publish) command.push('--dry-run');
    try {
      execFileSync(process.execPath, command, { stdio: 'inherit' });
    } catch {
      throw new Error('部署未完成，请查看上方提示。首次发布前请运行 npm run photos:login。');
    }
    if (!publish) {
      console.log('预演结束，没有上传文件。');
      return;
    }
    await verify(index, batch);
    console.log('照片已验证。前往 https://myblog.wangletao.workers.dev/photos/ 浏览。');
    await remember(site, index).catch(() => console.warn('本地缓存更新失败，下次会从线上恢复。'));
  } finally {
    if (site) await rm(site, { force: true, recursive: true });
    await rm(lock, { recursive: true, force: true });
  }
}
