BEGIN;
create table public.ice_payments (
 order_id uuid primary key references public.ice_orders(id),
 amount_cents integer not null check(amount_cents>=100),
 state text not null default 'creating' check(state in ('creating','pending','paid','failed','uncertain')),
 checkout_url text,
 expires_at timestamptz not null,
 transaction_nsu text unique,
 invoice_slug text,
 capture_method text check(capture_method in ('pix','credit_card')),
 paid_amount_cents integer,
 paid_at timestamptz,
 created_at timestamptz not null default now()
);
alter table public.ice_payments enable row level security;
revoke all on public.ice_payments from public,anon,authenticated;
grant select on public.ice_payments to authenticated;
grant select,insert,update on public.ice_payments to service_role;
grant select on public.ice_orders to service_role;
create policy ice_payment_staff on public.ice_payments for select to authenticated using((select ice_private.is_staff()));
create function ice_private.prevent_unpaid_fulfillment() returns trigger language plpgsql security invoker set search_path='' as $body$
begin
 if new.status is distinct from old.status and new.status not in ('Cancelado','Pedido recebido') and not exists(select 1 from public.ice_payments where order_id=new.id and state='paid') then
  raise exception 'Pagamento ainda não confirmado';
 end if;
 return new;
end;
$body$;
revoke all on function ice_private.prevent_unpaid_fulfillment() from public,anon;
grant execute on function ice_private.prevent_unpaid_fulfillment() to authenticated,service_role;
create trigger ice_no_unpaid_fulfillment before update of status on public.ice_orders for each row execute function ice_private.prevent_unpaid_fulfillment();
COMMIT;
