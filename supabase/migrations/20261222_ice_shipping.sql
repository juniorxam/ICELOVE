-- Quote references are written only by the Ice Love Edge Function.
create table public.ice_shipping_quotes (id uuid primary key default gen_random_uuid(), address_key jsonb not null, fee numeric(10,2) not null check(fee>=0), distance_km numeric(8,2) not null check(distance_km>0), expires_at timestamptz not null default now()+interval '15 minutes');
alter table public.ice_shipping_quotes enable row level security;
revoke all on public.ice_shipping_quotes from public,anon,authenticated;
grant select,insert,delete on public.ice_shipping_quotes to service_role;
create index ice_shipping_expiry on public.ice_shipping_quotes(expires_at);
-- Disable the former flat-fee endpoint, including direct callers.
drop function public.ice_place_order(uuid,jsonb,jsonb,text,text,text,numeric);
drop function ice_private.place_order(uuid,jsonb,jsonb,text,text,text,numeric);
create function ice_private.place_order(p_id uuid,p_items jsonb,p_customer jsonb,p_note text,p_fulfillment text,p_payment text,p_total numeric,p_quote_id uuid) returns jsonb language plpgsql security definer set search_path='' as $$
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
 if p_fulfillment='pickup' then fees:=0; else select * into quote from public.ice_shipping_quotes where id=p_quote_id and expires_at>now() and address_key=jsonb_build_array(regexp_replace(cust->>'cep','[^0-9]','','g'),lower(btrim(cust->>'quadra')),lower(btrim(cust->>'street')),lower(btrim(cust->>'house'))); if not found then raise exception 'Calcule o frete novamente'; end if; fees:=case when amount>=99 then 0 else quote.fee end; end if;
 if amount+fees<>p_total then raise exception 'O preço mudou; atualize o cardápio e confira o total'; end if;
 insert into public.ice_orders(id,items,lines,customer,note,fulfillment,payment,subtotal,total,request_hash) values(p_id,p_items,line_items,cust,coalesce(p_note,''),p_fulfillment,p_payment,amount,amount+fees,digest) returning * into existing;
 return jsonb_build_object('id',existing.id,'total',existing.total,'subtotal',existing.subtotal,'created_at',existing.created_at);
end;$$;

revoke all on function ice_private.place_order(uuid,jsonb,jsonb,text,text,text,numeric,uuid) from public;
grant execute on function ice_private.place_order(uuid,jsonb,jsonb,text,text,text,numeric,uuid) to anon,authenticated;
create function public.ice_place_order(p_id uuid,p_items jsonb,p_customer jsonb,p_note text,p_fulfillment text,p_payment text,p_total numeric,p_quote_id uuid) returns jsonb language sql security invoker set search_path='' as $$select ice_private.place_order(p_id,p_items,p_customer,p_note,p_fulfillment,p_payment,p_total,p_quote_id)$$;
revoke all on function public.ice_place_order(uuid,jsonb,jsonb,text,text,text,numeric,uuid) from public;
grant execute on function public.ice_place_order(uuid,jsonb,jsonb,text,text,text,numeric,uuid) to anon,authenticated;
