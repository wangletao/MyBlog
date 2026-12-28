import rss from '@astrojs/rss';
import type { APIRoute } from 'astro';
import { getPosts, plainText } from '../lib/posts';

export const GET: APIRoute = async ({ site }) => rss({
  site: site!,
  title: 'LT手记',
  description: '于方寸之间，记录所见、所思、所行。',
  customData: '<language>zh-CN</language>',
  items: (await getPosts()).map(post => ({
    title: post.data.title,
    pubDate: post.data.date,
    categories: post.data.topics,
    description: post.data.description || plainText(post).slice(0, 120),
    link: '/posts/' + post.id + '/',
  })),
});
