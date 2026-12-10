import {guides} from '../shared/guides.js';
export const config = {runtime:'edge'};
const origin = 'https://goldonthespot.com';
const xml = value => String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
export default async function handler() {
  const paths = ['/', '/shop', '/about', '/shipping', '/terms', '/privacy', '/sell', '/guides/index.html', ...guides.map(g=>`/guides/${g.slug}.html`)];
  try {
    const base=process.env.VITE_SUPABASE_URL || 'https://jwquqphzsnnijopabuhn.supabase.co';
    const key=process.env.VITE_SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_UmuOpNm2x13dOqlv1jL3Og_XSQtFuHV';
    for(let offset=0;offset<10000;offset+=500) {
      const response=await fetch(`${base}/rest/v1/products?select=slug&is_active=eq.true&order=id.asc&limit=500&offset=${offset}`,{headers:{apikey:key},signal:AbortSignal.timeout(6000)});
      if(!response.ok) throw new Error('Catalog unavailable');
      const rows=await response.json();
      if(!Array.isArray(rows)) throw new Error('Invalid catalog');
      for(const row of rows) if(typeof row.slug==='string' && row.slug) paths.push('/product/'+encodeURIComponent(row.slug));
      if(rows.length<500) break;
    }
  } catch {
    // Keep the stable public pages discoverable if the public catalog is offline.
  }
  return new Response(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${[...new Set(paths)].map(path=>`<url><loc>${xml(origin+path)}</loc></url>`).join('')}</urlset>`,{headers:{'content-type':'application/xml; charset=utf-8','cache-control':'public, max-age=300, s-maxage=300'}});
}
