import article from './olarry.html';

const articlePath = '/taxprofessionals/olarry';
const articleUrl = `https://youarewarned.com${articlePath}`;
const pagesOrigin = 'https://youarewarned.pages.dev';
const sitemapEntry = `  <url>\n    <loc>${articleUrl}</loc>\n    <lastmod>2026-12-09</lastmod>\n  </url>\n`;

export default {
  async fetch(request) {
    const { pathname, search } = new URL(request.url);
    if (pathname === `${articlePath}/`) {
      return Response.redirect(`${articleUrl}${search}`, 308);
    }

    if (pathname === articlePath) {
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
      }

      return new Response(request.method === 'HEAD' ? null : article, {
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'public, max-age=300',
          'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'",
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }

    if (pathname === '/sitemap.xml') {
      const response = await fetch(`${pagesOrigin}/sitemap.xml`);
      if (!response.ok) return response;

      const xml = await response.text();
      const body = xml.includes(`<loc>${articleUrl}</loc>`)
        ? xml
        : xml.replace('</urlset>', `${sitemapEntry}</urlset>`);
      return new Response(request.method === 'HEAD' ? null : body, {
        headers: {
          'Content-Type': 'application/xml; charset=utf-8',
          'Cache-Control': 'public, max-age=300',
        },
      });
    }

    return fetch(new URL(`${pathname}${search}`, pagesOrigin), request);
  },
};
