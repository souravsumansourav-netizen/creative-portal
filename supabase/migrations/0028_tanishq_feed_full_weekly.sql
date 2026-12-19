-- 0028_tanishq_feed_full_weekly.sql
-- The full catalogue read (~213 pages) now goes through the scraper's residential proxies,
-- so run it weekly instead of daily: Sunday 3:00 AM IST (Saturday 21:30 UTC).
-- The in-stock refresh stays at 12 PM and 12 AM IST. Safe to run more than once.

select cron.unschedule(jobid) from cron.job
where jobname in ('tanishq-feed-full-3am-ist', 'tanishq-feed-full-weekly-ist');
select cron.schedule('tanishq-feed-full-weekly-ist', '30 21 * * 6', $$select public.dispatch_tanishq_feed('full')$$);
