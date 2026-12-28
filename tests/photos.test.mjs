import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFile, mkdtemp, mkdir, writeFile, readFile, rm, symlink, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { assertAssetSize, parseManifest, photoId, prepareAlbum, validateManifest } from '../scripts/photos-lib.mjs';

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

test('--check 在本地预览，无需已有相册或登录', async t => {
  const { root } = await fixture(t);
  await mkdir(join(root, 'scripts'));
  await mkdir(join(root, 'photos', album), { recursive: true });
  await picture('gold').png().toFile(join(root, 'photos', album, '雨后.png'));
  await symlink(new URL('../node_modules', import.meta.url), join(root, 'node_modules'), 'junction');
  for (const script of ['photos.mjs', 'photos-lib.mjs']) {
    await copyFile(new URL('../scripts/' + script, import.meta.url), join(root, 'scripts', script));
  }
  const output = execFileSync(process.execPath, ['scripts/photos.mjs', album, '--check'], {
    cwd: root, encoding: 'utf8', env: {},
  });
  assert.match(output, /雨后/);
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
  assert.equal(photo.id, photoId(album, objects.get(photo.large.slice(1)), objects.get(photo.thumb.slice(1))));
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

function entry(number = 1) {
  const id = number.toString(16).padStart(64, '0');
  return {
    id, title: '雪', album: '冬日', width: 320, height: 240,
    thumb: `/media/${id}/thumb.webp`, large: `/media/${id}/large.webp`,
  };
}

test('第六张中断后可重试，重复照片去重，移除本地文件保留线上记录', async t => {
  const { root, folder } = await fixture(t);
  for (let i = 1; i <= 12; i++) {
    await picture({ r: i * 20, g: 10, b: 10 }).png().toFile(join(folder, `${i}.png`));
  }
  await copyFile(join(folder, '1.png'), join(folder, '99.png'));
  await writeFile(join(folder, '.隐藏.png'), 'skip');
  await symlink(join(folder, '1.png'), join(folder, '链接.png'));
  const previous = [entry()];
  const objects = new Map();
  let interrupt = true;
  const save = async (key, bytes) => {
    if (interrupt && objects.size === 10) throw new Error('模拟中断');
    if (objects.has(key)) assert.deepEqual(bytes, objects.get(key));
    objects.set(key, bytes);
  };
  await assert.rejects(prepareAlbum(root, album, previous, save), /模拟中断/);
  assert.deepEqual(previous, [entry()]);
  assert.equal(objects.size, 10);
  interrupt = false;
  const { index, batch } = await prepareAlbum(root, album, previous, save);
  assert.equal(objects.size, 24);
  assert.equal(batch.length, 12);
  assert.deepEqual(index, [...batch, entry()]);
  assert.deepEqual(batch.map(item => item.title), Array.from({ length: 12 }, (_, i) => String(i + 1)));
  assert.deepEqual(parseManifest(JSON.stringify(index)), index);

  await unlink(join(folder, '1.png'));
  await unlink(join(folder, '99.png'));
  index[2].title = '修改过的公开标题';
  const retry = await prepareAlbum(root, album, index, save);
  assert.equal(retry.batch.length, 11);
  assert.deepEqual(retry.index, index);
  assert.equal(objects.size, 24);
});

test('相同内容跨相册独立，修改任意一种展示图都会改变 ID', async t => {
  const { root, folder } = await fixture(t);
  const other = '西湖';
  await mkdir(join(root, other));
  const source = await picture('blue').png().toBuffer();
  await writeFile(join(folder, '水面.png'), source);
  await writeFile(join(root, other, '水面.png'), source);
  const objects = new Map();
  const save = (key, bytes) => objects.set(key, bytes);
  const { index } = await prepareAlbum(root, album, [], save);
  const result = await prepareAlbum(root, other, index, save);
  assert.equal(result.index.length, 2);
  assert.equal(objects.size, 4);
  const [photo] = index;
  const large = objects.get(photo.large.slice(1));
  const thumb = objects.get(photo.thumb.slice(1));
  assert.notEqual(photo.id, photoId(album, large, Buffer.from('bad')));
  assert.notEqual(photo.id, photoId(album, Buffer.from('bad'), thumb));
});

test('拒绝目录穿越、符号链接和无效照片', async t => {
  const { root, folder } = await fixture(t);
  for (const bad of ['..', '../a', 'a/b', 'a\\b', '.隐藏', '']) {
    await assert.rejects(prepareAlbum(root, bad, []), /文件夹/);
  }
  await symlink(folder, join(root, '替身'));
  await assert.rejects(prepareAlbum(root, '替身', []), /符号链接/);
  await assert.rejects(prepareAlbum(root, album, []), /没有支持的照片/);
  await writeFile(join(folder, '损坏.jpg'), 'not an image');
  let saved = false;
  await assert.rejects(prepareAlbum(root, album, [], () => { saved = true; }));
  assert.equal(saved, false);
});

test('远程相册清单只接受规定的字段、ID 和路径', () => {
  assert.deepEqual(parseManifest('[]'), []);
  assert.throws(() => parseManifest('{'));
  assert.throws(() => validateManifest([entry(), entry()]), /重复/);
  for (const bad of [null, {}, 'a', [null], [[]]]) assert.throws(() => validateManifest(bad));
  for (const patch of [
    { id: '../x' }, { album: 4 }, { title: 'a\nb' }, { width: 0 }, { width: 2401 },
    { height: '10' }, { height: 2.5 }, { original: '/secret.jpg' },
    { large: 'https://example.org/a' }, { large: '/media/../.env.local' },
    { thumb: entry(2).thumb }, { thumb: entry().large },
    { large: entry().large + '?test' }, { large: entry().large.replace('.webp', '.jpg') },
  ]) {
    assert.throws(() => parseManifest(JSON.stringify([{ ...entry(), ...patch }])), /字段或路径/);
  }
});

test('按每张两个静态文件并为清单、首页和响应头预留空间，单文件最多 25 MiB', async t => {
  const limit = 25 * 1024 ** 2;
  assert.doesNotThrow(() => assertAssetSize('asset', limit));
  assert.throws(() => parseManifest(Buffer.alloc(limit + 1)), /25 MiB/);
  for (const size of [-1, NaN, 0.5, limit + 1]) {
    assert.throws(() => assertAssetSize('asset', size), /25 MiB/);
  }
  const full = Array.from({ length: 9998 }, (_, i) => entry(i));
  assert.equal(validateManifest(full), full);
  assert.throws(() => validateManifest([...full, entry(9998)]), /20,000/);
  const { root, folder } = await fixture(t);
  await picture('green').png().toFile(join(folder, '林间.png'));
  let saved = false;
  await assert.rejects(prepareAlbum(root, album, full, () => { saved = true; }), /20,000/);
  assert.equal(saved, false);
});
