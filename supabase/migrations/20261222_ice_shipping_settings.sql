BEGIN;
create function ice_private.valid_shipping_rules(p_rules jsonb) returns boolean language plpgsql immutable set search_path='' as $fn$
declare band jsonb; low numeric; high numeric; price numeric; prior_high numeric; first_row boolean:=true;
begin
 if p_rules is null or jsonb_typeof(p_rules)<>'array' or jsonb_array_length(p_rules) not between 1 and 60 then return false; end if;
 for band in select value from jsonb_array_elements(p_rules) loop
 if jsonb_typeof(band)<>'object' or jsonb_typeof(band->'min_km')<>'number' or jsonb_typeof(band->'price')<>'number' or not(band?'max_km') or jsonb_typeof(band->'max_km') not in ('number','null') then return false; end if;
 low:=(band->>'min_km')::numeric; high:=(band->>'max_km')::numeric; price:=(band->>'price')::numeric;
 if low is null or price is null or low<0 or low>200 or price<0 or price>500 or price<>round(price,2) or low<>round(low,2) or (high is not null and (high<low or high>200 or high<>round(high,2))) then return false; end if;
 if first_row then if low<>0 then return false; end if; first_row:=false;
 elsif prior_high is null or low<=prior_high then return false; end if;
 prior_high:=high;
 end loop;
 return true;
exception when others then return false;
end;$fn$;
revoke all on function ice_private.valid_shipping_rules(jsonb) from public,anon;
grant execute on function ice_private.valid_shipping_rules(jsonb) to authenticated,service_role;
create table public.ice_shipping_settings (
 id integer primary key check(id=1),
 enabled boolean not null default true,
 free_above numeric(12,2) not null default 99 check(free_above>=0 and free_above<=100000),
 rules jsonb not null check(ice_private.valid_shipping_rules(rules)),
 version bigint not null default 0
);
insert into public.ice_shipping_settings(id,rules) values(1,$rules$[{"min_km":0,"max_km":2,"price":7},{"min_km":2.1,"max_km":3,"price":8},{"min_km":3.1,"max_km":5,"price":9},{"min_km":5.1,"max_km":6,"price":10},{"min_km":6.1,"max_km":6.9,"price":11},{"min_km":7,"max_km":7.9,"price":12},{"min_km":8,"max_km":8.9,"price":13},{"min_km":9,"max_km":9.9,"price":14},{"min_km":10,"max_km":10.9,"price":15},{"min_km":11,"max_km":11.9,"price":16},{"min_km":12,"max_km":12.9,"price":18},{"min_km":13,"max_km":13.9,"price":20},{"min_km":14,"max_km":14.9,"price":22},{"min_km":15,"max_km":15.9,"price":24},{"min_km":16,"max_km":16.9,"price":26},{"min_km":17,"max_km":17.9,"price":28}]$rules$::jsonb);
alter table public.ice_shipping_settings enable row level security;
revoke all on public.ice_shipping_settings from public,anon,authenticated;
grant select on public.ice_shipping_settings to anon,authenticated,service_role;
grant update(enabled,free_above,rules,version) on public.ice_shipping_settings to authenticated;
create policy ice_freight_read on public.ice_shipping_settings for select to anon,authenticated using(true);
create policy ice_freight_write on public.ice_shipping_settings for update to authenticated using((select ice_private.is_staff())) with check((select ice_private.is_staff()));
alter table public.ice_shipping_quotes add column free_above numeric(12,2) not null default 99 check(free_above>=0), add column rules_version bigint not null default 0;
create or replace function ice_private.place_order(p_id uuid,p_items jsonb,p_customer jsonb,p_note text,p_fulfillment text,p_payment text,p_total numeric,p_quote_id uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare st public.ice_store%rowtype; existing public.ice_orders%rowtype; v record; item jsonb; line_items jsonb:='[]'::jsonb; amount numeric:=0; fees numeric; q integer; price numeric; digest text; cust jsonb; quote public.ice_shipping_quotes%rowtype; n text; ph text; 
begin
 if p_id is null or p_fulfillment not in ('pickup','delivery') or p_payment not in ('Pix','Cartão') or p_total is null or p_items is null or jsonb_typeof(p_items)<>'object' or p_customer is null or jsonb_typeof(p_customer)<>'object' or length(p_items::text)>5000 or length(p_customer::text)>3000 or length(coalesce(p_note,''))>500 then raise exception 'Pedido inválido'; end if;
 n:=btrim(coalesce(p_customer->>'name','')); ph:=regexp_replace(coalesce(p_customer->>'phone',''),'[^0-9]','','g');
 if length(n)<2 or length(n)>120 or length(ph)<10 or length(ph)>13 then raise exception 'Preencha nome e WhatsApp válidos'; end if;
 cust:=jsonb_build_object('name',n,'phone',ph,'cep',left(coalesce(p_customer->>'cep',''),20),'quadra',left(coalesce(p_customer->>'quadra',''),120),'street',left(coalesce(p_customer->>'street',''),120),'house',left(coalesce(p_customer->>'house',''),100),'complement',left(coalesce(p_customer->>'complement',''),150),'reference',left(coalesce(p_customer->>'reference',''),150));
 if p_fulfillment='pickup' then cust:=jsonb_build_object('name',n,'phone',ph,'quadra','1206 Sul','street','Alameda 28','house','Lote 10'); elsif btrim(cust->>'quadra')='' or btrim(cust->>'street')='' or btrim(cust->>'house')='' then raise exception 'Informe o endereço de entrega'; end if;
 digest:=md5(jsonb_build_array(p_items,cust,coalesce(p_note,''),p_fulfillment,p_payment,p_total,p_quote_id)::text);
 perform pg_advisory_xact_lock(hashtextextended(p_id::text,0));
 select * into existing from public.ice_orders where id=p_id;
 if found then if existing.request_hash<>digest then raise exception 'Identificador de pedido em uso'; end if; return jsonb_build_object('id',existing.id,'total',existing.total,'subtotal',existing.subtotal,'created_at',existing.created_at); end if;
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
 if amount+fees<>p_total then raise exception 'O preço mudou; atualize o cardápio e confira o total'; end if;
 insert into public.ice_orders(id,items,lines,customer,note,fulfillment,payment,subtotal,total,request_hash) values(p_id,p_items,line_items,cust,coalesce(p_note,''),p_fulfillment,p_payment,amount,amount+fees,digest) returning * into existing;
 return jsonb_build_object('id',existing.id,'total',existing.total,'subtotal',existing.subtotal,'created_at',existing.created_at);
end;$$;


COMMIT;
