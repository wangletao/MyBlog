# LT手记

[封面](https://myblog.wangletao.workers.dev/) · [首页](https://myblog.wangletao.workers.dev/home/) · [文章](https://myblog.wangletao.workers.dev/posts/) · [光影](https://myblog.wangletao.workers.dev/photos/) · [RSS](https://myblog.wangletao.workers.dev/rss.xml)

用 Astro 从本地 Markdown 生成静态页面，推送到 GitHub 的 `main` 分支后由 Cloudflare Workers 自动部署。文章和相册分别使用两个仅提供静态资源的 Worker。

- `myblog` 发布博客，包含「光影」页面。
- `lt-photos` 发布[公开相册目录](https://lt-photos.wangletao.workers.dev/photos.json)、缩略图和高清展示图。发布照片不需要推送 GitHub。

在 `photos/周末散步/` 放入选好的照片。先用 `npm run photos -- "周末散步" --check` 本地检查。首次在电脑上运行 `npm run photos:login` 登录 Cloudflare，之后用 `npm run photos -- "周末散步" --publish` 发布。详见[相册发布指南](docs/photos.md)。

## 调整封面

打开根网址会看到竖排题签。点击「进入主页」前往 `/home/`，点击左上角的 LT 印章可返回封面。收藏 `/home/`、文章或相册链接就能直接访问。

编辑 `src/data/cover.json` 即可更换封面文字和配图。`initials` 和 `title` 分别是横排缩写和竖排标题，`lines` 中每一项为一列题词，从右向左排列，`button` 是入口文字。`image` 和 `seal` 分别是山水画和印章，填入相对于 `public/` 的网站路径，例如 `/images/landscape.webp`。建议使用浅底的横幅插画，并在预览中检查浅色和深色效果。

## 本地写作

使用 Node.js 24 LTS 或兼容的更新版本。在项目根目录首次运行 `npm ci`，然后用 `npm run dev` 启动本地预览，浏览器打开终端给出的地址。

在 `src/posts/` 下新建 Markdown 文件，例如 `after-rain.md`。文件名决定网址 `/posts/after-rain/`，建议用小写英文、数字和连字符。文章发布后保留原文件名，以免旧链接失效。

```markdown
---
title: 雨后散步
date: 2026-12-28
topics: [生活随笔, 个人思考]
description: 傍晚走了一条平时很少走的路。
---

写下正文。

## 一个小标题

接着写。二级、三级标题会自动出现在目录里。
```

- 标题和日期必填。主题和摘要可省略。预设主题有技术、AI、产品、生活随笔、个人思考，一篇可以选多个。
- `draft: true` 会从网站、搜索和 RSS 中隐藏文章。**仓库公开，提交的源文件仍可被阅读。** 私人笔记和未公开的配图放进已忽略的 `drafts/`，要预览时再移到文章目录。
- 普通插图可放在 `public/images/`，正文写 `![图片说明](/images/after-rain.webp)`。该目录直接公开，请先去除定位信息。相册原图应放在项目根目录的 `photos/`，详见[相册发布指南](docs/photos.md)。

## 发布文章

先在本地检查内容，再只提交准备公开的文件。下列命令以新文章为例。

```sh
npm run check
npm run build
git add src/posts/after-rain.md
git diff --cached --stat
git commit -m "发布《雨后散步》"
git push origin main
```

在 Cloudflare 的「Workers 和 Pages」中进入 `myblog` 查看构建。构建命令是 `npm run build`，部署命令是 `npx wrangler deploy`。完成后核对线上文章与 RSS。构建失败时先查看日志，修复后重新推送或重试对应构建。

## 维护

| 位置 | 内容 |
| --- | --- |
| `src/pages/index.astro`、`src/data/cover.json` | 竖排题签封面、文案和配图 |
| `src/pages/home.astro`、`src/pages/about.astro` | 首页简介、最近文章和关于页 |
| `src/layouts/Layout.astro`、`src/styles/global.css` | 导航、页脚、字体、主题颜色 |
| `src/lib/posts.ts`、`src/content.config.ts` | 分类、排序、阅读时间和文章字段 |
| `src/pages/posts/`、`src/components/PostBody.astro` | 归档、阅读页、代码复制和图片查看 |
| `gallery/`、`scripts/photos*.mjs` | 独立相册配置、图片处理和本地发布 |
| `astro.config.mjs`、`wrangler.jsonc` | 博客网址与静态资源 |

`npm test` 离线测试相册。运行 `npm run build` 后可以用 `npm run preview` 查看静态页面，或用 `npx wrangler dev` 同时检查 Worker 路由。本地「光影」页面会读取独立相册的公开目录。更换相册域名时，同步更新页面与发布脚本中的地址。
