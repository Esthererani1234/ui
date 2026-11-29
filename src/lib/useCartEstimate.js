import {useEffect,useState} from "react";

export function useCartEstimate(items,pickup=false) {
  const key=items.map(({product,quantity})=>product.id+":"+quantity).sort().join(",");
  const url=key ? "/api/metals?pricing=1&cart="+encodeURIComponent(key)+(pickup?"&pickup=1":"") : "";
  const [result,setResult]=useState(null);
  useEffect(()=>{
    if(!url) return;
    const controller=new AbortController();
    let pending=false;
    async function load(){
      if(pending) return;
      pending=true;
      try {
        const res=await fetch(url,{signal:controller.signal});
        if(!res.ok) throw new Error();
        const {estimate,prices}=await res.json();
        if(!controller.signal.aborted) setResult({url,estimate,prices});
      } catch { if(!controller.signal.aborted) setResult(null); }
      finally { pending=false; }
    }
    load();
    const timer=setInterval(()=>{if(!document.hidden) load();},10000);
    return ()=>{controller.abort();clearInterval(timer);};
  },[url]);
  return result?.url===url ? result : null;
}
