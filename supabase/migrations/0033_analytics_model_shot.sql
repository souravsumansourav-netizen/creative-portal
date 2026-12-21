-- 0033: Analytics · does a model shot (second product photo) go with more add-to-carts and orders?
create table if not exists public.analytics_model_shot (
  design text primary key,
  brand text not null default '',
  category text not null default '',
  jtype text not null default '',
  band text not null default '',
  sold boolean not null default false,
  label text not null check (label in ('model', 'jewellery', 'unknown')),
  views numeric not null default 0,
  atc numeric not null default 0,
  orders numeric not null default 0,
  photo text,
  period text not null default ''
);
alter table public.analytics_model_shot enable row level security;
drop policy if exists analytics_select on public.analytics_model_shot;
create policy analytics_select on public.analytics_model_shot for select
  using ((select auth_role()) in ('admin', 'approver', 'uploader'));
create index if not exists idx_model_shot_list on public.analytics_model_shot(label, views desc);

-- Totals for like-for-like comparison. Products with few views are left out: their rates are mostly noise.
create or replace view public.analytics_model_shot_groups with (security_invoker = true) as
  select brand, category, jtype, band, sold, label,
         count(*)::int as products, sum(views) as views, sum(atc) as atc, sum(orders) as orders
  from public.analytics_model_shot
  where views >= 100 and label <> 'unknown'
  group by 1, 2, 3, 4, 5, 6;
