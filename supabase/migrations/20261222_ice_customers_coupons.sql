BEGIN;
create table public.ice_customer_profiles(
 user_id uuid primary key references auth.users(id) on delete cascade,
 name text not null check(length(name) between 2 and 120),
 phone text not null check(phone ~ '^[0-9]{10,13}$'),
 updated_at timestamptz not null default now()
);
alter table public.ice_customer_profiles enable row level security;
revoke all on public.ice_customer_profiles from public,anon,authenticated;
grant select,insert,update(name,phone,updated_at) on public.ice_customer_profiles to authenticated;
create policy ice_profile_read on public.ice_customer_profiles for select to authenticated using((select auth.uid())=user_id);
create policy ice_profile_insert on public.ice_customer_profiles for insert to authenticated with check((select auth.uid())=user_id);
create policy ice_profile_update on public.ice_customer_profiles for update to authenticated using((select auth.uid())=user_id) with check((select auth.uid())=user_id);
alter table public.ice_orders add column customer_id uuid references auth.users(id) on delete set null, add column coupon_code text, add column discount numeric(12,2) not null default 0 check(discount>=0), add column coupon_gift text;
create index ice_customer_orders on public.ice_orders(customer_id,created_at desc);
create index ice_coupon_orders on public.ice_orders(coupon_code,created_at desc);
create index ice_order_phone on public.ice_orders((customer->>'phone'));
create policy ice_customer_order_read on public.ice_orders for select to authenticated using((select auth.uid())=customer_id);
create policy ice_customer_payment_read on public.ice_payments for select to authenticated using(exists(select 1 from public.ice_orders o where o.id=order_id and o.customer_id=(select auth.uid())));
create table public.ice_coupons(
 coupon_code text primary key check(coupon_code ~ '^[A-Z0-9_-]{3,32}$'),
 discount_type text not null check(discount_type in ('PERCENT','FIXED','FREIGHT','GIFT')),
 value numeric(10,2) not null default 0 check(value>=0),
 gift_description text check(length(gift_description)<=150),
 enabled boolean not null default true,
 min_subtotal numeric(10,2) not null default 0 check(min_subtotal>=0),
 start_date date,end_date date,
 first_purchase boolean not null default false,
 once_per_customer boolean not null default true,
 usage_limit integer check(usage_limit>0),
 version bigint not null default 0,
 check(start_date is null or end_date is null or start_date<=end_date),
 check((discount_type='PERCENT' and value>0 and value<=100) or (discount_type='FIXED' and value>0) or discount_type='FREIGHT' or (discount_type='GIFT' and value=0 and length(btrim(coalesce(gift_description,'')))>0))
);
alter table public.ice_coupons enable row level security;
revoke all on public.ice_coupons from public,anon,authenticated;
grant select,insert on public.ice_coupons to authenticated;
grant update(discount_type,value,gift_description,enabled,min_subtotal,start_date,end_date,first_purchase,once_per_customer,usage_limit,version) on public.ice_coupons to authenticated;
create policy ice_coupon_read on public.ice_coupons for select to authenticated using((select ice_private.is_staff()));
create policy ice_coupon_insert on public.ice_coupons for insert to authenticated with check((select ice_private.is_staff()));
create policy ice_coupon_update on public.ice_coupons for update to authenticated using((select ice_private.is_staff())) with check((select ice_private.is_staff()));
create function ice_private.coupon_benefit(p_code text,p_subtotal numeric,p_shipping numeric,p_uid uuid,p_phone text) returns jsonb language plpgsql security definer set search_path='' as $coupon$
declare c public.ice_coupons%rowtype; today date:=(timezone('America/Araguaina',now()))::date; amount numeric:=0; used_count integer; customer_count integer; first_count integer;
begin
 if p_uid is null then raise exception 'Entre na sua conta para usar um cupom'; end if;
 if p_subtotal is null or p_subtotal<0 or p_shipping is null or p_shipping<0 or p_phone !~ '^[0-9]{10,13}$' then raise exception 'Preencha seu WhatsApp e confira a sacola'; end if;
 select * into c from public.ice_coupons where coupon_code=upper(btrim(p_code)) and enabled;
 if not found or (c.start_date is not null and today<c.start_date) or (c.end_date is not null and today>c.end_date) then raise exception 'Cupom inválido ou fora da validade'; end if;
 if p_subtotal<c.min_subtotal then raise exception 'Subtotal abaixo do mínimo do cupom'; end if;
 select count(*)::int,count(*) filter(where o.customer_id=p_uid or o.customer->>'phone'=p_phone)::int into used_count,customer_count from public.ice_orders o left join public.ice_payments p on p.order_id=o.id where o.coupon_code=c.coupon_code and (p.state='paid' or (o.status<>'Cancelado' and o.created_at>now()-interval '2 hours'));
 if c.usage_limit is not null and used_count>=c.usage_limit then raise exception 'Limite de uso do cupom atingido'; end if;
 if (c.once_per_customer or c.first_purchase) and customer_count>0 then raise exception 'Cupom já utilizado ou reservado'; end if;
 if c.first_purchase then
 select count(*)::int into first_count from public.ice_orders o left join public.ice_payments p on p.order_id=o.id where (o.customer_id=p_uid or o.customer->>'phone'=p_phone) and (p.state='paid' or (o.status<>'Cancelado' and o.created_at>now()-interval '2 hours'));
 if first_count>0 then raise exception 'Benefício exclusivo da primeira compra';end if;
 end if;
 case c.discount_type when 'PERCENT' then amount:=round(p_subtotal*c.value/100,2);
 when 'FIXED' then amount:=least(p_subtotal,c.value);
 when 'FREIGHT' then amount:=case when c.value=0 then p_shipping else least(p_shipping,c.value) end;
 else amount:=0;
 end case;
 return jsonb_build_object('discount',amount,'discount_type',c.discount_type,'code',c.coupon_code,'gift',case when c.discount_type='GIFT' then c.gift_description else null end);
