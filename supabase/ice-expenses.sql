-- Additive operational expenses. Run only on GELADINHO, after verifying public.ice_is_staff().
begin;
create schema if not exists ice_expense_private;
revoke all on schema ice_expense_private from public, anon, authenticated;

create table if not exists public.ice_expenses (
  id uuid primary key default gen_random_uuid(),
  expense_date date not null,
  category text not null check(category in ('Ingredientes e embalagens','Energia e água','Equipamentos e manutenção','Marketing','Aluguel','Transporte administrativo','Outras despesas')),
  description text not null check(length(btrim(description)) between 1 and 250),
  amount numeric(12,2) not null check(amount > 0 and amount::text <> 'NaN'),
  created_at timestamptz not null default now(),
  created_by uuid not null default auth.uid(),
  updated_at timestamptz not null default now(),
  updated_by uuid not null default auth.uid(),
  version bigint not null default 0,
  voided boolean not null default false,
  void_reason text check(void_reason is null or length(btrim(void_reason)) between 1 and 250),
  voided_at timestamptz,
  voided_by uuid,
  check ((not voided and void_reason is null and voided_at is null and voided_by is null) or
         (voided and void_reason is not null and voided_at is not null and voided_by is not null))
);
create index if not exists ice_expenses_date_idx on public.ice_expenses(expense_date desc,id desc);
create table if not exists public.ice_expense_audit (
 id bigint generated always as identity primary key,
 expense_id uuid not null references public.ice_expenses(id),
 action text not null check(action in ('insert','update','void')),
 actor_id uuid not null,
 happened_at timestamptz not null default now(),
 previous_value jsonb,
 new_value jsonb not null
);
create index if not exists ice_expense_audit_expense_idx on public.ice_expense_audit(expense_id,id);
alter table public.ice_expenses enable row level security;
alter table public.ice_expense_audit enable row level security;
revoke all on public.ice_expenses, public.ice_expense_audit from public,anon,authenticated;
grant select on public.ice_expenses, public.ice_expense_audit to authenticated;
grant insert(expense_date,category,description,amount) on public.ice_expenses to authenticated;
grant update(expense_date,category,description,amount,voided,void_reason) on public.ice_expenses to authenticated;

drop policy if exists ice_expenses_staff_read on public.ice_expenses;
create policy ice_expenses_staff_read on public.ice_expenses for select to authenticated using ((select public.ice_is_staff()));
drop policy if exists ice_expenses_staff_insert on public.ice_expenses;
create policy ice_expenses_staff_insert on public.ice_expenses for insert to authenticated with check ((select public.ice_is_staff()) and created_by=(select auth.uid()) and not voided);
drop policy if exists ice_expenses_staff_update on public.ice_expenses;
create policy ice_expenses_staff_update on public.ice_expenses for update to authenticated using ((select public.ice_is_staff()) and not voided) with check ((select public.ice_is_staff()));
drop policy if exists ice_expense_audit_staff_read on public.ice_expense_audit;
create policy ice_expense_audit_staff_read on public.ice_expense_audit for select to authenticated using ((select public.ice_is_staff()));

create or replace function ice_expense_private.validate_expense()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if auth.uid() is null or not coalesce(public.ice_is_staff(),false) then raise exception 'Acesso à gestão não autorizado'; end if;
 if new.expense_date > (now() at time zone 'America/Araguaina')::date then raise exception 'Informe uma despesa já paga, não uma previsão'; end if;
 new.description := btrim(new.description);
 if tg_op='UPDATE' then
  if old.voided then raise exception 'Despesa anulada não pode ser alterada'; end if;
  new.version := old.version+1;
  new.updated_at := now(); new.updated_by := auth.uid();
  if new.voided then
   if (new.expense_date,new.category,new.description,new.amount) is distinct from (old.expense_date,old.category,old.description,old.amount) then
    raise exception 'Anule ou edite a despesa em operações separadas';
   end if;
   new.void_reason := nullif(btrim(new.void_reason),'');
   new.voided_at := now(); new.voided_by := auth.uid();
  end if;
 end if;
 return new;
end $$;
revoke all on function ice_expense_private.validate_expense() from public,anon,authenticated;
create or replace function ice_expense_private.audit_expense()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or not coalesce(public.ice_is_staff(),false) then raise exception 'Acesso à gestão não autorizado'; end if;
 insert into public.ice_expense_audit(expense_id,action,actor_id,previous_value,new_value)
 values(new.id,case when tg_op='INSERT' then 'insert' when new.voided then 'void' else 'update' end,
   auth.uid(),case when tg_op='INSERT' then null else to_jsonb(old) end,to_jsonb(new));
 return new;
end $$;
revoke all on function ice_expense_private.audit_expense() from public,anon,authenticated;
drop trigger if exists ice_expenses_validate on public.ice_expenses;
create trigger ice_expenses_validate before insert or update on public.ice_expenses for each row execute function ice_expense_private.validate_expense();
drop trigger if exists ice_expenses_audit on public.ice_expenses;
create trigger ice_expenses_audit after insert or update on public.ice_expenses for each row execute function ice_expense_private.audit_expense();
commit;
