# 发布「光影」相册

读者访问 [LT手记 · 光影](https://myblog.wangletao.workers.dev/photos/)。博客从 [lt-photos 的公开目录](https://lt-photos.wangletao.workers.dev/photos.json) 读取相册名和照片标题，先加载缩略图，点开时加载高清展示图。发布照片只更新 `lt-photos`，不用推送 GitHub 或重新构建博客。

## 第一次发布

1. 在项目根目录安装依赖。新电脑建议使用 Node.js 24 LTS 的最新维护版本，运行 `npm ci`。
2. 在 `photos/` 下为相册建一个文件夹，例如 `photos/周末散步/`，把想公开的照片放进去。支持 JPEG、PNG、WebP 和 AVIF。HEIC、RAW 请先转成 JPEG。只处理当前相册目录中的普通图片文件。
3. 运行 `npm run photos:login`，在浏览器中授权本机的 Cloudflare Wrangler。请选择拥有 `wangletao.workers.dev` 的账号。此命令请求读取用户和账号信息、写入 Workers 脚本所需的权限。请勿向他人发送授权链接、密钥或验证码。
4. 按下面的步骤检查和发布。以后在同一台电脑上，授权有效时无需再次登录。

**目录和展示图对所有人公开。** 文件夹名用作相册名，文件名去掉扩展名后用作标题。例如 `photos/周末散步/雨后.jpg` 会显示为「周末散步」里的「雨后」。发布前请检查文件名以及画面中的人脸、门牌等信息。

## 平时发照片

只检查本地文件和公开标题，省略 `--check` 也会进入这个模式。

```sh
npm run photos -- "周末散步" --check
```

可选的部署预演会读取已有的公开目录，检查旧图是否完整、文件总数是否超限，并在本机打包。不会上传照片。

```sh
npm run photos -- "周末散步" --dry-run
```

确认整批照片都可以公开后，执行一次发布。

```sh
npm run photos -- "周末散步" --publish
```

命令最后会核对公开目录和本批两种尺寸的图片。看到「照片已验证」后，刷新「光影」即可看到新照片。首次部署覆盖由控制台创建的同名静态站时，Wrangler 可能会提示确认，先核实目标为 `lt-photos`。

## 文件、容量与费用

- 脚本根据拍摄方向转正图片，移除 EXIF 等元数据，包括 GPS。每张照片生成两个 WebP 文件，长边分别不超过 600 和 2400 像素。原图保持不变，请另行备份。
- `photos/`、`.cache/`、`gallery/.env.local` 都已被 Git 忽略。请勿将原图放进 `public/` 或 `gallery/static/`。相册名称、标题和展示图存放在 Cloudflare 的公开静态站点。
- 按 [Workers 免费版限制](https://developers.cloudflare.com/workers/platform/limits/)预留 3 个文件位置后，上限为 9,998 张照片，每个文件最多 25 MiB。达到上限时工具会中止本次发布。
- 两个 Worker 都只提供静态资源。按 [Cloudflare 静态资源计费说明](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/)，直接匹配静态文件的请求免费且不限次数。这个方案没有启用 R2、收费图片转换或付费套餐。

## 重试与维护

- **旧照片保留。** 每次用线上目录合并本批照片，并重建完整发布目录。旧照片优先使用本地缓存，缺少时从相册站取回并核对。移动本地原图不会下架已发布的照片。相同相册里，同一展示内容重复发布会跳过。给文件改名不会覆盖已有标题。
- **上传中断。** 重新运行相同命令。缺失旧图、目录异常或检测到线上变更时，脚本会停止。避免两台电脑同时发布。若强制退出后提示任务仍在执行，先确认没有发布进程，再移除空目录 `.cache/lt-photos/publishing/`。
- **恢复上个版本。** 如果整批照片发错，先在 Cloudflare 控制台的 `lt-photos` 部署历史中核实并回滚到上一个正确版本。已缓存或被访客保存的图片可能依然存在。
- **网络设置。** 在多账号环境可在本机 `gallery/.env.local` 指定 `CLOUDFLARE_ACCOUNT_ID`。使用本地代理时可设置 `HTTPS_PROXY` 和 `NODE_USE_ENV_PROXY=1`，并让 `NO_PROXY` 包含 `localhost,127.0.0.1`。切换网络后按需更新或移除代理设置。
- **独立部署。** 根目录的 `wrangler.jsonc` 部署博客。相册发布脚本会使用 `gallery/wrangler.jsonc` 和专门生成的临时目录。不要把 `gallery/static/` 空站模板直接覆盖到已有照片的站点。