end;
$coupon$;
revoke all on function ice_private.coupon_benefit(text,numeric,numeric,uuid,text) from public,anon,authenticated;
-- Public preview uses authenticated caller's own identity and returns no private account records.
create function ice_private.preview_coupon(p_code text,p_subtotal numeric,p_shipping numeric,p_phone text) returns jsonb language sql security definer set search_path='' as $preview$select ice_private.coupon_benefit(p_code,p_subtotal,p_shipping,(select auth.uid()),regexp_replace(coalesce(p_phone,''),'[^0-9]','','g'))$preview$;
revoke all on function ice_private.preview_coupon(text,numeric,numeric,text) from public,anon;
grant execute on function ice_private.preview_coupon(text,numeric,numeric,text) to authenticated;
create function public.ice_preview_coupon(p_code text,p_subtotal numeric,p_shipping numeric,p_phone text) returns jsonb language sql security invoker set search_path='' as $preview$select ice_private.preview_coupon(p_code,p_subtotal,p_shipping,p_phone)$preview$;
revoke all on function public.ice_preview_coupon(text,numeric,numeric,text) from public,anon;
grant execute on function public.ice_preview_coupon(text,numeric,numeric,text) to authenticated;
create or replace function ice_private.place_order(p_id uuid,p_items jsonb,p_customer jsonb,p_note text,p_fulfillment text,p_payment text,p_total numeric,p_quote_id uuid,p_coupon_code text) returns jsonb language plpgsql security definer set search_path='' as $$
declare st public.ice_store%rowtype; existing public.ice_orders%rowtype; v record; item jsonb; line_items jsonb:='[]'::jsonb; amount numeric:=0; fees numeric; q integer; price numeric; digest text; cust jsonb; quote public.ice_shipping_quotes%rowtype; n text; ph text; uid uuid:=(select auth.uid()); code text:=upper(btrim(coalesce(p_coupon_code,''))); discount numeric:=0; gift text:=null; benefit jsonb; 
begin
 if p_id is null or p_fulfillment not in ('pickup','delivery') or p_payment not in ('Pix','Cartão') or p_total is null or p_items is null or jsonb_typeof(p_items)<>'object' or p_customer is null or jsonb_typeof(p_customer)<>'object' or length(p_items::text)>5000 or length(p_customer::text)>3000 or length(coalesce(p_note,''))>500 then raise exception 'Pedido inválido'; end if;
 n:=btrim(coalesce(p_customer->>'name','')); ph:=regexp_replace(coalesce(p_customer->>'phone',''),'[^0-9]','','g');
 if length(n)<2 or length(n)>120 or length(ph)<10 or length(ph)>13 then raise exception 'Preencha nome e WhatsApp válidos'; end if;
 cust:=jsonb_build_object('name',n,'phone',ph,'cep',left(coalesce(p_customer->>'cep',''),20),'quadra',left(coalesce(p_customer->>'quadra',''),120),'street',left(coalesce(p_customer->>'street',''),120),'house',left(coalesce(p_customer->>'house',''),100),'complement',left(coalesce(p_customer->>'complement',''),150),'reference',left(coalesce(p_customer->>'reference',''),150));
 if p_fulfillment='pickup' then cust:=jsonb_build_object('name',n,'phone',ph,'quadra','1206 Sul','street','Alameda 28','house','Lote 10'); elsif btrim(cust->>'quadra')='' or btrim(cust->>'street')='' or btrim(cust->>'house')='' then raise exception 'Informe o endereço de entrega'; end if;
 digest:=md5(jsonb_build_array(p_items,cust,coalesce(p_note,''),p_fulfillment,p_payment,p_total,p_quote_id,uid,code)::text);
 perform pg_advisory_xact_lock(hashtextextended(p_id::text,0));
 select * into existing from public.ice_orders where id=p_id;
 if found then if existing.request_hash<>digest then raise exception 'Identificador de pedido em uso'; end if; return jsonb_build_object('id',existing.id,'total',existing.total,'subtotal',existing.subtotal,'discount',existing.discount,'coupon_code',existing.coupon_code,'gift',existing.coupon_gift,'created_at',existing.created_at); end if;
 select * into st from public.ice_store where id=1 for share;
 if not found or not st.is_open then raise exception 'A loja está fechada'; end if;
 if (select count(*) from jsonb_each(p_items)) not between 1 and 50 then raise exception 'Sacola inválida'; end if;
 for v in select key,value from jsonb_each_text(p_items) loop
 if v.key !~ '^[0-9]{1,16}$' or v.value !~ '^[0-9]{1,2}$' then raise exception 'Quantidade inválida'; end if;
 q:=v.value::integer; if q not between 1 and 50 then raise exception 'Quantidade inválida'; end if;
 select x into item from jsonb_array_elements(st.products) x where x->>'id'=v.key limit 1;
 if not found or coalesce(item->>'available','true')='false' then raise exception 'Produto indisponível; atualize a sacola'; end if;
 price:=(item->>'price')::numeric; if price<=0 or price>10000 or round(price,2)<>price then raise exception 'Preço inválido'; end if;
 amount:=amount+q*price; line_items:=line_items||jsonb_build_array(jsonb_build_object('id',v.key,'name',item->>'name','quantity',q,'price',price));
 end loop;
 if p_fulfillment='pickup' then fees:=0; else select * into quote from public.ice_shipping_quotes where id=p_quote_id and expires_at>now() and address_key=jsonb_build_array(regexp_replace(cust->>'cep','[^0-9]','','g'),lower(btrim(cust->>'quadra')),lower(btrim(cust->>'street')),lower(btrim(cust->>'house'))); if not found then raise exception 'Calcule o frete novamente'; end if; fees:=case when quote.free_above>0 and amount>=quote.free_above then 0 else quote.fee end; end if;
 if code<>'' then
  if uid is null then raise exception 'Entre na sua conta para usar um cupom'; end if;
  perform pg_advisory_xact_lock(hashtextextended('coupon-user:'||uid::text,0));
  perform pg_advisory_xact_lock(hashtextextended('coupon-phone:'||ph,0));
  perform 1 from public.ice_coupons where coupon_code=code for update;
  benefit:=ice_private.coupon_benefit(code,amount,fees,uid,ph);
  discount:=(benefit->>'discount')::numeric;
  gift:=benefit->>'gift';
 end if;
 if amount+fees-discount<1 then raise exception 'O valor final mínimo para pagamento online é R$ 1,00'; end if;
 if amount+fees-discount<>p_total then raise exception 'O preço mudou; atualize o cardápio e confira o total'; end if;
 insert into public.ice_orders(id,items,lines,customer,note,fulfillment,payment,subtotal,total,request_hash,customer_id,coupon_code,discount,coupon_gift) values(p_id,p_items,line_items,cust,coalesce(p_note,''),p_fulfillment,p_payment,amount,amount+fees-discount,digest,uid,nullif(code,''),discount,gift) returning * into existing;
 return jsonb_build_object('id',existing.id,'total',existing.total,'subtotal',existing.subtotal,'created_at',existing.created_at);
