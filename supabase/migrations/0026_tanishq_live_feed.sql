-- 0026_tanishq_live_feed.sql
-- Live feed of every jewellery product on tanishq.co.in (Tanishq + Mia), refreshed every
-- 12 hours from the site's category listings by the scraper's tanishq_feed workflow.
--
--   tanishq_feed_products  current state of every product ever seen (one row per SKU)
--   tanishq_feed_events    history: only changes (new, out of stock, back in stock,
--                          price change, delisted, relisted), so it stays small
--   tanishq_feed_runs      one row per refresh with counts
--   tanishq_feed_in_stock / tanishq_feed_out_of_stock   the two feeds (views)

create table if not exists public.tanishq_feed_runs (
  id bigint generated always as identity primary key,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  status text not null default 'running' check (status in ('running', 'ok', 'partial', 'failed')),
  pages int,
  products_seen int,
  in_stock int,
  out_of_stock int,
  new_products int,
  went_out_of_stock int,
  back_in_stock int,
  price_changes int,
  delisted int,
  error text
);

create table if not exists public.tanishq_feed_products (
  sku_code text primary key,
  name text,
  brand text,
  category text,
  gender text,
  jewellery_type text,
  metal_colour text,
  karatage text,
  price_band text,
  price numeric,
  currency text default 'INR',
  stock_status text not null check (stock_status in ('in_stock', 'out_of_stock', 'delisted')),
  product_url text,
  image_url text,
  first_seen_at timestamptz not null default now(),  -- launch-date proxy for new products
  last_seen_at timestamptz not null default now(),   -- last refresh that listed it
  stock_changed_at timestamptz not null default now(), -- when the current stock status began
  last_in_stock_at timestamptz,
  last_run_id bigint references public.tanishq_feed_runs(id) on delete set null,
  updated_at timestamptz not null default now()
);
create index if not exists idx_tanishq_feed_products_stock on public.tanishq_feed_products(stock_status, category);
create index if not exists idx_tanishq_feed_products_brand on public.tanishq_feed_products(brand);

create table if not exists public.tanishq_feed_events (
  id bigint generated always as identity primary key,
  run_id bigint references public.tanishq_feed_runs(id) on delete cascade,
  sku_code text not null,
  event text not null check (event in ('new', 'out_of_stock', 'back_in_stock', 'price_change', 'delisted', 'relisted')),
  at timestamptz not null default now(),
  old_status text,
  new_status text,
  old_price numeric,
  new_price numeric
);
create index if not exists idx_tanishq_feed_events_sku_time on public.tanishq_feed_events(sku_code, at desc);
create index if not exists idx_tanishq_feed_events_event_time on public.tanishq_feed_events(event, at desc);

create or replace view public.tanishq_feed_in_stock with (security_invoker = true) as
  select * from public.tanishq_feed_products where stock_status = 'in_stock';

create or replace view public.tanishq_feed_out_of_stock with (security_invoker = true) as
  select * from public.tanishq_feed_products where stock_status = 'out_of_stock';

alter table public.tanishq_feed_runs enable row level security;
alter table public.tanishq_feed_products enable row level security;
alter table public.tanishq_feed_events enable row level security;

drop policy if exists admin_all on public.tanishq_feed_runs;
create policy admin_all on public.tanishq_feed_runs for all
  using (auth_role() = 'admin') with check (auth_role() = 'admin');
drop policy if exists tanishq_feed_runs_select on public.tanishq_feed_runs;
create policy tanishq_feed_runs_select on public.tanishq_feed_runs for select
  using (auth_role() in ('approver', 'uploader'));

drop policy if exists admin_all on public.tanishq_feed_products;
create policy admin_all on public.tanishq_feed_products for all
  using (auth_role() = 'admin') with check (auth_role() = 'admin');
drop policy if exists tanishq_feed_products_select on public.tanishq_feed_products;
create policy tanishq_feed_products_select on public.tanishq_feed_products for select
  using (auth_role() in ('approver', 'uploader'));

drop policy if exists admin_all on public.tanishq_feed_events;
create policy admin_all on public.tanishq_feed_events for all
  using (auth_role() = 'admin') with check (auth_role() = 'admin');
drop policy if exists tanishq_feed_events_select on public.tanishq_feed_events;
create policy tanishq_feed_events_select on public.tanishq_feed_events for select
  using (auth_role() in ('approver', 'uploader'));

-- The page reloads when a refresh finishes.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'tanishq_feed_runs'
  ) then
    alter publication supabase_realtime add table public.tanishq_feed_runs;
  end if;
end $$;

-- Start the refresh every 12 hours: 12:00 PM and 12:00 AM IST (06:30 and 18:30 UTC),
-- using the same GitHub token as the daily scrape (vault secret github_scraper_token).
create or replace function public.dispatch_tanishq_feed()
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  token text;
  request_id bigint;
begin
  select decrypted_secret into token
  from vault.decrypted_secrets
  where name = 'github_scraper_token'
  limit 1;

  if token is null then
    raise warning 'dispatch_tanishq_feed: vault secret github_scraper_token is missing; feed not refreshed';
    return null;
  end if;

  select net.http_post(
    url := 'https://api.github.com/repos/souravsumansourav-netizen/scrapper-p/actions/workflows/tanishq_feed.yml/dispatches',
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || token,
      'Accept', 'application/vnd.github+json',
      'X-GitHub-Api-Version', '2022-11-28',
      'Content-Type', 'application/json',
      'User-Agent', 'creative-portal-cron'
    ),
    body := jsonb_build_object('ref', 'main')
  ) into request_id;

  return request_id;
end;
$$;

revoke all on function public.dispatch_tanishq_feed() from public, anon, authenticated;

select cron.unschedule(jobid) from cron.job where jobname in ('tanishq-feed-noon-ist', 'tanishq-feed-midnight-ist');
select cron.schedule('tanishq-feed-noon-ist', '30 6 * * *', $$select public.dispatch_tanishq_feed()$$);
select cron.schedule('tanishq-feed-midnight-ist', '30 18 * * *', $$select public.dispatch_tanishq_feed()$$);
