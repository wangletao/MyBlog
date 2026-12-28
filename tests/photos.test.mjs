import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFile, mkdtemp, mkdir, writeFile, readFile, rm, symlink, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { prepareAlbum, replaceIndex, writer } from '../scripts/photos-lib.mjs';
import { galleryHandler } from '../worker/photos.js';

const album = '周末散步';
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'lt-photos-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const folder = join(root, album);
  await mkdir(folder);
  return { root, folder };
}

const picture = (background, width = 60, height = 80) =>
  sharp({ create: { width, height, channels: 3, background } });

test('默认命令在本地预览，不需要密钥，不改索引', async t => {
  const { root } = await fixture(t);
  await mkdir(join(root, 'scripts'));
  await mkdir(join(root, 'src/data'), { recursive: true });
  await mkdir(join(root, 'photos', album), { recursive: true });
  const manifest = join(root, 'src/data/photos.json');
  await writeFile(manifest, '[]');
  await picture('gold').png().toFile(join(root, 'photos', album, '雨后.png'));
  await symlink(new URL('../node_modules', import.meta.url), join(root, 'node_modules'), 'junction');
  for (const script of ['photos.mjs', 'photos-lib.mjs']) {
    await copyFile(new URL('../scripts/' + script, import.meta.url), join(root, 'scripts', script));
  }
  const output = execFileSync(process.execPath, ['scripts/photos.mjs', album], {
    cwd: root, encoding: 'utf8', env: {},
  });
  assert.match(output, /公开标题 雨后/);
  assert.equal(await readFile(manifest, 'utf8'), '[]');
});

test('照片按方向转正、移除 GPS 和其他 EXIF，原图不变', async t => {
  const { root, folder } = await fixture(t);
  const input = await picture('orange', 3000, 1500).withMetadata({ orientation: 6 })
    .withExif({ IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '10/1 0/1 0/1' } }).jpeg().toBuffer();
  const { exif } = await sharp(input).metadata();
  // Exif tag 0x8825 points to the GPS directory, with byte order set by the encoder.
  assert.ok(exif.includes(Buffer.from([0x25, 0x88])) || exif.includes(Buffer.from([0x88, 0x25])));
  await writeFile(join(folder, '江畔.jpeg'), input);
  const objects = new Map();
  const { index: [photo] } = await prepareAlbum(root, album, [], (key, data) => objects.set(key, data));
  assert.equal(photo.album, album);
  assert.equal(photo.title, '江畔');
  assert.deepEqual([photo.width, photo.height], [1200, 2400]);
  assert.equal(objects.size, 2);
  for (const [key, data] of objects) {
    const meta = await sharp(data).metadata();
    assert.equal(meta.exif, undefined);
    assert.equal(meta.xmp, undefined);
    assert.equal(meta.format, 'webp');
    assert.equal(meta.height, key === photo.thumb.slice(1) ? 600 : 2400);
    assert.match(key, /^media\/[a-f0-9]{64}\/(?:thumb|large)\.webp$/);
  }
  assert.deepEqual(await readFile(join(folder, '江畔.jpeg')), input);
});

test('第六张中断后只补传缺失文件，重复发布无重复记录，移除本地文件保留线上索引', async t => {
  const { root, folder } = await fixture(t);
  for (let i = 1; i <= 12; i++) {
    await picture({ r: i * 20, g: 10, b: 10 }).png().toFile(join(folder, `${i}.png`));
  }
  await writeFile(join(folder, '.隐藏.png'), 'skip');
  await symlink(join(folder, '1.png'), join(folder, '链接.png'));
  const previous = [];
  const objects = new Map();
  let writes = 0;
  let interrupt = true;
  const upload = writer({
    async send({ input }) {
      if (input.Body) {
        if (interrupt && writes === 10) throw new Error('模拟中断');
        writes++;
        objects.set(input.Key, { ContentLength: input.Body.length, Metadata: input.Metadata });
        return {};
      }
      if (objects.has(input.Key)) return objects.get(input.Key);
      throw Object.assign(new Error('缺失'), { $metadata: { httpStatusCode: 404 } });
    },
  }, 'test');

  await assert.rejects(prepareAlbum(root, album, previous, upload), /模拟中断/);
  assert.deepEqual(previous, []);
  assert.equal(writes, 10);
  interrupt = false;
  const { index } = await prepareAlbum(root, album, previous, upload);
  assert.equal(index.length, 12);
  assert.equal(writes, 24);
  assert.equal(new Set(index.map(item => item.id)).size, 12);
  await unlink(join(folder, '1.png'));
  assert.deepEqual((await prepareAlbum(root, album, index, upload)).index, index);
  assert.equal(writes, 24);
  objects.get(index[1].large.slice(1)).ContentLength++;
  await assert.rejects(prepareAlbum(root, album, index, upload), /校验失败/);
  assert.equal(writes, 24);
});

test('拒绝目录穿越和符号链接，禁止覆盖并发修改的索引', async t => {
  const { root, folder } = await fixture(t);
  await assert.rejects(prepareAlbum(root, '..', []), /文件夹/);
  await symlink(folder, join(root, '替身'));
  await assert.rejects(prepareAlbum(root, '替身', []), /符号链接/);
  const path = join(root, 'index.json');
  await writeFile(path, '[]');
  await replaceIndex(path, '[]', '[1]');
  await assert.rejects(replaceIndex(path, '[]', '[2]'), /发生变化/);
  assert.equal(await readFile(path, 'utf8'), '[1]');
});

test('Worker 仅公开索引中的两种图，拒绝写入、未发布内容和原图，转交静态请求', async () => {
  const base = '/media/' + 'a'.repeat(64);
  const thumb = base + '/thumb.webp';
  const large = base + '/large.webp';
  const serve = galleryHandler([{ thumb, large }]);
  const object = { size: 3, httpEtag: '"test"', body: 'pic' };
  const reads = [];
  const env = {
    ASSETS: { fetch: () => new Response('page') },
    PHOTOS: { get(key) { reads.push(key); return object; }, head: () => object },
  };
  const request = (path, method) => new Request('https://blog.example' + path, { method });
  assert.equal(await (await serve(request('/photos/'), env)).text(), 'page');
  assert.equal((await serve(request(base + '/original.jpg'), env)).status, 404);
  assert.equal((await serve(request(large.replace('aaa', 'bbb')), env)).status, 404);
  assert.equal((await serve(request(large, 'POST'), env)).status, 405);
  assert.equal((await serve(request(thumb), {})).status, 503);
  assert.equal((await galleryHandler([])(request(thumb), env)).status, 404);
  const head = await serve(request(large, 'HEAD'), env);
  assert.equal(head.headers.get('content-length'), '3');
  assert.equal(head.body, null);
  assert.deepEqual(reads, []);
  for (const url of [thumb, large]) {
    const result = await serve(request(url), env);
    assert.equal(result.headers.get('content-type'), 'image/webp');
    assert.equal(await result.text(), 'pic');
  }
  assert.deepEqual(reads, [thumb.slice(1), large.slice(1)]);
});
