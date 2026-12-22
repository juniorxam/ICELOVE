BEGIN;
-- Only secure checkout is available to browsers after the new production release.
revoke execute on function public.ice_place_order(uuid,jsonb,jsonb,text,text,text,numeric,uuid),public.ice_place_order(uuid,jsonb,jsonb,text,text,text,numeric,uuid,text) from public,anon,authenticated;
revoke execute on function ice_private.place_order(uuid,jsonb,jsonb,text,text,text,numeric,uuid,text) from public,anon,authenticated;
-- A guest phone and authenticated account cannot monopolize reserved stock with many open orders.
create function ice_private.guard_checkout_abuse() returns trigger language plpgsql security definer set search_path='' as $guard$
declare ph text:=new.customer->>'phone'; active int;
begin
 if exists(select 1 from jsonb_each_text(new.items) i join public.ice_store s on s.id=1 cross join lateral jsonb_array_elements(s.products) p where p->>'id'=i.key and p->>'category'='Combos') then raise exception 'Monte os quatro sabores do combo antes de confirmar.';end if;
 if new.customer_id is not null then perform pg_advisory_xact_lock(hashtextextended('ice-checkout-account:'||new.customer_id::text,0));end if;
 perform pg_advisory_xact_lock(hashtextextended('ice-checkout-phone:'||coalesce(ph,''),0));
 select count(*) into active from public.ice_orders o left join public.ice_payments p on p.order_id=o.id where o.id<>new.id and o.created_at>now()-interval '1 hour' and o.status='Pedido recebido' and coalesce(p.state,'pending')<>'paid' and (o.customer->>'phone'=ph or (new.customer_id is not null and o.customer_id=new.customer_id));
 if active>=4 then raise exception 'Há pedidos aguardando pagamento. Confira a sua conta ou fale com a loja antes de criar outro.';end if;
 return new;
end;$guard$;
create trigger ice_guard_checkout before insert on public.ice_orders for each row execute function ice_private.guard_checkout_abuse();
revoke execute on function ice_private.guard_checkout_abuse() from public,anon,authenticated;
COMMIT;
