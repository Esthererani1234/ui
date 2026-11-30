import Decimal from 'decimal.js';

const D = Decimal.clone({precision: 40});
const round = value => value.toDecimalPlaces(2, D.ROUND_HALF_UP);
export const defaultWireDiscount = '3.846153846154';

export function listingPrices(product, metals, discount) {
  if (product.price_mode === 'quote') return null;
  const amount = product.price_mode === 'fixed' ? new D(product.fixed_price) :
    new D(metals[product.metal]).times(product.metal_weight_oz)
      .times(new D(product.premium_percent || 0).div(100).plus(1)).plus(product.premium_fixed || 0);
  const basis = round(amount);
  const regular = round(basis.times('1.04'));
  const wire = round(regular.times(new D(1).minus(new D(discount).div(100))));
  return {basis: basis.toNumber(), regular: regular.toNumber(), wire: wire.toNumber()};
}

export function cartEstimate(lines, settings, pickup = false) {
  const sum = key => lines.reduce((total, row) => total.plus(new D(row[key]).times(row.quantity)), new D(0));
  const basis = sum('basis');
  const regular = D.min(sum('regular'),round(basis.times('1.04')));
  const wire = D.min(sum('wire'),regular);
  const shipping = pickup ? 0 : Math.max(0,...lines.map(row =>
    basis.gte(row.free_shipping_minimum ?? settings.free_shipping_threshold) ? 0 : Number(row.shipping_fee ?? settings.shipping_flat)));
  const ach = round(wire.times('1.02'));
  return {merchandise:{wire:wire.toNumber(),card:regular.toNumber(),ach:ach.toNumber(),crypto:basis.toNumber()},
    subtotal:regular.toNumber(),basis_subtotal:basis.toNumber(),wire_subtotal:wire.toNumber(),
    wire_discount:regular.minus(wire).toNumber(),alternative_discount:regular.minus(basis).toNumber(),ach_fee:round(wire.times(".02")).toNumber(),shipping,card_total:regular.plus(shipping).toNumber(),
    wire_total:wire.plus(shipping).toNumber(),ach_total:ach.plus(shipping).toNumber(),
    crypto_total:basis.plus(shipping).toNumber(),line_items:lines.map(({id,name,quantity,regular,wire,basis})=>({
      product_id:id,product_name:name,quantity,unit_price:regular,wire_unit:wire,basis_unit:basis,line_total:round(new D(regular).times(quantity)).toNumber()
    }))};
}

export async function catalogPrices(metals, url) {
  const base = process.env.VITE_SUPABASE_URL || 'https://jwquqphzsnnijopabuhn.supabase.co';
  const key = process.env.VITE_SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_UmuOpNm2x13dOqlv1jL3Og_XSQtFuHV';
  const read = async path => {
    const res = await fetch(base+'/rest/v1/'+path,{headers:{apikey:key},signal:AbortSignal.timeout(6000)});
    if (!res.ok) throw new Error('Catalog pricing is unavailable');
    return res.json();
  };
  const ids = url.searchParams.get('cart');
  const quantities = new Map();
  if (ids) {
    for (const token of ids.split(',')) {
      if (!/^[1-9]\d{0,14}:(?:[1-9]\d?|100)$/.test(token) || quantities.size >= 25) throw new Error('Invalid cart');
      const [id,qty]=token.split(':').map(Number);
      if (quantities.has(id)) throw new Error('Duplicate product');
      quantities.set(id,qty);
    }
  }
  const settingsRows=await read('app_settings?select=key,value&key=in.(wire_discount_percent,shipping_flat,free_shipping_threshold)');
  const settings=Object.fromEntries(settingsRows.map(row=>[row.key,row.value]));
  if (settings.wire_discount_percent == null && process.env.VERCEL_ENV !== 'production') settings.wire_discount_percent=defaultWireDiscount;
  if (!new D(settings.wire_discount_percent).gte(0) || !new D(settings.wire_discount_percent).lt(100)) throw new Error('Invalid pricing configuration');
  const fields='id,name,metal,metal_weight_oz,price_mode,fixed_price,premium_fixed,premium_percent,shipping_fee,free_shipping_minimum';
  const prices={}, lines=[];
  for(let offset=0;;offset+=200){
    const rows=await read('products?is_active=eq.true&order=id.asc&select='+fields+'&limit=200&offset='+offset+
      (quantities.size ? '&id=in.('+[...quantities.keys()].join(',')+')' : ''));
    for(const product of rows){
      const pair=listingPrices(product,metals,settings.wire_discount_percent);
      if(!pair) continue;
      prices[product.id]={regular:pair.regular,wire:pair.wire,ach:round(new D(pair.wire).times('1.02')).toNumber()};
      if(quantities.size) lines.push({...product,...pair,quantity:quantities.get(product.id)});
    }
    if(rows.length<200) break;
  }
  if(lines.length!==quantities.size) throw new Error('Item unavailable');
  return {prices,...(ids?{estimate:cartEstimate(lines,settings,url.searchParams.get('pickup')==='1')}: {})};
}

// Lock amounts come exclusively from the authenticated quote RPC, including
// earlier orders resumed under their originally accepted terms.
export function paymentViews(quote) {
  const dual=quote.spot_snapshot?.dual;
  const originalShipping=new D(quote.shipping || 0);
  const regular=new D(dual?.regular_subtotal ?? new D(quote.card_total).minus(originalShipping));
  const wire=new D(dual?.wire_subtotal ?? quote.subtotal);
  const basis=new D(dual?.basis_subtotal ?? quote.subtotal);
  const achFee=round(wire.times('.02'));
  function view(shipping,pickup){
    return {merchandise:{wire:wire.toNumber(),card:regular.toNumber(),ach:wire.plus(achFee).toNumber(),crypto:basis.toNumber()},
      subtotal:regular.toNumber(),basis_subtotal:basis.toNumber(),wire_discount:Number(dual?.wire_discount ?? regular.minus(wire)),
      promo_code:quote.promo_code,shipping:shipping.toNumber(),pickup,wire_total:wire.plus(shipping).toNumber(),
      card_total:regular.plus(shipping).toNumber(),ach_fee:achFee.toNumber(),alternative_discount:regular.minus(basis).toNumber(),
      ach_total:wire.plus(achFee).plus(shipping).toNumber(),crypto_total:basis.plus(shipping).toNumber()};
  }
  return {...quote,delivery_prices:view(originalShipping,false),pickup_prices:view(new D(0),true)};
}
