begin;
-- Products may carry an optional deadline; regular products are unaffected.
create function ice_private.check_preorder_deadline() returns trigger
language plpgsql security definer set search_path='' as $$
declare d text;
begin
 for d in
  select p->>'order_until' from public.ice_store s
  cross join lateral jsonb_array_elements(s.products) p
  join lateral jsonb_each(new.items) i on i.key=p->>'id'
  where s.id=1 and nullif(p->>'order_until','') is not null
 loop
  if d !~ '^\d{4}-\d{2}-\d{2}$' or d::date < (now() at time zone 'America/Araguaina')::date then
   raise exception 'Prazo de encomenda encerrado. Atualize a sacola.';
  end if;
 end loop;
 return new;
end $$;
revoke all on function ice_private.check_preorder_deadline() from public,anon,authenticated;
create trigger ice_preorder_deadline before insert on public.ice_orders for each row execute function ice_private.check_preorder_deadline();
commit;
