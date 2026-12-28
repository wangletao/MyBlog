import { parseArgs } from 'node:util';
import { resolve } from 'node:path';
import { prepareAlbum } from './photos-lib.mjs';

process.chdir(resolve(import.meta.dirname, '..'));

async function run() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      check: { type: 'boolean' },
      'dry-run': { type: 'boolean' },
      publish: { type: 'boolean' },
    },
  });
  if (positionals.length !== 1 || Object.values(values).filter(Boolean).length > 1) {
    throw new Error('用法：npm run photos -- "周末散步" [--check 或 --dry-run 或 --publish]');
  }
  const [album] = positionals;
  if (values.publish || values['dry-run']) {
    const { publishAlbum } = await import('./photos-publish.mjs');
    return publishAlbum(album, !!values.publish);
  }

  let total = 0;
  const { batch } = await prepareAlbum('photos', album, [], (_, bytes) => { total += bytes.length; });
  console.log(`相册「${batch[0].album}」共 ${batch.length} 张，展示图和缩略图共 ${(total / 1_000_000).toFixed(2)} MB。`);
  console.log('公开标题', batch.map(photo => photo.title).join('、'));
  console.log('仅检查本地照片。添加 --dry-run 预演完整部署，添加 --publish 公开发布。');
}

run().catch(error => {
  console.error(error.code === 'ENOENT' ? '找不到照片、文件夹或构建依赖，请检查 photos 下的相册和本地安装。' : error.message);
  process.exitCode = 1;
});
