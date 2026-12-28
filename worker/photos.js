// The deployed index, not possession of an R2 key, determines visibility.
export function galleryHandler(photos) {
  const published = new Set(photos.flatMap(({ thumb, large }) => [thumb, large]));
  const missing = () => new Response(null, { status: 404 });
  const unavailable = () => new Response(null, {
    status: 503, headers: { 'Cache-Control': 'no-store' },
  });

  return async (request, env) => {
    const { pathname } = new URL(request.url);
    if (!pathname.startsWith('/media/')) return env.ASSETS?.fetch(request) ?? missing();
    if (!published.has(pathname) || !/^\/media\/[a-f0-9]{64}\/(thumb|large)\.webp$/.test(pathname)) {
      return missing();
    }
    if (!['GET', 'HEAD'].includes(request.method)) {
      return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
    }
    if (!env.PHOTOS) return unavailable();

    try {
      const key = pathname.slice(1);
      const head = request.method === 'HEAD';
      const object = head ? await env.PHOTOS.head(key) : await env.PHOTOS.get(key);
      if (!object) return missing();
      const headers = {
        'Content-Type': 'image/webp',
        'Content-Length': String(object.size),
        'Cache-Control': 'public, max-age=3600',
        'X-Content-Type-Options': 'nosniff',
        ETag: object.httpEtag,
      };
      return new Response(head ? null : object.body, { headers });
    } catch {
      return unavailable();
    }
  };
}
