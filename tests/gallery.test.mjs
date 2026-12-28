import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import sharp from 'sharp';
import { stageGallery } from '../scripts/photos-publish.mjs';
import { parseManifest } from '../scripts/photos-lib.mjs';

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'lt-gallery-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const [album, background] of [['春', 'green'], ['秋', 'orange']]) {
    await mkdir(join(root, album));
    await sharp({create: {width: 60, height: 90, channels: 3, background}})
      .jpeg().toFile(join(root, album, '山.jpg'));
  }
  async function build(album, previous, download) {
    const site = await mkdtemp(join(root, 'site-'));
    const { index } = await stageGallery({root, album, previous, site, directory: join(root,'no-cache'), download});
    return { site, index };
  }
  const first = await build('春', []);
  return { first, build };
}

test('换电脑发布第二本相册时从线上恢复旧图，只发布目录、入口、响应头和两个尺寸', async t => {
  const { first, build } = await fixture(t);
  const loaded = [];
  const { site, index } = await build('秋', first.index, path => {
    loaded.push(path);
    return readFile(join(first.site, path.slice(1)));
  });
  assert.deepEqual(index.map(photo => photo.album), ['秋', '春']);
  assert.deepEqual(loaded, [first.index[0].large,first.index[0].thumb]);
  assert.deepEqual(parseManifest(await readFile(join(site, 'photos.json'), 'utf8')), index);
  assert.deepEqual((await readdir(site)).sort(), ['_headers','index.html','media','photos.json']);
  for (const { id } of index) {
    assert.deepEqual((await readdir(join(site,'media',id))).sort(), ['large.webp','thumb.webp']);
  }
  assert.match(await readFile(join(site,'_headers'),'utf8'), /Access-Control-Allow-Origin: \*/);
});

test('缺图或内容损坏时停止组装，原目录保持不变', async t => {
  const { first, build } = await fixture(t);
  const before = await readFile(join(first.site,'photos.json'));
  await assert.rejects(build('秋', first.index, () => Buffer.from('damaged')), /校验失败/);
  await assert.rejects(build('秋', first.index, () => {throw new Error('HTTP 404')}), /404/);
  assert.deepEqual(await readFile(join(first.site,'photos.json')),before);
});

test('重复处理已有相册不会增加文件或带入其他本地文件', async t => {
  const { first, build } = await fixture(t);
  await writeFile(join(first.site,'unexpected.txt'),'unrelated');
  const second = await build('春',first.index,() => assert.fail('不需要下载重复照片'));
  assert.deepEqual(second.index,first.index);
  assert.equal((await readdir(second.site)).includes('unexpected.txt'),false);
});
