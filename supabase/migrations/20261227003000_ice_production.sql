begin;
-- Production ledger: no changes to existing stock or checkout tables.
create table public.ice_ingredients (
 id uuid primary key default gen_random_uuid(),
 name text not null check (length(btrim(name)) between 1 and 120),
 unit text not null check (unit in ('kg','g','L','ml','un')),
 quantity numeric(14,3) not null default 0 check (quantity >= 0 and quantity <= 100000000),
 unit_cost numeric(14,4) not null check (unit_cost >= 0 and unit_cost <= 1000000),
 minimum numeric(14,3) not null default 0 check (minimum >= 0 and minimum <= 100000000),
 version bigint not null default 0 check(version >= 0),
 created_at timestamptz not null default now()
);
create unique index ice_ingredients_unique_name on public.ice_ingredients (lower(btrim(name)));
create table public.ice_production_batches (
 id uuid primary key, lot text not null unique check(length(btrim(lot)) between 1 and 80),
 product_id text not null check(length(product_id) between 1 and 100),
 product_name text not null check(length(product_name) between 1 and 180),
 made_on date not null, expires_on date not null check(expires_on >= made_on),
 units integer not null check(units between 1 and 100000),
 additional_cost numeric(14,4) not null check(additional_cost between 0 and 1000000),
 notes text not null default '' check(length(notes) <= 500),
 created_at timestamptz not null default now()
);
create table public.ice_production_usage (
 batch_id uuid not null references public.ice_production_batches(id),
 ingredient_id uuid not null references public.ice_ingredients(id),
 ingredient_name text not null, unit text not null,
 quantity numeric(14,3) not null check(quantity > 0),
 unit_cost numeric(14,4) not null check(unit_cost >= 0),
 primary key(batch_id,ingredient_id)
);
create index ice_production_batch_expiry on public.ice_production_batches(expires_on);
alter table public.ice_ingredients enable row level security;
alter table public.ice_production_batches enable row level security;
alter table public.ice_production_usage enable row level security;
revoke all on public.ice_ingredients, public.ice_production_batches, public.ice_production_usage from public, anon, authenticated;
grant select, insert, update on public.ice_ingredients to authenticated;
grant select on public.ice_production_batches, public.ice_production_usage to authenticated;
create policy ingredient_staff_read on public.ice_ingredients for select to authenticated using ((select public.ice_is_staff()));
create policy ingredient_staff_insert on public.ice_ingredients for insert to authenticated with check ((select public.ice_is_staff()));
create policy ingredient_staff_update on public.ice_ingredients for update to authenticated using ((select public.ice_is_staff())) with check ((select public.ice_is_staff()));
create policy production_staff_read on public.ice_production_batches for select to authenticated using ((select public.ice_is_staff()));
create policy production_usage_staff_read on public.ice_production_usage for select to authenticated using ((select public.ice_is_staff()));
-- Security definer is confined to the existing private schema. The staff check
-- is mandatory; the function only writes the three new ledger tables.
create function ice_private.record_production(
 p_id uuid,p_lot text,p_product_id text,p_made_on date,p_expires_on date,
 p_units integer,p_additional_cost numeric,p_notes text,p_uses jsonb
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
 item jsonb; ing public.ice_ingredients%rowtype; q numeric;
 product jsonb; current_id uuid;
begin
 if not coalesce(ice_private.is_staff(),false) then raise exception 'Acesso à produção não autorizado'; end if;
 -- Advisory lock serializes a retry of the same request; sorted ingredient row
 -- locks serialize concurrent consumption without lost quantities.
 perform pg_advisory_xact_lock(hashtextextended(p_id::text,0));
 select id into current_id from public.ice_production_batches where id=p_id;
 if found then return current_id; end if;
 if p_made_on > (now() at time zone 'America/Araguaina')::date then raise exception 'Data de fabricação futura'; end if;
 select x into product from public.ice_store s cross join lateral jsonb_array_elements(s.products) x
 where s.id=1 and x->>'id'=p_product_id and coalesce(x->>'category','') <> 'Combos';
 if product is null then raise exception 'Selecione um sabor válido'; end if;
 if p_uses is null or jsonb_typeof(p_uses)<>'array' then raise exception 'Ingredientes inválidos'; end if;
 if jsonb_array_length(p_uses)>100 then raise exception 'Máximo de 100 ingredientes por lote'; end if;
 insert into public.ice_production_batches(id,lot,product_id,product_name,made_on,expires_on,units,additional_cost,notes)
 values (p_id,btrim(p_lot),p_product_id,product->>'name',p_made_on,p_expires_on,p_units,p_additional_cost,coalesce(p_notes,''));
 for item in select value from jsonb_array_elements(p_uses) order by value->>'ingredient_id' loop
  q:=(item->>'quantity')::numeric;
  if q is null or q <= 0 or q > 100000000 or round(q,3)<>q or q::text='NaN' then raise exception 'Quantidade inválida'; end if;
  select * into ing from public.ice_ingredients where id=(item->>'ingredient_id')::uuid for update;
  if not found then raise exception 'Ingrediente não encontrado'; end if;
  if ing.quantity < q then raise exception 'Saldo insuficiente: %',ing.name; end if;
  insert into public.ice_production_usage(batch_id,ingredient_id,ingredient_name,unit,quantity,unit_cost)
  values(p_id,ing.id,ing.name,ing.unit,q,ing.unit_cost);
  update public.ice_ingredients set quantity=quantity-q,version=version+1 where id=ing.id;
 end loop;
 return p_id;
end $$;
revoke all on function ice_private.record_production(uuid,text,text,date,date,integer,numeric,text,jsonb) from public,anon,authenticated;
grant execute on function ice_private.record_production(uuid,text,text,date,date,integer,numeric,text,jsonb) to authenticated;
create function public.ice_record_production(
 p_id uuid,p_lot text,p_product_id text,p_made_on date,p_expires_on date,
 p_units integer,p_additional_cost numeric,p_notes text,p_uses jsonb
) returns uuid language sql security invoker set search_path = '' as $$
 select ice_private.record_production(p_id,p_lot,p_product_id,p_made_on,p_expires_on,p_units,p_additional_cost,p_notes,p_uses)
$$;
revoke all on function public.ice_record_production(uuid,text,text,date,date,integer,numeric,text,jsonb) from public,anon,authenticated;
grant execute on function public.ice_record_production(uuid,text,text,date,date,integer,numeric,text,jsonb) to authenticated;
commit;
