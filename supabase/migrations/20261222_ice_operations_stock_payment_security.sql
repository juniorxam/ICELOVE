BEGIN;
-- Payment capabilities are not visible to clients; only the hash is retained server-side.
create table public.ice_order_access (
 order_id uuid primary key references public.ice_orders(id) on delete cascade,
 access_hash bytea,
 legacy boolean not null default false,
 created_at timestamptz not null default now(),
 check ((legacy and access_hash is null) or (not legacy and access_hash is not null and octet_length(access_hash)=32))
);
alter table public.ice_order_access enable row level security;
revoke all on public.ice_order_access from public, anon, authenticated;
grant select on public.ice_order_access to service_role;
-- Preserve already registered guest orders only; do not grant legacy access to future ones.
insert into public.ice_order_access(order_id,legacy)
 select id,true from public.ice_orders where customer_id is null;
create table public.ice_payment_limits(
 order_id uuid references public.ice_orders(id) on delete cascade,
 bucket text not null check(bucket in ('create','status','webhook')),
 window_start timestamptz not null default now(),
 attempts integer not null default 1 check(attempts>=1),
 primary key(order_id,bucket)
);
alter table public.ice_payment_limits enable row level security;
revoke all on public.ice_payment_limits from public,anon,authenticated;
create function public.ice_payment_allow(p_order uuid,p_bucket text) returns boolean
language plpgsql security definer set search_path='' as $lim$
declare n integer; max_count integer;
begin
 max_count:=case p_bucket when 'create' then 5 when 'status' then 12 when 'webhook' then 20 else 0 end;
 if max_count=0 then return false;end if;
 insert into public.ice_payment_limits(order_id,bucket) values(p_order,p_bucket)
 on conflict(order_id,bucket) do update set
 attempts=case when public.ice_payment_limits.window_start<now()-interval '1 minute' then 1 else public.ice_payment_limits.attempts+1 end,
 window_start=case when public.ice_payment_limits.window_start<now()-interval '1 minute' then now() else public.ice_payment_limits.window_start end
 returning attempts into n;
 return n<=max_count;
end;
$lim$;
revoke all on function public.ice_payment_allow(uuid,text) from public,anon,authenticated;
grant execute on function public.ice_payment_allow(uuid,text) to service_role;
create function ice_private.place_order_secure(p_id uuid,p_items jsonb,p_customer jsonb,p_note text,p_fulfillment text,p_payment text,p_total numeric,p_quote_id uuid,p_coupon_code text,p_access_token text) returns jsonb
language plpgsql security definer set search_path='' as $secure$
declare hashed bytea; existing_hash bytea; result jsonb;
begin
 if p_id is null or p_access_token is null or p_access_token !~ '^[A-Za-z0-9_-]{43}$' then raise exception 'Identificador de pagamento inválido';end if;
 hashed:=sha256(convert_to(p_access_token,'UTF8'));
 perform pg_advisory_xact_lock(hashtextextended(p_id::text,0));
 if exists(select 1 from public.ice_orders where id=p_id) then
  select access_hash into existing_hash from public.ice_order_access where order_id=p_id and not legacy;
  if existing_hash is null or existing_hash<>hashed then raise exception 'Identificador de pedido em uso';end if;
 end if;
 result:=ice_private.place_order(p_id,p_items,p_customer,p_note,p_fulfillment,p_payment,p_total,p_quote_id,p_coupon_code);
 insert into public.ice_order_access(order_id,access_hash) values(p_id,hashed) on conflict(order_id) do nothing;
 return result;
end;
$secure$;
revoke all on function ice_private.place_order_secure(uuid,jsonb,jsonb,text,text,text,numeric,uuid,text,text) from public;
grant execute on function ice_private.place_order_secure(uuid,jsonb,jsonb,text,text,text,numeric,uuid,text,text) to anon,authenticated;
create function public.ice_place_order_secure(p_id uuid,p_items jsonb,p_customer jsonb,p_note text,p_fulfillment text,p_payment text,p_total numeric,p_quote_id uuid,p_coupon_code text,p_access_token text) returns jsonb
language sql security invoker set search_path='' as $wrap$
select ice_private.place_order_secure(p_id,p_items,p_customer,p_note,p_fulfillment,p_payment,p_total,p_quote_id,p_coupon_code,p_access_token)
$wrap$;
revoke all on function public.ice_place_order_secure(uuid,jsonb,jsonb,text,text,text,numeric,uuid,text,text) from public;
grant execute on function public.ice_place_order_secure(uuid,jsonb,jsonb,text,text,text,numeric,uuid,text,text) to anon,authenticated;

