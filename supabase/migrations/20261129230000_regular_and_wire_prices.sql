-- Prospective only. Existing orders and active legacy locks retain their original economics.
insert into public.app_settings(key,value,is_public) values
('wire_discount_percent','3.846153846154',true) on conflict(key) do nothing;

create function private.dual_lines(p_cart jsonb,p_spot jsonb,rate numeric,reserved boolean)
returns jsonb language plpgsql stable set search_path='' as $$
declare v_lines jsonb:='[]'; v_item jsonb; v_product public.products%rowtype;
  v_quantity int; v_spot numeric; v_unit numeric; regular numeric; wire numeric;
begin
  if rate is null or rate < 0 or rate >= 100 then raise exception 'Invalid discount';end if;
  if jsonb_typeof(p_cart) is distinct from 'array' or jsonb_array_length(p_cart) not between 1 and 25 then raise exception 'Invalid cart';end if;
  for v_item in select value from jsonb_array_elements(p_cart)
  loop
    begin
      v_quantity := (v_item ->> 'quantity')::integer;
    exception when others then
      raise exception 'Invalid item quantity';
    end;
    if v_quantity < 1 or v_quantity > 100 then raise exception 'Invalid item quantity'; end if;

    select * into v_product
    from public.products
    where id = (v_item ->> 'product_id')::bigint and is_active;
    if not found then raise exception 'A product is unavailable'; end if;
    if not reserved and v_product.inventory_count < v_quantity then raise exception '% does not have enough inventory', v_product.name; end if;
    if v_product.price_mode = 'quote' then raise exception '% requires a custom quote', v_product.name; end if;

    v_spot := null;
    if v_product.price_mode = 'fixed' then
      v_unit := round(v_product.fixed_price, 2);
    else
      begin
        v_spot := (p_spot ->> v_product.metal)::numeric;
      exception when others then
        raise exception 'Invalid spot price';
      end;
      if v_spot is null or v_spot <= 0 then raise exception 'Invalid spot price'; end if;
      v_unit := round((v_spot * v_product.metal_weight_oz) * (1 + v_product.premium_percent / 100) + v_product.premium_fixed, 2);
    end if;

    if v_unit is null or v_unit<=0 then raise exception 'Price unavailable'; end if;
    regular:=round(v_unit*1.04,2);
    wire:=round(regular*(1-rate/100),2);
    v_lines:=v_lines||jsonb_build_array(jsonb_build_object(
      'product_id',v_product.id,'sku',v_product.sku,'product_name',v_product.name,'metal',v_product.metal,
      'metal_weight_oz',v_product.metal_weight_oz,'quantity',v_quantity,'unit_price',regular,
      'ach_unit',round(wire*1.02,2),'wire_unit',wire,'basis_unit',v_unit,'line_total',regular*v_quantity,
      'image_url',coalesce(v_product.image_url,v_product.image_urls[1]),
      'pricing_snapshot',jsonb_build_object('spot',v_spot,'premium_fixed',v_product.premium_fixed,
        'premium_percent',v_product.premium_percent,'price_mode',v_product.price_mode,
        'regular_unit',regular,'ach_unit',round(wire*1.02,2),'wire_unit',wire,'basis_unit',v_unit)));
  end loop;
  return v_lines;
end $$;

create function private.dual_totals(lines jsonb, rate numeric, promo numeric default 0)
returns jsonb language plpgsql immutable set search_path='' as $$
declare basis numeric; regular numeric; wire numeric; regular_net numeric; wire_net numeric;
begin
 select sum(basis_unit*quantity),sum(unit_price*quantity),sum(wire_unit*quantity)
 into basis,regular,wire from jsonb_to_recordset(lines) l(basis_unit numeric,unit_price numeric,wire_unit numeric,quantity integer);
 if basis is null or promo<0 or basis-promo<=0 then raise exception 'Invalid merchandise total';end if;
 -- Preserve legacy basket rounding where possible and never exceed the sum of posted unit prices.
 regular_net:=least(regular,round(basis*1.04,2))-(round(basis*1.04,2)-round((basis-promo)*1.04,2));
 wire_net:=least(regular_net,wire-round(promo*wire/basis,2));
 return jsonb_build_object('version',1,'rate',rate,'basis_subtotal',basis-promo,'regular_subtotal',regular_net,
 'wire_subtotal',wire_net,'wire_discount',regular_net-wire_net,'regular_adjustment',regular-regular_net,
 'wire_adjustment',wire-wire_net);
