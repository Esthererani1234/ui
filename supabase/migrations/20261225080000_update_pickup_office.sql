-- Normalize requests still in flight from the previous order worker.
do $migration$
declare
  fn regprocedure := 'public.create_order_from_quote(uuid,uuid,jsonb,jsonb,text,text)'::regprocedure;
  body text := pg_get_functiondef(fn);
  original text := $old$    if p_shipping->>'postal_code' is distinct from '10016' or p_shipping->>'address_line_1' is distinct from '149 Madison Avenue' then raise exception 'Invalid pickup office';end if;$old$;
  updated text := $new$    if p_shipping->>'postal_code' = '10016' and p_shipping->>'address_line_1' = '149 Madison Avenue' then
      p_shipping := p_shipping || '{"address_line_1":"2 W 46th Street","address_line_2":"Suite 900","postal_code":"10036"}'::jsonb;
    end if;
    if p_shipping->>'postal_code' is distinct from '10036'
       or p_shipping->>'address_line_1' is distinct from '2 W 46th Street'
       or p_shipping->>'address_line_2' is distinct from 'Suite 900'
       or p_shipping->>'city' is distinct from 'New York'
       or p_shipping->>'state' is distinct from 'NY' then
      raise exception 'Invalid pickup office';
    end if;$new$;
begin
  if strpos(body, original) = 0 then raise exception 'Unexpected pickup guard'; end if;
  execute replace(body, original, updated);
end $migration$;
