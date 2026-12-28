import { getCollection, type CollectionEntry } from 'astro:content';

export const themes = ['技术', 'AI', '产品', '生活随笔', '个人思考'];

export async function getPosts() {
  return (await getCollection('posts', ({ data }) => !data.draft))
    .sort((a, b) => b.data.date.getTime() - a.data.date.getTime() || a.id.localeCompare(b.id));
}

export function minutes(post: CollectionEntry<'posts'>) {
  const words = post.body?.match(/[\p{Script=Han}]|[\p{Script=Latin}\d]+/gu) || [];
  return Math.max(1, Math.ceil(words.length / 350));
}

export function formatDate(date: Date) {
  return date.toLocaleDateString('zh-CN', {
    year: 'numeric', month: 'long', day: 'numeric', timeZone: 'Asia/Shanghai',
  });
}

export function plainText(post: CollectionEntry<'posts'>) {
  return (post.body ?? '')
    .replace(/!?(\[[^\]]*\])\([^)]+\)/g, '$1')
    .replace(/<[^>]*>|[#*_`~\[\]]/g, '')
    .replace(/\s+/g, ' ').trim();
}
