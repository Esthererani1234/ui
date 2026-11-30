CREATE OR REPLACE FUNCTION public.create_order_from_quote(p_user_id uuid, p_quote_id uuid, p_contact jsonb, p_shipping jsonb, p_payment_method text, p_notes text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_quote public.checkout_quotes%rowtype;
  prices jsonb; chosen_unit numeric; chosen_line numeric;
  ach_priced boolean; wire_gross numeric; running_wire numeric := 0; allocated numeric := 0;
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
  ach_priced := p_payment_method = 'ach' and prices is not null;
  if ach_priced then
    -- The advertised ACH merchandise price includes its entire payment-method difference.
    v_quote.subtotal := round(v_quote.subtotal * 1.02, 2);
    select sum((item->>'wire_unit')::numeric * (item->>'quantity')::int)
      into wire_gross from jsonb_array_elements(v_quote.line_items) as entry(item);
    if wire_gross is null or wire_gross <= 0 then raise exception 'Invalid locked ACH merchandise'; end if;
  end if;
  v_surcharge := case
    when prices is null and p_payment_method = 'card' then v_quote.card_surcharge
    when prices is null and p_payment_method = 'ach' then round(v_quote.subtotal * 0.02, 2)
    else 0 end;
  v_total := round(v_quote.subtotal + v_quote.shipping_amount + v_surcharge, 2);
  if p_payment_method='ach' and v_total > 25000 then raise exception 'ACH maximum order total is $25,000' using errcode='P2005'; end if;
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
      when ach_priced then coalesce((v_item->>'ach_unit')::numeric,round((v_item->>'wire_unit')::numeric * 1.02,2))
      when p_payment_method='wire' then (v_item->>'wire_unit')::numeric
      when p_payment_method='card' then (v_item->>'unit_price')::numeric else (v_item->>'basis_unit')::numeric end;
    chosen_line := chosen_unit * v_quantity;
    if ach_priced then
      -- Allocate any promo and basket-level rounding so invoice lines sum to the locked subtotal.
      running_wire := running_wire + (v_item->>'wire_unit')::numeric * v_quantity;
      chosen_line := round(v_quote.subtotal * running_wire / wire_gross, 2) - allocated;
      allocated := allocated + chosen_line;
    end if;
    insert into public.order_items (
      order_id, product_id, sku, product_name, metal, metal_weight_oz,
      quantity, unit_price, line_total, pricing_snapshot
    ) values (
      v_order_id, v_product.id, v_item ->> 'sku', v_item ->> 'product_name',
      v_item ->> 'metal', (v_item ->> 'metal_weight_oz')::numeric,
      v_quantity, chosen_unit,
      chosen_line, v_item -> 'pricing_snapshot'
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
