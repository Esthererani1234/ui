import test from 'node:test';
import assert from 'node:assert/strict';
import handler from '../api/sitemap.js';
import {readFile} from 'node:fs/promises';
import {guides} from '../shared/guides.js';

test('sitemap paginates active public catalog, escapes URLs and excludes account routes',async()=>{
  const original=globalThis.fetch;const calls=[];
  globalThis.fetch=async(url,options)=>{
    calls.push(url);assert.ok(url.includes('is_active=eq.true'));assert.ok(options.headers.apikey);
    return new Response(JSON.stringify(calls.length===1?Array.from({length:500},(_,i)=>({slug:`bar-${i}`})):[{slug:'gold & silver'}]));
  };
  try{const response=await handler();const xml=await response.text();assert.equal(response.status,200);assert.match(response.headers.get('content-type'),/xml/);assert.equal(calls.length,2);assert.match(calls[1],/offset=500/);assert.ok(xml.includes('/product/gold%20%26%20silver'));assert.ok(xml.includes('/guides/gold-spot-price-vs-premium.html'));assert.ok(!xml.includes('/account'));assert.ok(!xml.includes('/admin'));}finally{globalThis.fetch=original;}
});
test('stable public pages remain discoverable on catalog failure',async()=>{
  const original=globalThis.fetch;globalThis.fetch=async()=>new Response('unavailable',{status:503});
  try{const response=await handler();const xml=await response.text();assert.ok(xml.includes('https://goldonthespot.com/'));assert.ok(xml.includes('/guides/index.html'));assert.ok(!xml.includes('/product/'));}finally{globalThis.fetch=original;}
});
test('every generated guide has indexable HTML, its own canonical and matching Article metadata',async()=>{
  for(const guide of guides){const path=`/guides/${guide.slug}.html`;const html=await readFile(`public${path}`,'utf8');assert.ok(html.includes(`<link rel="canonical" href="https://goldonthespot.com${path}">`));assert.ok(html.includes('<article>'));const match=html.match(/<script type="application\/ld\+json">([^]*?)<\/script>/);const data=JSON.parse(match[1]);assert.equal(data['@graph'][1].headline,guide.title);assert.ok(!html.includes('noindex'));}
});