end $$;
create function private.dual_quote_result(q public.checkout_quotes)
returns jsonb language sql stable set search_path='' as $$
 select (q.spot_snapshot->'dual') || jsonb_build_object('quote_id',q.id,'line_items',q.line_items,'spot_snapshot',q.spot_snapshot,
 'subtotal',q.subtotal,'shipping',q.shipping_amount,'wire_total',q.wire_total,'card_total',q.card_total,'expires_at',q.expires_at,
 'ach_total',round((q.spot_snapshot->'dual'->>'wire_subtotal')::numeric*1.02,2)+q.shipping_amount,
 'crypto_total',(q.spot_snapshot->'dual'->>'basis_subtotal')::numeric+q.shipping_amount);
$$;
revoke all on function private.dual_lines(jsonb,jsonb,numeric,boolean),private.dual_totals(jsonb,numeric,numeric),private.dual_quote_result(public.checkout_quotes) from public,anon,authenticated;

create or replace function public.create_checkout_quote(p_user_id uuid,p_cart jsonb,p_spot jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare q public.checkout_quotes; lines jsonb; prices jsonb; ship numeric; rate numeric; minutes int;
begin
 if not exists(select 1 from auth.users where id=p_user_id) then raise exception 'A valid customer account is required';end if;
 select (value#>>'{}')::numeric into strict rate from public.app_settings where key='wire_discount_percent';
 select greatest(1,coalesce((select (value#>>'{}')::int from public.app_settings where key='price_lock_minutes'),10)) into minutes;
 lines:=private.dual_lines(p_cart,p_spot,rate,false);prices:=private.dual_totals(lines,rate);
 ship:=private.shipping_for_cart(p_cart,(prices->>'basis_subtotal')::numeric);
 update public.checkout_quotes set status='expired',updated_at=now() where user_id=p_user_id and status='active';
 insert into public.checkout_quotes(user_id,cart,line_items,spot_snapshot,subtotal,shipping_amount,card_surcharge,wire_total,card_total,expires_at)
 values(p_user_id,p_cart,lines,p_spot||jsonb_build_object('dual',prices),(prices->>'regular_subtotal')::numeric,ship,0,
 (prices->>'wire_subtotal')::numeric+ship,(prices->>'regular_subtotal')::numeric+ship,now()+make_interval(mins=>minutes)) returning * into q;
 return private.dual_quote_result(q)||jsonb_build_object('lock_minutes',minutes);
end $$;

create or replace function public.revise_checkout_promo(p_user_id uuid,p_quote_id uuid,p_code text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare q public.checkout_quotes; promo private.store_promos; d numeric:=0; gross numeric; prices jsonb; rate numeric;
begin
 select * into q from public.checkout_quotes where id=p_quote_id and user_id=p_user_id for update;
 if not found or q.status<>'active' or q.expires_at<=clock_timestamp() or not(q.spot_snapshot?'dual') then raise exception 'Refresh price lock' using errcode='P2011';end if;
 rate:=(q.spot_snapshot->'dual'->>'rate')::numeric;
 gross:=(private.dual_totals(q.line_items,rate)->>'basis_subtotal')::numeric;
 if p_code<>'' then
  select * into promo from private.store_promos where code=upper(trim(p_code)) and enabled and used<max_uses;
  if not found then raise exception 'Invalid promo' using errcode='P2010';end if;
  d:=private.promo_discount(gross,promo.kind,promo.amount);
  if d<=0 or gross-d<0.50 then raise exception 'Discount unavailable' using errcode='P2010';end if;
 end if;
 prices:=private.dual_totals(q.line_items,rate,d);
 update public.checkout_quotes set status='expired',updated_at=now() where id=q.id;
 insert into public.checkout_quotes(user_id,cart,line_items,spot_snapshot,subtotal,shipping_amount,card_surcharge,wire_total,card_total,created_at,expires_at)
 values(q.user_id,q.cart,q.line_items,q.spot_snapshot||jsonb_build_object('dual',prices),(prices->>'regular_subtotal')::numeric,q.shipping_amount,0,
 (prices->>'wire_subtotal')::numeric+q.shipping_amount,(prices->>'regular_subtotal')::numeric+q.shipping_amount,q.created_at,q.expires_at) returning * into q;
 if d>0 then insert into private.promo_quotes(quote_id,code,discount) values(q.id,promo.code,d);end if;
 return private.dual_quote_result(q)||jsonb_build_object('promo_code',promo.code,'discount_amount',d);
end $$;
create or replace function public.create_promo_quote(p_user_id uuid,p_cart jsonb,p_spot jsonb,p_code text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare q jsonb;
begin
 q:=public.create_checkout_quote(p_user_id,p_cart,p_spot);
 return public.revise_checkout_promo(p_user_id,(q->>'quote_id')::uuid,p_code);
end $$;

CREATE OR REPLACE FUNCTION public.create_order_from_quote(p_user_id uuid, p_quote_id uuid, p_contact jsonb, p_shipping jsonb, p_payment_method text, p_notes text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_quote public.checkout_quotes%rowtype;
  prices jsonb; chosen_unit numeric;
  v_order_id bigint;
  v_order_number text;
  v_item jsonb;
  v_product public.products%rowtype;
  v_quantity integer;
  v_surcharge numeric(14,2);
  v_total numeric(14,2);
begin
  if p_user_id is null or not exists (select 1 from auth.users where id = p_user_id) then
    raise exception 'A valid customer account is required';
  end if;
  if p_payment_method not in ('wire', 'card', 'crypto', 'ach') then raise exception 'Unsupported payment method'; end if;
  if coalesce(p_contact ->> 'first_name', '') = '' or coalesce(p_contact ->> 'last_name', '') = ''
     or coalesce(p_contact ->> 'email', '') = '' or coalesce(p_contact ->> 'phone', '') = '' then
    raise exception 'Complete contact information is required';
  end if;
  if coalesce(p_shipping ->> 'address_line_1', '') = '' or coalesce(p_shipping ->> 'city', '') = ''
     or coalesce(p_shipping ->> 'state', '') = '' or coalesce(p_shipping ->> 'postal_code', '') = '' then
    raise exception 'A complete shipping address is required';
  end if;

  select * into v_quote
  from public.checkout_quotes
  where id = p_quote_id and user_id = p_user_id
  for update;
  if not found then raise exception 'Checkout quote not found'; end if;
  if v_quote.status <> 'active' or now() >= v_quote.expires_at then
    update public.checkout_quotes set status = 'expired', updated_at = now() where id = p_quote_id;
    raise exception 'The price lock expired. Review the refreshed total and try again.';
  end if;

  if p_shipping->>'fulfillment'='pickup' then
    v_quote.shipping_amount:=0;
    if p_shipping->>'postal_code' is distinct from '10016' or p_shipping->>'address_line_1' is distinct from '149 Madison Avenue' then raise exception 'Invalid pickup office';end if;
  end if;
  prices:=v_quote.spot_snapshot->'dual';
  if prices is not null then
    v_quote.subtotal:=(prices->>case p_payment_method when 'wire' then 'wire_subtotal' when 'ach' then 'wire_subtotal' when 'card' then 'regular_subtotal' else 'basis_subtotal' end)::numeric;
  end if;
  v_surcharge := case when p_payment_method = 'card' and prices is null then v_quote.card_surcharge when p_payment_method = 'ach' then round(v_quote.subtotal * 0.02, 2) else 0 end;
  v_total := round(v_quote.subtotal + v_quote.shipping_amount + v_surcharge, 2);
  if p_payment_method='ach' and v_total > 25000 then raise exception 'ACH maximum is $25,000 including fees' using errcode='P2005'; end if;
  v_order_number := private.next_customer_order_number();

  insert into public.orders (
    order_number, user_id, first_name, last_name, email, phone, payment_method,
    subtotal, payment_surcharge, shipping_amount, total, spot_snapshot,
    price_locked_until, shipping_address, customer_notes
  ) values (
    v_order_number, p_user_id, p_contact ->> 'first_name', p_contact ->> 'last_name',
    lower(p_contact ->> 'email'), p_contact ->> 'phone', p_payment_method,
    v_quote.subtotal, v_surcharge, v_quote.shipping_amount, v_total,
    v_quote.spot_snapshot, v_quote.expires_at, p_shipping, nullif(trim(p_notes), '')
  ) returning id into v_order_id;

  for v_item in select value from jsonb_array_elements(v_quote.line_items)
  loop
    v_quantity := (v_item ->> 'quantity')::integer;
    select * into v_product
    from public.products
    where id = (v_item ->> 'product_id')::bigint and is_active
    for update;
    if not found then raise exception 'A product is unavailable'; end if;
    if v_product.inventory_count < v_quantity then raise exception '% does not have enough inventory', v_product.name; end if;

    chosen_unit:=case when prices is null then (v_item->>'unit_price')::numeric
      when p_payment_method in ('wire','ach') then (v_item->>'wire_unit')::numeric
      when p_payment_method='card' then (v_item->>'unit_price')::numeric else (v_item->>'basis_unit')::numeric end;
    insert into public.order_items (
      order_id, product_id, sku, product_name, metal, metal_weight_oz,
      quantity, unit_price, line_total, pricing_snapshot
    ) values (
      v_order_id, v_product.id, v_item ->> 'sku', v_item ->> 'product_name',
      v_item ->> 'metal', (v_item ->> 'metal_weight_oz')::numeric,
      v_quantity, chosen_unit,
      chosen_unit*v_quantity, v_item -> 'pricing_snapshot'
    );
    update public.products set inventory_count = inventory_count - v_quantity where id = v_product.id;
  end loop;

  update public.checkout_quotes set status = 'used', updated_at = now() where id = p_quote_id;

  return jsonb_build_object(
    'order_id', v_order_id,
    'order_number', v_order_number,
    'subtotal', v_quote.subtotal,
    'shipping', v_quote.shipping_amount,
    'surcharge', v_surcharge,
    'total', v_total,
    'price_locked_until', v_quote.expires_at
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.refresh_card_order_quote(p_order_id bigint, p_spot jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_order public.orders%rowtype;
  v_item public.order_items%rowtype;
  v_product public.products%rowtype;
  v_spot numeric;
  v_unit numeric(14,2);
  v_line numeric(14,2);
  v_subtotal numeric(14,2) := 0;
  v_shipping numeric(14,2);
  v_surcharge numeric(14,2);
  v_total numeric(14,2);
  v_shipping_flat numeric := 35;
  v_free_shipping_threshold numeric := 5000;
  v_card_surcharge_percent numeric := 4;
  v_lock_minutes integer := 10;
  v_expires_at timestamptz;
  cart jsonb; prices jsonb; rate numeric; entry jsonb;
  v_lines jsonb;
  d numeric:=0;
begin
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception 'Order not found'; end if;
  if v_order.payment_method <> 'card' then raise exception 'Only card orders can be repriced here'; end if;
  if v_order.payment_status in ('paid', 'refunded', 'disputed') then raise exception 'This order cannot be repriced'; end if;
  if v_order.status in ('cancelled', 'completed', 'shipped') then raise exception 'This order cannot be repriced'; end if;

  select coalesce((select (value #>> '{}')::numeric from public.app_settings where key = 'shipping_flat'), 35) into v_shipping_flat;
  select coalesce((select (value #>> '{}')::numeric from public.app_settings where key = 'free_shipping_threshold'), 5000) into v_free_shipping_threshold;
  select coalesce((select (value #>> '{}')::numeric from public.app_settings where key = 'card_surcharge_percent'), 4) into v_card_surcharge_percent;
  select greatest(1, coalesce((select (value #>> '{}')::integer from public.app_settings where key = 'price_lock_minutes'), 10)) into v_lock_minutes;

  if v_order.spot_snapshot?'dual' then
    select jsonb_agg(jsonb_build_object('product_id',product_id,'quantity',quantity) order by id) into cart from public.order_items where order_id=p_order_id;
    select (value#>>'{}')::numeric into strict rate from public.app_settings where key='wire_discount_percent';
    v_lines:=private.dual_lines(cart,p_spot,rate,true);
    prices:=private.dual_totals(v_lines,rate);
    v_subtotal:=(prices->>'basis_subtotal')::numeric;
    v_shipping:=case when v_order.shipping_address->>'fulfillment'='pickup' then 0 else private.shipping_for_cart(cart,v_subtotal) end;
    if v_order.promo_code is not null then
      select private.promo_discount(v_subtotal,kind,amount) into strict d from private.store_promos where code=v_order.promo_code;
      if v_subtotal-d<0.50 then raise exception 'Discount unavailable' using errcode='P2005';end if;
      prices:=private.dual_totals(v_lines,rate,d);
    end if;
    for entry in select value from jsonb_array_elements(v_lines) loop
      update public.order_items set unit_price=(entry->>'unit_price')::numeric,
        line_total=quantity*(entry->>'unit_price')::numeric,pricing_snapshot=entry->'pricing_snapshot'
        where order_id=p_order_id and product_id=(entry->>'product_id')::bigint;
    end loop;
    v_subtotal:=(prices->>'regular_subtotal')::numeric;v_surcharge:=0;v_total:=v_subtotal+v_shipping;
    p_spot:=p_spot||jsonb_build_object('dual',prices);
  else
  for v_item in select * from public.order_items where order_id = p_order_id order by id for update
  loop
    select * into v_product from public.products where id = v_item.product_id;
    if not found or not v_product.is_active then raise exception 'A product is unavailable'; end if;
    v_spot := null;
    if v_product.price_mode = 'fixed' then
      v_unit := round(v_product.fixed_price, 2);
    else
      begin
        v_spot := (p_spot ->> v_product.metal)::numeric;
      exception when others then
        raise exception 'Invalid spot price';
      end;
      if v_spot <= 0 then raise exception 'Invalid spot price'; end if;
      v_unit := round((v_spot * v_product.metal_weight_oz) * (1 + v_product.premium_percent / 100) + v_product.premium_fixed, 2);
    end if;
    v_line := round(v_unit * v_item.quantity, 2);
    v_subtotal := v_subtotal + v_line;
    update public.order_items
    set unit_price = v_unit,
        line_total = v_line,
        pricing_snapshot = jsonb_build_object(
          'spot', v_spot,
          'premium_fixed', v_product.premium_fixed,
          'premium_percent', v_product.premium_percent,
          'price_mode', v_product.price_mode
        )
    where id = v_item.id;
  end loop;

  v_shipping := case when v_order.shipping_address->>'fulfillment'='pickup' then 0 else private.shipping_for_cart((select jsonb_agg(jsonb_build_object('product_id',product_id)) from public.order_items where order_id=p_order_id),v_subtotal) end;
  if v_order.promo_code is not null then
    select private.promo_discount(v_subtotal,kind,amount) into strict d from private.store_promos where code=v_order.promo_code;
    if v_subtotal-d<0.50 then raise exception 'Contact support to reprice this discounted order.' using errcode='P2005';end if;
    v_subtotal:=v_subtotal-d;
  end if;
  v_surcharge := round(v_subtotal * v_card_surcharge_percent / 100, 2);
  v_total := round(v_subtotal + v_shipping + v_surcharge, 2);
  end if;
  v_expires_at := now() + make_interval(mins => v_lock_minutes);

  update public.orders
  set discount_amount=d, subtotal = v_subtotal,
      shipping_amount = v_shipping,
      payment_surcharge = v_surcharge,
      total = v_total,
      spot_snapshot = p_spot,
      price_locked_until = v_expires_at,
      payment_due_at = v_expires_at,
      updated_at = now()
  where id = p_order_id;

  update public.payment_attempts
  set amount = v_total, expires_at = v_expires_at, updated_at = now()
  where order_id = p_order_id and provider = 'stripe' and status in ('created', 'failed', 'expired');

  select coalesce(jsonb_agg(jsonb_build_object(
    'product_id', oi.product_id,
    'product_name', oi.product_name,
    'quantity', oi.quantity,'ach_unit',round((oi.pricing_snapshot->>'wire_unit')::numeric*1.02,2),'wire_unit',oi.pricing_snapshot->'wire_unit','basis_unit',oi.pricing_snapshot->'basis_unit',
    'unit_price', oi.unit_price,
    'line_total', oi.line_total,
    'image_url', coalesce(p.image_url, p.image_urls[1])
  ) order by oi.id), '[]'::jsonb)
  into v_lines
  from public.order_items oi
  left join public.products p on p.id = oi.product_id
  where oi.order_id = p_order_id;

  return coalesce(prices,'{}'::jsonb)||jsonb_build_object('wire_total',coalesce((prices->>'wire_subtotal')::numeric,v_subtotal)+v_shipping,
    'order_id', p_order_id,
    'promo_code',v_order.promo_code,'discount_amount',d,'order_number', v_order.order_number,
    'first_name', v_order.first_name,
    'last_name', v_order.last_name,
    'email', v_order.email,
    'phone', v_order.phone,
    'shipping_address', v_order.shipping_address,
    'line_items', v_lines,
    'spot_snapshot', p_spot,
    'subtotal', v_subtotal,
    'shipping', v_shipping,
    'card_surcharge', v_surcharge,
    'card_total', v_total,
    'expires_at', v_expires_at,
    'lock_minutes', v_lock_minutes
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.convert_unpaid_card_order_to_wire(p_order_id bigint, p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_order public.orders%rowtype;
  v_wire_total numeric(14,2);
begin
  select *
  into v_order
  from public.orders
  where id = p_order_id
    and user_id = p_user_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'Order not found';
  end if;

  if v_order.payment_method = 'wire' then
    return jsonb_build_object(
      'order_id', v_order.id,
      'order_number', v_order.order_number,
      'payment_method', v_order.payment_method,
      'subtotal', v_order.subtotal,
      'shipping', v_order.shipping_amount,
      'surcharge', v_order.payment_surcharge,
      'total', v_order.total,
      'price_locked_until', v_order.price_locked_until
    );
  end if;

  if v_order.payment_method <> 'card' then
    raise exception 'Only an unpaid card order can change to bank wire';
  end if;
  if v_order.payment_status in ('paid', 'refunded', 'disputed') then
    raise exception 'This order can no longer change payment method';
  end if;
  if v_order.status in ('cancelled', 'completed', 'shipped') then
    raise exception 'This order can no longer change payment method';
  end if;

  if v_order.spot_snapshot?'dual' then
    v_order.subtotal:=(v_order.spot_snapshot->'dual'->>'wire_subtotal')::numeric;
    update public.order_items set unit_price=(pricing_snapshot->>'wire_unit')::numeric,
      line_total=quantity*(pricing_snapshot->>'wire_unit')::numeric where order_id=v_order.id;
  end if;
  v_wire_total := round(v_order.subtotal + v_order.shipping_amount, 2);

  update public.payment_attempts
  set status = 'expired',
      checkout_url = null,
      expires_at = now(),
      updated_at = now()
  where order_id = v_order.id
    and provider = 'stripe'
    and status in ('created', 'pending', 'confirming');

  update public.orders
  set payment_method = 'wire',subtotal=v_order.subtotal,
      payment_status = 'unpaid',
      payment_provider = null,
      provider_payment_id = null,
      provider_checkout_url = null,
      payment_due_at = null,
      payment_surcharge = 0,
      total = v_wire_total,
      status = 'pending_review',
      updated_at = now()
  where id = v_order.id
  returning * into v_order;

  return jsonb_build_object(
    'order_id', v_order.id,
    'order_number', v_order.order_number,
    'payment_method', v_order.payment_method,
    'subtotal', v_order.subtotal,
    'shipping', v_order.shipping_amount,
    'surcharge', v_order.payment_surcharge,
    'total', v_order.total,
    'price_locked_until', v_order.price_locked_until
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.place_checkout_order(p_user_id uuid, p_quote_id uuid, p_contact jsonb, p_shipping jsonb, p_payment_method text, p_notes text, p_terms jsonb, p_wire_agreement jsonb, p_user_agent text, p_ip_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare result jsonb; existing_id bigint; o public.orders%rowtype;
begin
 if p_terms->'accepted' is distinct from 'true'::jsonb or coalesce(p_terms->>'version','') not in ('2026-10-22','2026-10-22-v2','2026-11-29') then
   raise exception 'Accept the current Terms of Purchase before placing the order.' using errcode='P2006'; end if;
 perform id from public.checkout_quotes where id=p_quote_id and user_id=p_user_id for update;
 if not found then raise exception 'Checkout quote not found' using errcode='P0002'; end if;
 select order_id into existing_id from private.checkout_order_receipts where quote_id=p_quote_id and user_id=p_user_id;
 if existing_id is not null then
   select * into o from public.orders where id=existing_id and user_id=p_user_id;
   return jsonb_build_object('order_id',o.id,'order_number',o.order_number,'payment_method',o.payment_method,'total',o.total,
     'subtotal',o.subtotal,'shipping',o.shipping_amount,'surcharge',o.payment_surcharge,'price_locked_until',o.price_locked_until,'payment_due_at',o.payment_due_at);
 end if;
 if exists(select 1 from public.checkout_quotes where id=p_quote_id and spot_snapshot?'dual') and p_terms->>'version'<>'2026-11-29' then
   raise exception 'Refresh checkout and accept current terms' using errcode='P2006';end if;
 result:=public.create_order_from_quote(p_user_id,p_quote_id,p_contact,p_shipping,p_payment_method,p_notes);
 update public.orders set terms_version=p_terms->>'version',terms_accepted_at=clock_timestamp(),
   terms_user_agent=left(p_user_agent,500),terms_ip_hash=case when p_ip_hash ~ '^[a-f0-9]{64}$' then p_ip_hash else null end,
   payment_provider=case p_payment_method when 'wire' then 'manual_wire' when 'card' then 'stripe' when 'ach' then 'stripe' else 'nowpayments' end,
   payment_reference=order_number,payment_due_at=price_locked_until
 where id=(result->>'order_id')::bigint;
 if p_payment_method='wire' then result:=public.accept_wire_order((result->>'order_id')::bigint,p_user_id,p_wire_agreement,p_user_agent,p_ip_hash); end if;
 -- Wire acceptance keeps its own immutable agreement; record the actual general terms separately.
 update public.orders set terms_version=p_terms->>'version' where id=(result->>'order_id')::bigint;
 insert into private.checkout_order_receipts values(p_quote_id,(result->>'order_id')::bigint,p_user_id);
 return result;
end $function$;

-- Preserve the existing merchandise eligibility basis and final charge caps.
do $$
declare src text; changed text;
begin
 src:=pg_get_functiondef('private.enforce_card_cart_limit()'::regprocedure);
 changed:=replace(src,'new.subtotal>10000','coalesce((new.spot_snapshot->''dual''->>''basis_subtotal'')::numeric,new.subtotal)>10000');
 if src=changed then raise exception 'Unexpected card eligibility definition';end if;
 execute changed;
end $$;
-- Capture the same locked discount in existing outbox payloads at insertion.
create function private.dual_email_snapshot() returns trigger language plpgsql set search_path='' as $$
declare prices jsonb;
begin
 select spot_snapshot->'dual' into prices from public.orders where id=new.order_id;
 if prices is not null then new.order_snapshot:=new.order_snapshot||jsonb_build_object('dual',prices);end if;
 return new;
end $$;
revoke all on function private.dual_email_snapshot() from public,anon,authenticated;
create trigger capture_dual_email before insert on public.order_email_outbox for each row execute function private.dual_email_snapshot();

do $$
declare src text; changed text;
begin
 src:=pg_get_functiondef('public.order_document_state(bigint)'::regprocedure);
 changed:=replace(src,'''subtotal'',o.subtotal','''dual'',o.spot_snapshot->''dual'',''subtotal'',o.subtotal');
 if src=changed then raise exception 'Unexpected document state definition';end if;
 execute changed;
end $$;