create table ice_private.stock_levels(product_id text primary key, tracked boolean not null default false, available integer not null default 0 check(available between 0 and 100000000), version bigint not null default 0);
create table ice_private.stock_reservations(order_id uuid not null references public.ice_orders(id) on delete restrict, product_id text not null references ice_private.stock_levels(product_id) on delete restrict, qty integer not null check(qty between 1 and 50), state text not null default 'held' check(state in ('held','consumed','released')), primary key(order_id,product_id));
alter table ice_private.stock_levels enable row level security;
alter table ice_private.stock_reservations enable row level security;
revoke all on ice_private.stock_levels,ice_private.stock_reservations from public,anon,authenticated;
create function ice_private.reserve_order_stock() returns trigger language plpgsql security definer set search_path='' as $fn$
declare item record; level ice_private.stock_levels%rowtype;
begin
 for item in select key,value::int as qty from jsonb_each_text(new.items) order by key loop
  perform pg_advisory_xact_lock(hashtextextended('ice-stock:'||item.key,0));
  select * into level from ice_private.stock_levels where product_id=item.key for update;
  if found and level.tracked then
   if level.available<item.qty then raise exception 'Quantidade indisponível. Atualize sua sacola.'; end if;
   update ice_private.stock_levels set available=available-item.qty,version=version+1 where product_id=item.key;
   insert into ice_private.stock_reservations(order_id,product_id,qty) values(new.id,item.key,item.qty);
  end if;
 end loop;
 return new;
end;$fn$;
create trigger ice_reserve_stock after insert on public.ice_orders for each row execute function ice_private.reserve_order_stock();
create function ice_private.stock_payment_guard() returns trigger language plpgsql security definer set search_path='' as $fn$
declare s text;
begin
 select status into s from public.ice_orders where id=new.order_id for update;
 if s='Cancelado' or exists(select 1 from ice_private.stock_reservations where order_id=new.order_id and state='released') then raise exception 'Pedido cancelado; monte uma nova sacola.'; end if;
 return new;
end;$fn$;
create trigger ice_stock_payment_guard before insert on public.ice_payments for each row execute function ice_private.stock_payment_guard();
create function ice_private.confirm_order_stock() returns trigger language plpgsql security definer set search_path='' as $fn$
begin
 if new.state='paid' then update ice_private.stock_reservations set state='consumed' where order_id=new.order_id and state='held'; end if;
 return new;
end;$fn$;
create trigger ice_stock_paid after insert or update of state on public.ice_payments for each row execute function ice_private.confirm_order_stock();
create function ice_private.release_cancelled_stock() returns trigger language plpgsql security definer set search_path='' as $fn$
declare item record;
begin
 if old.status='Cancelado' and new.status<>'Cancelado' and exists(select 1 from ice_private.stock_reservations where order_id=new.id and state='released') then raise exception 'Estoque já liberado; efetue um novo pedido.'; end if;
 if new.status='Cancelado' and old.status<>'Cancelado' and exists(select 1 from ice_private.stock_reservations where order_id=new.id and state='held') and exists(select 1 from public.ice_payments where order_id=new.id) then raise exception 'Há pagamento iniciado; confira com a operadora antes de cancelar.'; end if;
 if new.status='Cancelado' and old.status<>'Cancelado' and not exists(select 1 from public.ice_payments where order_id=new.id) then
  for item in select product_id,qty from ice_private.stock_reservations where order_id=new.id and state='held' order by product_id loop
   perform pg_advisory_xact_lock(hashtextextended('ice-stock:'||item.product_id,0));
   update ice_private.stock_levels set available=available+item.qty,version=version+1 where product_id=item.product_id;
   update ice_private.stock_reservations set state='released' where order_id=new.id and product_id=item.product_id and state='held';
  end loop;
 end if;
 return new;
