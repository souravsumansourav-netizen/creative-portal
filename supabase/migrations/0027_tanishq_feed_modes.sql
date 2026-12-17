-- 0027_tanishq_feed_modes.sql
-- Make the live feed refresh reliable: Tanishq lists in-stock products first, so the
-- 12-hourly refresh reads only that section (~25 requests, ~5 min) and marks products
-- that left it as out of stock. The whole ~42.5k catalogue is read once a day at 3 AM IST
-- in the background (out-of-stock prices, new listings, removed products).
-- Safe to run more than once.

alter table public.tanishq_feed_runs
  add column if not exists mode text not null default 'full';

-- Replace the no-argument version from 0026 (an overload would make calls ambiguous).
drop function if exists public.dispatch_tanishq_feed();

create or replace function public.dispatch_tanishq_feed(p_mode text default 'instock')
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  token text;
  request_id bigint;
begin
  if p_mode not in ('instock', 'full') then
    raise exception 'dispatch_tanishq_feed: mode must be instock or full, got %', p_mode;
  end if;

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
    body := jsonb_build_object('ref', 'main', 'inputs', jsonb_build_object('mode', p_mode))
  ) into request_id;

  return request_id;
end;
$$;

revoke all on function public.dispatch_tanishq_feed(text) from public, anon, authenticated;

select cron.unschedule(jobid) from cron.job
where jobname in ('tanishq-feed-noon-ist', 'tanishq-feed-midnight-ist', 'tanishq-feed-full-3am-ist');
-- In-stock feed: 12:00 PM and 12:00 AM IST (06:30 and 18:30 UTC)
select cron.schedule('tanishq-feed-noon-ist', '30 6 * * *', $$select public.dispatch_tanishq_feed('instock')$$);
select cron.schedule('tanishq-feed-midnight-ist', '30 18 * * *', $$select public.dispatch_tanishq_feed('instock')$$);
-- Whole catalogue: 3:00 AM IST (21:30 UTC)
select cron.schedule('tanishq-feed-full-3am-ist', '30 21 * * *', $$select public.dispatch_tanishq_feed('full')$$);
