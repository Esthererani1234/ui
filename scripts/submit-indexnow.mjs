import {readFile} from 'node:fs/promises';
import {guides} from '../shared/guides.js';

// Notify only our public, verified-live URLs. Acceptance is not proof of indexing.
const host = 'goldonthespot.com';
const origin = `https://${host}`;
if(process.env.EXPECTED_DEPLOYMENT_SHA) {
  let ready=false;
  for(let attempt=0;attempt<16;attempt++) {
    try {const deployed=await fetch(`${origin}/search-release.txt`,{cache:'no-store',signal:AbortSignal.timeout(10000)});ready=deployed.ok&&(await deployed.text()).trim()===process.env.EXPECTED_DEPLOYMENT_SHA;} catch {}
    if(ready) break;
    await new Promise(resolve=>setTimeout(resolve,15000));
  }
  if(!ready) throw new Error('Expected publication is not live; no URLs submitted');
}
const key = (await readFile(new URL('../public/indexnow-key.txt',import.meta.url),'utf8')).trim();
if(!/^[a-zA-Z0-9-]{8,128}$/.test(key)) throw new Error('Invalid IndexNow key');
const keyLocation = `${origin}/indexnow-key.txt`;
const response = await fetch(keyLocation,{signal:AbortSignal.timeout(15000)});
if(!response.ok || (await response.text()).trim()!==key) throw new Error('Live ownership file does not match; no notification sent');
const urlList = ['/', '/about', '/guides/index.html',...guides.map(g=>`/guides/${g.slug}.html`)].map(path=>origin+path);
for(const url of urlList) {
  const live=await fetch(url,{signal:AbortSignal.timeout(15000)});
  if(!live.ok) throw new Error(`Public URL unavailable: ${url}`);
  if(url.includes('/guides/')) {
    const html=await live.text();
    if(!html.includes(`<link rel="canonical" href="${url}">`)) throw new Error(`Guide is not yet deployed: ${url}`);
  }
}
const result=await fetch('https://api.indexnow.org/indexnow',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({host,key,keyLocation,urlList}),signal:AbortSignal.timeout(30000)});
console.log(JSON.stringify({submittedAt:new Date().toISOString(),httpStatus:result.status,urls:urlList,meaning:'Received for processing; indexing is not guaranteed.'}));
if(![200,202].includes(result.status)) throw new Error(`IndexNow returned ${result.status}: ${(await result.text()).slice(0,300)}`);
