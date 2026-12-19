-- 0030: results of the "Push list" predictor (scrapper-p/predictor). The job writes with the service role; the portal only reads.
create table if not exists public.predictor_runs (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  status text not null default 'running' check (status in ('running', 'done', 'error')),
  error text,
  data_month text,
  target_month text,
  sources jsonb,
  metrics jsonb
);

create table if not exists public.predictor_groups (
  run_id uuid not null references public.predictor_runs(id) on delete cascade,
  group_key text not null,
  name text not null,
  brand text,
  category text,
  price_band text,
  score numeric(5,1),
  live_count integer,
  sold_units integer,
  sold_designs integer,
  views integer,
  atc integer,
  primary key (run_id, group_key)
);

create table if not exists public.predictor_picks (
  run_id uuid not null references public.predictor_runs(id) on delete cascade,
  sku_code text not null,
  group_key text not null,
  rank integer not null,
  score numeric(5,1),
  units_recent integer,
  views_recent integer,
  atc_recent integer,
  is_new boolean not null default false,
  price numeric,
  name text,
  brand text,
  image_url text,
  product_url text,
  primary key (run_id, sku_code)
);
create index if not exists idx_predictor_picks_group on public.predictor_picks(run_id, group_key, rank);

do $$
declare t text;
begin
  foreach t in array array['predictor_runs', 'predictor_groups', 'predictor_picks'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists predictor_select on public.%I', t);
    execute format('create policy predictor_select on public.%I for select using ((select auth_role()) in (''admin'', ''approver'', ''uploader''))', t);
  end loop;
end $$;