end;$$;



revoke all on function ice_private.place_order(uuid,jsonb,jsonb,text,text,text,numeric,uuid,text) from public;
grant execute on function ice_private.place_order(uuid,jsonb,jsonb,text,text,text,numeric,uuid,text) to anon,authenticated;
create function public.ice_place_order(p_id uuid,p_items jsonb,p_customer jsonb,p_note text,p_fulfillment text,p_payment text,p_total numeric,p_quote_id uuid,p_coupon_code text) returns jsonb language sql security invoker set search_path='' as $$select ice_private.place_order(p_id,p_items,p_customer,p_note,p_fulfillment,p_payment,p_total,p_quote_id,p_coupon_code)$$;
revoke all on function public.ice_place_order(uuid,jsonb,jsonb,text,text,text,numeric,uuid,text) from public;
grant execute on function public.ice_place_order(uuid,jsonb,jsonb,text,text,text,numeric,uuid,text) to anon,authenticated;
-- Retain earlier preview support, but route it through the same authoritative implementation.
create or replace function public.ice_place_order(p_id uuid,p_items jsonb,p_customer jsonb,p_note text,p_fulfillment text,p_payment text,p_total numeric,p_quote_id uuid) returns jsonb language sql security invoker set search_path='' as $$select ice_private.place_order(p_id,p_items,p_customer,p_note,p_fulfillment,p_payment,p_total,p_quote_id,null::text)$$;
drop function ice_private.place_order(uuid,jsonb,jsonb,text,text,text,numeric,uuid);
COMMIT;
