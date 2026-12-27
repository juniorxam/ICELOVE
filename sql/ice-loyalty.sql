-- Optional loyalty program. Apply transactionally after staff and payment schema exist.
begin;
create table if not exists ice_private.loyalty_campaign (
 id integer primary key check (id=1),
 campaign_id uuid not null default gen_random_uuid(),
 enabled boolean not null default false,
 threshold integer check (threshold between 1 and 1000),
 reward text check (char_length(reward) between 1 and 300),
 started_at timestamptz,
 version bigint not null default 0,
 check (not enabled or (threshold is not null and reward is not null and started_at is not null))
);
alter table ice_private.loyalty_campaign enable row level security;
revoke all on ice_private.loyalty_campaign from public,anon,authenticated;
insert into ice_private.loyalty_campaign(id) values(1) on conflict(id) do nothing;
create table if not exists ice_private.loyalty_redemption (
 campaign_id uuid not null,
 customer_id uuid not null references auth.users(id) on delete cascade,
 confirmed_at timestamptz not null default now(),
 reward text not null,
 primary key(campaign_id,customer_id)
);
alter table ice_private.loyalty_redemption enable row level security;
revoke all on ice_private.loyalty_redemption from public,anon,authenticated;

create or replace function ice_private.loyalty_count(p_customer uuid,p_start timestamptz) returns bigint
language sql stable security definer set search_path='' as $body$
 select count(*) from public.ice_orders o join public.ice_payments p on p.order_id=o.id
 where o.customer_id=p_customer and o.created_at>=p_start and o.status='Entregue'
 and p.state='paid' and p.paid_at is not null and p.paid_amount_cents=p.amount_cents
 and p.amount_cents=round(o.total*100) and o.total>0;
$body$;
revoke all on function ice_private.loyalty_count(uuid,timestamptz) from public,anon,authenticated;

create or replace function ice_private.loyalty_customer() returns jsonb
language plpgsql stable security definer set search_path='' as $body$
declare c ice_private.loyalty_campaign%rowtype; u uuid:=auth.uid(); n bigint; used boolean;
begin
 if u is null then raise exception 'Entre na sua conta'; end if;
 select * into c from ice_private.loyalty_campaign where id=1;
 if not c.enabled then return jsonb_build_object('enabled',false); end if;
 n:=ice_private.loyalty_count(u,c.started_at);
 select exists(select 1 from ice_private.loyalty_redemption r where r.campaign_id=c.campaign_id and r.customer_id=u) into used;
 return jsonb_build_object('enabled',true,'campaign_id',c.campaign_id,'started_at',c.started_at,'threshold',c.threshold,'reward',c.reward,'count',n,'redeemed',used,'eligible',n>=c.threshold and not used);
end;
$body$;
create or replace function ice_private.loyalty_admin() returns jsonb
language plpgsql stable security definer set search_path='' as $body$
declare c ice_private.loyalty_campaign%rowtype;
begin
 if not ice_private.is_staff() then raise exception 'Acesso não autorizado'; end if;
 select * into c from ice_private.loyalty_campaign where id=1;
 return to_jsonb(c);
end;
$body$;
create or replace function ice_private.loyalty_config(p_expected bigint,p_action text,p_threshold integer default null,p_reward text default null) returns jsonb
language plpgsql security definer set search_path='' as $body$
declare c ice_private.loyalty_campaign%rowtype;
begin
 if not ice_private.is_staff() then raise exception 'Acesso não autorizado'; end if;
 select * into c from ice_private.loyalty_campaign where id=1 for update;
 if p_expected is distinct from c.version then raise exception 'Configuração desatualizada, recarregue'; end if;
 if p_action='new' then
  if c.enabled then raise exception 'Pause a campanha antes de criar outra'; end if;
  if p_threshold is null or p_threshold not between 1 and 1000 or char_length(trim(coalesce(p_reward,''))) not between 1 and 300 then raise exception 'Informe a meta e a recompensa'; end if;
  update ice_private.loyalty_campaign set campaign_id=gen_random_uuid(),threshold=p_threshold,reward=trim(p_reward),started_at=now(),enabled=true,version=version+1 where id=1 returning * into c;
 elsif p_action='pause' then
  update ice_private.loyalty_campaign set enabled=false,version=version+1 where id=1 returning * into c;
 elsif p_action='resume' then
  if c.started_at is null then raise exception 'Crie uma campanha'; end if;
  update ice_private.loyalty_campaign set enabled=true,version=version+1 where id=1 returning * into c;
 else raise exception 'Ação inválida'; end if;
 return to_jsonb(c);
