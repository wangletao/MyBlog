import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs, parseEnv } from 'node:util';
import { connectR2, prepareAlbum, replaceIndex } from './photos-lib.mjs';

const manifest = 'src/data/photos.json';
const repository = /^(?:https:\/\/github\.com\/|git@github\.com:)wangletao\/MyBlog(?:\.git)?$/i;
process.chdir(resolve(import.meta.dirname, '..'));

function git(...args) {
  try {
    return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  } catch {
    throw new Error(`git ${args[0]} 未完成。请检查 Git 登录、网络和本地提交，解决后重试。`);
  }
}

function preflight() {
  if (git('branch', '--show-current') !== 'main' || !repository.test(git('remote', 'get-url', '--push', '--all', 'origin'))) {
    throw new Error('只允许在 wangletao/MyBlog 的 main 分支发布。');
  }
  if (git('status', '--porcelain', '--', manifest)) {
    throw new Error('相册索引有未提交的修改，请先处理。');
  }
  const head = git('rev-parse', 'HEAD');
  const remote = git('ls-remote', '--exit-code', 'origin', 'refs/heads/main').split(/\s/)[0];
  // Allow retry after a failed push, never push unrelated local commits.
  if (head !== remote && !(git('rev-parse', 'HEAD^') === remote &&
      git('diff', '--name-only', remote, head) === manifest)) {
    throw new Error('本地与远程 main 不同步，请先处理其他提交。');
  }
  return { head, remote };
}

async function checkBinding(bucket) {
  // Read the same JSONC file that ships with the manifest on Workers Builds.
  const { default: ts } = await import('typescript');
  const file = 'wrangler.jsonc';
  const { config, error } = ts.parseConfigFileTextToJson(file, await readFile(file, 'utf8'));
  const binding = config?.r2_buckets?.find(item => item.binding === 'PHOTOS');
  if (error || binding?.bucket_name !== bucket || git('status', '--porcelain', '--', file)) {
    throw new Error('请先在 wrangler.jsonc 中把 PHOTOS 绑定到 R2_BUCKET 对应的桶，并提交和部署配置。');
  }
}

async function publish(previous, next, initial) {
  const { head, remote } = preflight();
  if (head !== initial.head || remote !== initial.remote) throw new Error('上传期间分支发生变化，请重试。');
  let revision = head;
  if (next !== previous) {
    if (head !== remote) throw new Error('上次推送未完成，请先推送本地相册提交。');
    await replaceIndex(manifest, previous, next);
    try {
      git('commit', '--only', '-m', '更新光影相册', '--', manifest);
    } catch (error) {
      if (git('rev-parse', 'HEAD') === head) await replaceIndex(manifest, next, previous);
      throw error;
    }
    revision = git('rev-parse', 'HEAD');
    if (git('rev-parse', 'HEAD^') !== head || git('diff', '--name-only', head, revision) !== manifest) {
      throw new Error('检测到额外的提交或文件，已停止推送。');
    }
  }
  if (revision !== remote) git('push', 'origin', `${revision}:refs/heads/main`);
}

async function verify(site, photos) {
  console.log('正在等待 Cloudflare 部署并验证线上图片…');
  const remaining = new Set(photos.flatMap(({ thumb, large }) => [thumb, large]));
  const deadline = Date.now() + 240_000;
  const request = (path, method) => fetch(new URL(path, site), {
    method, redirect: 'error', signal: AbortSignal.timeout(10_000),
  });
  while (Date.now() < deadline) {
    try {
      const page = await request('/photos/', 'GET');
      const html = await page.text();
      if (page.ok && photos.every(photo => html.includes(photo.thumb))) {
        for (const path of remaining) {
          const response = await request(path, 'HEAD');
          if (!response.ok || !response.headers.get('content-type')?.startsWith('image/webp')) break;
          remaining.delete(path);
        }
        if (!remaining.size) return;
      }
    } catch {
      // A build in progress or a temporary network error should not republish files.
    }
    await delay(8_000);
  }
  throw new Error('线上验证超时，请检查 Cloudflare 构建和 PHOTOS 绑定。可重跑同一命令验证。');
}

async function run() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    check: { type: 'boolean' }, publish: { type: 'boolean' },
  } });
  if (positionals.length !== 1 || (values.check && values.publish)) {
    throw new Error('用法：npm run photos -- "周末散步" [--check 或 --publish]');
  }
  const before = await readFile(manifest, 'utf8');
  const previous = JSON.parse(before);
  const local = values.publish && await readFile('.env.local', 'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return '';
  });
  const settings = { ...(local && parseEnv(local)), ...process.env };
  const upload = values.publish && connectR2(settings);
  if (values.publish) await checkBinding(settings.R2_BUCKET);
  const initial = values.publish && preflight();
  let total = 0;
  const { batch, index } = await prepareAlbum('photos', positionals[0], previous, async (key, data) => {
    if (upload) await upload(key, data);
    total += data.length;
  });
  console.log(`相册「${batch[0].album}」共 ${batch.length} 张，新增 ${index.length - previous.length} 张，展示图和缩略图共 ${(total / 1_000_000).toFixed(2)} MB。`);
  if (!values.publish) {
    console.log('公开标题', batch.map(photo => photo.title).join('、'));
    console.log('仅本地检查，没有上传或写入。确认后添加 --publish 发布。');
    return;
  }
  const next = index.length === previous.length ? before : JSON.stringify(index, null, 2) + '\n';
  await publish(before, next, initial);
  await verify(settings.SITE_URL || 'https://myblog.wangletao.workers.dev', batch);
  console.log('已验证公开相册和本批图片。');
}

run().catch(error => {
  let message = error.message;
  if (error.code === 'ENOENT') message = '找不到相册目录或照片。请检查 photos 下的文件夹和文件。';
  if (error.$metadata) message = `R2 请求失败（${error.name}），请检查上传权限和存储桶配置。`;
  console.error(message);
  process.exitCode = 1;
});
