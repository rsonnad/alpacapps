// alpacaplayhouse.com/rentals/?space=<slug> (or ?id=<uuid>) — per-space link
// previews. GitHub Pages serves one static rentals/index.html, so every shared
// space link used to preview as the generic rentals page: crawlers don't run JS.
// This Worker sits on the /rentals/ route and, only when ?space= or ?id= is
// present, rewrites <title>, the description and the og:/twitter: tags with the
// space's own name, rates, description and photo. Same HTML for every visitor
// (no user-agent sniffing). Any miss or error returns the page untouched.
const SUPABASE_URL = "https://aphrrfprbixmhissnjfn.supabase.co";
// Public anon key (already shipped in shared/supabase.js); RLS applies.
const SUPABASE_ANON_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImFwaHJyZnByYml4bWhpc3NuamZuIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Njk5MzA0MjUsImV4cCI6MjA4NTUwNjQyNX0.yYkdQIq97GQgxK7yT2OQEPi5Tt-a7gM45aF8xjSD6wk";
const SITE_NAME = "Austin Alpaca Playhouse";
const ORIGIN = "https://alpacaplayhouse.com";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,80}$/i;

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    // On workers.dev (testing), fetch the real page from the site itself.
    const originUrl = url.hostname.endsWith("alpacaplayhouse.com")
      ? request
      : new Request(ORIGIN + url.pathname + url.search, { method: request.method });

    const isRentalsPage = url.pathname === "/rentals/" || url.pathname === "/rentals/index.html";
    const slug = url.searchParams.get("space");
    const id = url.searchParams.get("id");
    if (request.method !== "GET" || !isRentalsPage || (!slug && !id)) return fetch(originUrl);

    try {
      const [page, space] = await Promise.all([
        fetch(originUrl),
        lookupSpace(slug, id, ctx),
      ]);
      const type = page.headers.get("content-type") || "";
      if (!space || !page.ok || !type.includes("text/html")) {
        const why = !space ? "no-space" : !page.ok ? `origin-${page.status}` : "not-html";
        console.log("rentals-og miss:", why, url.search);
        return withHeader(page, `miss-${why}`);
      }
      const meta = buildMeta(space);
      return withHeader(rewrite(page, meta), "space");
    } catch (err) {
      console.error("rentals-og error:", err && err.message);
      return withHeader(await fetch(originUrl), "error");
    }
  },
};

async function lookupSpace(slug, id, ctx) {
  let filter;
  if (slug && SLUG_RE.test(slug)) filter = `slug=eq.${encodeURIComponent(slug)}`;
  else if (id && UUID_RE.test(id)) filter = `id=eq.${id}`;
  else return null;
  const select =
    "id,name,slug,description,monthly_rate,weekly_rate,nightly_rate," +
    "media_spaces(display_order,is_primary,media:media_id(url,caption))";
  const api = `${SUPABASE_URL}/rest/v1/spaces?${filter}&is_archived=eq.false&select=${select}&limit=1`;
  const res = await fetch(api, {
    headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` },
  });
  if (!res.ok) {
    console.log("rentals-og lookup failed:", res.status, filter);
    return null;
  }
  const rows = await res.json();
  return Array.isArray(rows) && rows[0] ? rows[0] : null;
}

function withHeader(res, value) {
  const out = new Response(res.body, res);
  out.headers.set("x-rentals-og", value);
  return out;
}

function buildMeta(space) {
  let image = null;
  let alt = space.name;
  const media = [...(space.media_spaces || [])].filter((m) => m.media && m.media.url);
  if (media.length) {
    media.sort((a, b) => {
      if (a.is_primary && !b.is_primary) return -1;
      if (!a.is_primary && b.is_primary) return 1;
      return (a.display_order ?? 999) - (b.display_order ?? 999);
    });
    image = media[0].media.url;
    if (media[0].media.caption) alt = media[0].media.caption;
  }

  let description = (space.description || "").replace(/\s+/g, " ").trim();
  if (description.length > 200) description = description.slice(0, 197).trimEnd() + "…";
  const rates = [];
  if (space.monthly_rate) rates.push(`$${Math.round(space.monthly_rate)}/mo`);
  if (space.weekly_rate) rates.push(`$${Math.round(space.weekly_rate)}/wk`);
  if (space.nightly_rate) rates.push(`$${Math.round(space.nightly_rate)}/night`);
  if (rates.length) description = description ? `${rates.join(" · ")} — ${description}` : rates.join(" · ");
  if (!description) description = `${space.name} at the ${SITE_NAME} in Cedar Creek, Texas.`;

  const query = space.slug ? `space=${encodeURIComponent(space.slug)}` : `id=${space.id}`;
  return {
    title: `${space.name} — ${SITE_NAME}`,
    description,
    image,
    alt,
    url: `${ORIGIN}/rentals/?${query}`,
  };
}

function rewrite(page, m) {
  const set = (value) => ({
    element(el) {
      el.setAttribute("content", value);
    },
  });
  let rw = new HTMLRewriter()
    .on("title", {
      element(el) {
        el.setInnerContent(m.title);
      },
    })
    .on('meta[name="description"]', set(m.description))
    .on('meta[property="og:title"]', set(m.title))
    .on('meta[property="og:description"]', set(m.description))
    .on('meta[property="og:url"]', set(m.url))
    .on('meta[name="twitter:title"]', set(m.title))
    .on('meta[name="twitter:description"]', set(m.description))
    .on('link[rel="canonical"]', {
      element(el) {
        el.setAttribute("href", m.url);
      },
    });
  if (m.image) {
    rw = rw
      .on('meta[property="og:image"]', {
        element(el) {
          el.setAttribute("content", m.image);
          el.after(`<meta property="og:image:alt" content="${attr(m.alt)}">`, { html: true });
        },
      })
      .on('meta[name="twitter:image"]', set(m.image))
      // The static page's 1200x630 size is for its own banner, not space photos.
      .on('meta[property="og:image:width"]', { element: (el) => el.remove() })
      .on('meta[property="og:image:height"]', { element: (el) => el.remove() });
  }
  return rw.transform(page);
}

function attr(s) {
  return String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
