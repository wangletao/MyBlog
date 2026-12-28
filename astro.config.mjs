import { defineConfig } from 'astro/config';

export default defineConfig({
  site: 'https://myblog.wangletao.workers.dev',
  trailingSlash: 'always',
  devToolbar: { enabled: false },
  markdown: {
    shikiConfig: {
      themes: { light: 'github-light', dark: 'github-dark' },
    },
  },
});
