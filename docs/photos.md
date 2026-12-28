# 发布「光影」相册

空相册可以直接上线。首次发布照片前，需要把 Cloudflare 的私有 R2 存储桶接到网站。完成一次配置后，每次发布只需运行一条命令。

## 平时如何发布

在项目根目录创建 `photos/周末散步/`，放入准备公开的 JPEG、PNG、WebP 或 AVIF 照片。只处理这一层目录中的常规图片文件，跳过隐藏文件和符号链接。HEIC 或 RAW 请先转成 JPEG。

**相册名和文件名会公开。** 例如 `photos/周末散步/雨后.jpg` 的相册名是「周末散步」，标题是「雨后」。发布前检查这些文字和画面里是否有姓名、门牌等隐私信息。脚本会去掉 EXIF 定位信息，无法去掉拍进画面的文字。

可先在本地查看图片数量、体积和将公开的标题。这一步无需账号，不会上传或修改文件。

```sh
npm run photos -- "周末散步" --check
```

确认后，在与远程同步的 `main` 分支运行下列命令。

```sh
npm run photos -- "周末散步" --publish
```

1. 脚本将每张照片转正并生成两张 WebP，长边分别不超过 600 和 2400 像素。原图保留在本地，请单独备份。
2. 脚本把两种尺寸上传至私有 R2，通过对象长度和摘要元数据校验。相册内已上传且相同的文件会跳过写入。
3. 全部成功后，脚本只提交 `src/data/photos.json`，推送到 `wangletao/MyBlog` 的 `main` 分支。Cloudflare 据此自动部署。上传失败时已上线相册保持不变。
4. 脚本会等待部署，核对线上相册页面并逐张检查两个图片地址。看到「已验证公开相册和本批图片」即可访问 [/photos/](https://myblog.wangletao.workers.dev/photos/)。

省略 `--publish` 默认只检查本地。不要同时运行多个发布命令。公开仓库会保留索引历史，访客也可以保存展示图。

## 首次连接 R2

1. 在网站所在的 Cloudflare 账号中检查 [R2 的开通条件](https://developers.cloudflare.com/r2/get-started/)和[费用](https://developers.cloudflare.com/r2/pricing/)。确认后创建默认区域的私有存储桶，例如 `lt-journal-photos`。保持桶的公开访问关闭。
2. 检查仓库根目录的 `wrangler.jsonc`。如果还没有 [`PHOTOS` 绑定](https://developers.cloudflare.com/r2/api/workers/workers-api-usage/)，在顶层配置中加入下列字段，将桶名改成实际名称。先提交该配置并确认 Cloudflare 部署成功。

   ```json
   "r2_buckets": [
     { "binding": "PHOTOS", "bucket_name": "lt-journal-photos" }
   ]
   ```

3. 在 Cloudflare 创建[仅限这个桶、具有对象读写权限的 R2 访问密钥](https://developers.cloudflare.com/r2/api/tokens/)。把以下内容填入项目根目录的 `.env.local`，将占位符换成实际值。密钥只用于本机上传。Worker 通过绑定读取照片，无需这些密钥。

   ```dotenv
   CLOUDFLARE_ACCOUNT_ID=你的账户ID
   R2_BUCKET=lt-journal-photos
   R2_ACCESS_KEY_ID=访问密钥ID
   R2_SECRET_ACCESS_KEY=访问密钥的机密值
   SITE_URL=https://myblog.wangletao.workers.dev
   ```

4. 确认 Git 能向原仓库推送。`photos/` 和 `.env.local` 已被 Git 忽略。不要把原图放进 `public/`，也不要提交任何密钥。可以先用 `--check` 检查文件，再用 `--publish` 上线。

## 中断、修改和下架

- **上传中断**　修复网络或权限问题后重跑同一命令。脚本会跳过已校验的文件，尚未写入线上索引的图片无法通过 Worker 读取。
- **推送失败**　修复 Git 登录或网络后重试。脚本允许补推上一次仅变更相册索引的提交。若有其他本地提交或远程更新，请先同步分支。
- **线上验证超时**　检查 `myblog` 的构建记录、`PHOTOS` 绑定及 `SITE_URL`。如构建失败，先在 Cloudflare 重试部署，再运行同一命令核对。索引没有变化时不会产生空提交。
- **修改或下架**　先将对应原图移出待发布目录，再编辑 `src/data/photos.json` 的标题或移除对应条目，按正常 Git 流程提交并推送。只移走原图不会自动下架。替换图片内容会新增条目，请按需下架旧图。
- **清理存储**　下架后 Worker 将不再公开相应路径，已缓存的展示图可能仍可见。确认下架后可按条目中的两个路径手动清理 R2 对象，脚本不会自动删除。

## 离线测试

```sh
node --test tests/photos.test.mjs
```

测试在临时目录生成图片并模拟 R2，检查定位信息清除、第六张中断后的续传、重复发布和访问范围，不会访问真实存储桶。