end;$fn$;
create trigger ice_stock_cancel after update of status on public.ice_orders for each row execute function ice_private.release_cancelled_stock();
create function ice_private.stock_availability() returns jsonb language sql stable security definer set search_path='' as $fn$ select coalesce(jsonb_object_agg(product_id,available),'{}'::jsonb) from ice_private.stock_levels where tracked $fn$;
create function public.ice_stock_availability() returns jsonb language sql stable security invoker set search_path='' as $fn$ select ice_private.stock_availability() $fn$;
create function ice_private.stock_admin() returns jsonb language plpgsql stable security definer set search_path='' as $fn$
begin
 if not ice_private.is_staff() then raise exception 'Acesso negado'; end if;
 return coalesce((select jsonb_object_agg(product_id,jsonb_build_object('tracked',tracked,'available',available,'version',version)) from ice_private.stock_levels),'{}'::jsonb);
end;$fn$;
create function public.ice_stock_admin() returns jsonb language sql stable security invoker set search_path='' as $fn$ select ice_private.stock_admin() $fn$;
create function ice_private.stock_set(p_product_id text,p_tracked boolean,p_available int,p_version bigint) returns jsonb language plpgsql security definer set search_path='' as $fn$
declare level ice_private.stock_levels%rowtype;
begin
 if not ice_private.is_staff() then raise exception 'Acesso negado'; end if;
 if p_product_id is null or p_tracked is null or p_available is null or p_available<0 or p_available>100000 then raise exception 'Estoque inválido'; end if;
 if not exists(select 1 from public.ice_store s cross join lateral jsonb_array_elements(s.products) p where s.id=1 and p->>'id'=p_product_id) then raise exception 'Sabor não encontrado'; end if;
 perform pg_advisory_xact_lock(hashtextextended('ice-stock:'||p_product_id,0));
 select * into level from ice_private.stock_levels where product_id=p_product_id for update;
 if found then
  if p_version is distinct from level.version then raise exception 'Estoque alterado. Atualize e tente novamente.'; end if;
  update ice_private.stock_levels set tracked=p_tracked,available=p_available,version=version+1 where product_id=p_product_id returning * into level;
 else
  if p_version is not null then raise exception 'Estoque alterado. Atualize e tente novamente.'; end if;
  insert into ice_private.stock_levels(product_id,tracked,available) values(p_product_id,p_tracked,p_available) returning * into level;
 end if;
 return jsonb_build_object('tracked',level.tracked,'available',level.available,'version',level.version);
end;$fn$;
create function public.ice_stock_set(p_product_id text,p_tracked boolean,p_available int,p_version bigint) returns jsonb language sql security invoker set search_path='' as $fn$ select ice_private.stock_set(p_product_id,p_tracked,p_available,p_version) $fn$;
create function ice_private.stock_expire_order(p_id uuid) returns boolean language plpgsql security definer set search_path='' as $fn$
declare o public.ice_orders%rowtype;
begin
 if not ice_private.is_staff() then raise exception 'Acesso negado'; end if;
 select * into o from public.ice_orders where id=p_id for update;
 if not found or o.status<>'Pedido recebido' or o.created_at>now()-interval '1 hour' or exists(select 1 from public.ice_payments where order_id=p_id) then return false; end if;
 update public.ice_orders set status='Cancelado' where id=p_id;
 return true;
end;$fn$;
create function public.ice_stock_expire_order(p_id uuid) returns boolean language sql security invoker set search_path='' as $fn$ select ice_private.stock_expire_order(p_id) $fn$;
revoke execute on function ice_private.reserve_order_stock(),ice_private.stock_payment_guard(),ice_private.confirm_order_stock(),ice_private.release_cancelled_stock() from public,anon,authenticated;
revoke execute on function ice_private.stock_availability(),public.ice_stock_availability() from public,anon,authenticated;
grant execute on function ice_private.stock_availability(),public.ice_stock_availability() to anon,authenticated;
revoke execute on function ice_private.stock_admin(),public.ice_stock_admin(),ice_private.stock_set(text,boolean,int,bigint),public.ice_stock_set(text,boolean,int,bigint),ice_private.stock_expire_order(uuid),public.ice_stock_expire_order(uuid) from public,anon,authenticated;
grant execute on function ice_private.stock_admin(),public.ice_stock_admin(),ice_private.stock_set(text,boolean,int,bigint),public.ice_stock_set(text,boolean,int,bigint),ice_private.stock_expire_order(uuid),public.ice_stock_expire_order(uuid) to authenticated;