end;
$body$;
create or replace function ice_private.loyalty_review(p_order uuid,p_campaign uuid default null,p_confirm boolean default false) returns jsonb
language plpgsql security definer set search_path='' as $body$
declare c ice_private.loyalty_campaign%rowtype; u uuid; n bigint; used boolean;
begin
 if not ice_private.is_staff() then raise exception 'Acesso não autorizado'; end if;
 select * into c from ice_private.loyalty_campaign where id=1 for update;
 if not c.enabled then raise exception 'Campanha inativa'; end if;
 select customer_id into u from public.ice_orders where id=p_order;
 if u is null then raise exception 'Pedido inexistente ou sem conta vinculada'; end if;
 n:=ice_private.loyalty_count(u,c.started_at);
 select exists(select 1 from ice_private.loyalty_redemption r where r.campaign_id=c.campaign_id and r.customer_id=u) into used;
 if p_confirm then
  if p_campaign is distinct from c.campaign_id then raise exception 'Campanha alterada, consulte novamente'; end if;
  if n<c.threshold then raise exception 'Meta ainda não atingida'; end if;
  insert into ice_private.loyalty_redemption(campaign_id,customer_id,reward) values(c.campaign_id,u,c.reward) on conflict do nothing;
  used:=true;
 end if;
 return jsonb_build_object('campaign_id',c.campaign_id,'count',n,'threshold',c.threshold,'reward',c.reward,'redeemed',used,'eligible',n>=c.threshold and not used);
end;
$body$;

-- Public endpoints use invoker; implementation functions remain in non-exposed schema.
create or replace function public.ice_loyalty_customer() returns jsonb language sql stable set search_path='' as $body$select ice_private.loyalty_customer()$body$;
create or replace function public.ice_loyalty_admin() returns jsonb language sql stable set search_path='' as $body$select ice_private.loyalty_admin()$body$;
create or replace function public.ice_loyalty_config(p_expected bigint,p_action text,p_threshold integer default null,p_reward text default null) returns jsonb language sql set search_path='' as $body$select ice_private.loyalty_config(p_expected,p_action,p_threshold,p_reward)$body$;
create or replace function public.ice_loyalty_review(p_order uuid,p_campaign uuid default null,p_confirm boolean default false) returns jsonb language sql set search_path='' as $body$select ice_private.loyalty_review(p_order,p_campaign,p_confirm)$body$;

revoke all on function ice_private.loyalty_customer(),ice_private.loyalty_admin(),ice_private.loyalty_config(bigint,text,integer,text),ice_private.loyalty_review(uuid,uuid,boolean) from public,anon,authenticated;
revoke all on function public.ice_loyalty_customer(),public.ice_loyalty_admin(),public.ice_loyalty_config(bigint,text,integer,text),public.ice_loyalty_review(uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function ice_private.loyalty_customer(),ice_private.loyalty_admin(),ice_private.loyalty_config(bigint,text,integer,text),ice_private.loyalty_review(uuid,uuid,boolean) to authenticated;
grant execute on function public.ice_loyalty_customer(),public.ice_loyalty_admin(),public.ice_loyalty_config(bigint,text,integer,text),public.ice_loyalty_review(uuid,uuid,boolean) to authenticated;
commit;
