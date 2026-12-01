// Share Space Edge Function — legacy share links only.
//
// The rentals page Share button used to hand out
// /functions/v1/share-space?space=<slug>, which served HTML with per-space
// Open Graph tags. Supabase now serves edge-function HTML as text/plain with a
// sandbox CSP, so those links showed raw HTML. Link previews now come from the
// rentals-og Cloudflare Worker on alpacaplayhouse.com/rentals/ (see
// cloudflare/rentals-og/), so this function just redirects old links to the
// canonical rentals URL, where crawlers get the space's own tags.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { ROUTES, absoluteUrl } from "../_shared/routes.ts";

serve((req: Request) => {
  const slug = new URL(req.url).searchParams.get("space");
  const home = absoluteUrl(ROUTES.rentals.home);
  const location = slug ? `${home}?space=${encodeURIComponent(slug)}` : home;
  return new Response(null, {
    status: 301,
    headers: { Location: location, "Cache-Control": "public, max-age=86400" },
  });
});