-- Operational preferences, opt-in schedules. Default: continue manual opening.
create table public.ice_operations(id int primary key check(id=1), schedule_enabled boolean not null default false, hours jsonb not null default '{}'::jsonb check(jsonb_typeof(hours)='object'), estimate_min integer check(estimate_min between 1 and 1440), estimate_max integer check(estimate_max between 1 and 1440), version bigint not null default 0, check((estimate_min is null and estimate_max is null) or (estimate_min is not null and estimate_max is not null and estimate_max>=estimate_min)));
insert into public.ice_operations(id) values(1);
alter table public.ice_operations enable row level security;
revoke all on public.ice_operations from public,anon,authenticated;
grant select on public.ice_operations to anon,authenticated;
grant update(schedule_enabled,hours,estimate_min,estimate_max,version) on public.ice_operations to authenticated;
create policy ice_operations_read on public.ice_operations for select to anon,authenticated using(true);
create policy ice_operations_update on public.ice_operations for update to authenticated using((select ice_private.is_staff())) with check((select ice_private.is_staff()));
create function ice_private.validate_operations() returns trigger language plpgsql set search_path='' as $ops$
declare k text; v jsonb;
begin
 if not new.schedule_enabled then return new;end if;
 if (select count(*) from jsonb_each(new.hours))<>7 then raise exception 'Configure os sete dias da semana.';end if;
 for k,v in select key,value from jsonb_each(new.hours) loop
 if k !~ '^[0-6]$' or jsonb_typeof(v)<>'object' or jsonb_typeof(v->'enabled') is distinct from 'boolean' then raise exception 'Horário inválido.';end if;
 if v->>'enabled'='true' and (coalesce(v->>'open','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or coalesce(v->>'close','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or v->>'open'>=v->>'close') then raise exception 'Horário final precisa ser após o inicial.';end if;
 end loop;
 return new;
end;$ops$;
create trigger ice_validate_operations before insert or update on public.ice_operations for each row execute function ice_private.validate_operations();
create function ice_private.check_order_schedule() returns trigger language plpgsql security definer set search_path='' as $ops$
declare r public.ice_operations%rowtype; t timestamp; d jsonb;
begin
 select * into r from public.ice_operations where id=1 for share;
 if r.schedule_enabled then
 t:=timezone('America/Araguaina',now());d:=r.hours->(extract(dow from t)::int::text);
 if coalesce(d->>'enabled','false')<>'true' or to_char(t,'HH24:MI')<d->>'open' or to_char(t,'HH24:MI')>=d->>'close' then raise exception 'A loja está fora do horário de atendimento.';end if;
 end if;
 return new;
end;$ops$;
create trigger ice_order_schedule before insert on public.ice_orders for each row execute function ice_private.check_order_schedule();
revoke execute on function ice_private.validate_operations(),ice_private.check_order_schedule() from public,anon,authenticated;
-- Immutable original costs when known, and manually reconciled financial values.
create table ice_private.order_finance(order_id uuid primary key references public.ice_orders(id) on delete restrict, cost_snapshot numeric(12,2) check(cost_snapshot>=0), cost_override numeric(12,2) check(cost_override>=0), provider_fee numeric(12,2) check(provider_fee>=0), delivery_cost numeric(12,2) check(delivery_cost>=0), version bigint not null default 0);
alter table ice_private.order_finance enable row level security;
revoke all on ice_private.order_finance from public,anon,authenticated;
create function ice_private.snapshot_order_cost() returns trigger language plpgsql security definer set search_path='' as $fin$
declare costs jsonb; item record; c text; total numeric:=0; known boolean:=true;
begin
 select m.costs into costs from public.ice_management m where m.id=1;
 for item in select key,value from jsonb_each_text(new.items) loop
 c:=costs->>item.key;
 if c is null or c !~ '^[0-9]{1,8}(\.[0-9]{1,2})?$' then known:=false;exit;end if;
 total:=total+c::numeric*item.value::integer;if total>9999999999 then known:=false;exit;end if;
 end loop;
 insert into ice_private.order_finance(order_id,cost_snapshot,delivery_cost) values(new.id,case when known then total else null end,case when new.fulfillment='pickup' then 0 else null end);
 return new;
end;$fin$;
create trigger ice_snapshot_cost after insert on public.ice_orders for each row execute function ice_private.snapshot_order_cost();
create function ice_private.finance_get() returns jsonb language plpgsql stable security definer set search_path='' as $fin$
begin
 if not ice_private.is_staff() then raise exception 'Acesso negado';end if;
 return coalesce((select jsonb_object_agg(f.order_id::text,jsonb_build_object('cost_snapshot',f.cost_snapshot,'cost_override',f.cost_override,'provider_fee',f.provider_fee,'delivery_cost',f.delivery_cost,'version',f.version)) from ice_private.order_finance f join (select id from public.ice_orders order by created_at desc limit 1000) o on f.order_id=o.id),'{}'::jsonb);
end;$fin$;
create function public.ice_finance_get() returns jsonb language sql stable security invoker set search_path='' as $fin$ select ice_private.finance_get() $fin$;
create function ice_private.finance_set(p_id uuid,p_cost numeric,p_fee numeric,p_delivery numeric,p_version bigint) returns jsonb language plpgsql security definer set search_path='' as $fin$
declare f ice_private.order_finance%rowtype; mode text;
begin
 if not ice_private.is_staff() then raise exception 'Acesso negado';end if;
 if (p_cost<0 or p_fee<0 or p_delivery<0 or p_cost>1000000 or p_fee>1000000 or p_delivery>1000000) then raise exception 'Valores financeiros inválidos.';end if;
 select fulfillment into mode from public.ice_orders where id=p_id for update;
 if not found then raise exception 'Pedido não encontrado.';end if;
 if mode='pickup' then p_delivery:=0;end if;
 select * into f from ice_private.order_finance where order_id=p_id for update;
 if found then
 if p_version is distinct from f.version then raise exception 'Registro atualizado por outro aparelho.';end if;
 update ice_private.order_finance set cost_override=p_cost,provider_fee=p_fee,delivery_cost=p_delivery,version=version+1 where order_id=p_id returning * into f;
 else
 if p_version is not null then raise exception 'Registro atualizado por outro aparelho.';end if;
 insert into ice_private.order_finance(order_id,cost_override,provider_fee,delivery_cost) values(p_id,p_cost,p_fee,p_delivery) returning * into f;
 end if;
 return to_jsonb(f);
end;$fin$;
create function public.ice_finance_set(p_id uuid,p_cost numeric,p_fee numeric,p_delivery numeric,p_version bigint) returns jsonb language sql security invoker set search_path='' as $fin$ select ice_private.finance_set(p_id,p_cost,p_fee,p_delivery,p_version) $fin$;
revoke execute on function ice_private.snapshot_order_cost() from public,anon,authenticated;
revoke execute on function ice_private.finance_get(),public.ice_finance_get(),ice_private.finance_set(uuid,numeric,numeric,numeric,bigint),public.ice_finance_set(uuid,numeric,numeric,numeric,bigint) from public,anon,authenticated;
grant execute on function ice_private.finance_get(),public.ice_finance_get(),ice_private.finance_set(uuid,numeric,numeric,numeric,bigint),public.ice_finance_set(uuid,numeric,numeric,numeric,bigint) to authenticated;
-- Explicit opt-in to publish campaigns; all existing codes remain private.
alter table public.ice_coupons add column show_on_store boolean not null default false;
grant update(show_on_store) on public.ice_coupons to authenticated;
create function ice_private.coupon_offers() returns jsonb language sql stable security definer set search_path='' as $off$
select coalesce(jsonb_agg(jsonb_build_object('code',coupon_code,'type',discount_type,'value',value,'gift',gift_description,'minimum',min_subtotal,'first_purchase',first_purchase,'end_date',end_date) order by coupon_code),'[]'::jsonb)
from public.ice_coupons where enabled and show_on_store and (start_date is null or start_date<=timezone('America/Araguaina',now())::date) and (end_date is null or end_date>=timezone('America/Araguaina',now())::date)
$off$;
create function public.ice_coupon_offers() returns jsonb language sql stable security invoker set search_path='' as $off$ select ice_private.coupon_offers() $off$;
revoke execute on function ice_private.coupon_offers(),public.ice_coupon_offers() from public,anon,authenticated;
grant execute on function ice_private.coupon_offers(),public.ice_coupon_offers() to anon,authenticated;
-- Public photos only; unrestricted public reads are intentional, writes exclusively staff.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values('ice-product-images','ice-product-images',true,2097152,array['image/jpeg','image/png','image/webp']);
create policy ice_product_photo_insert on storage.objects for insert to authenticated with check(bucket_id='ice-product-images' and (select ice_private.is_staff()));
COMMIT;