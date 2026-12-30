-- 0037: a lighter Live Feed, and a named permission for refreshing the push list.

-- (select auth_role()) is worked out once per query; a bare auth_role() ran for every product read. Who can see what is unchanged.
alter policy admin_all on public.tanishq_feed_runs using ((select auth_role()) = 'admin') with check ((select auth_role()) = 'admin');
alter policy admin_all on public.tanishq_feed_products using ((select auth_role()) = 'admin') with check ((select auth_role()) = 'admin');
alter policy admin_all on public.tanishq_feed_events using ((select auth_role()) = 'admin') with check ((select auth_role()) = 'admin');
alter policy tanishq_feed_runs_select on public.tanishq_feed_runs using ((select auth_role()) in ('approver', 'uploader'));
alter policy tanishq_feed_products_select on public.tanishq_feed_products using ((select auth_role()) in ('approver', 'uploader'));
alter policy tanishq_feed_events_select on public.tanishq_feed_events using ((select auth_role()) in ('approver', 'uploader'));

-- Counts and category names for the Live Feed filters, so the page need not download every product to work them out.
create or replace view public.tanishq_feed_counts with (security_invoker = true) as
  select brand, category, stock_status, count(*)::int as products
  from public.tanishq_feed_products
  group by 1, 2, 3;
revoke all on public.tanishq_feed_counts from anon;
grant select on public.tanishq_feed_counts to authenticated;

-- Permissions given to one person rather than a role. Rows are added by hand (this repository is public, so no names here).
-- No policies: the app reads it only through the function below.
create table if not exists public.user_permissions (
  user_id uuid not null references public.profiles(id) on delete cascade,
  permission text not null,
  primary key (user_id, permission)
);
alter table public.user_permissions enable row level security;
revoke all on public.user_permissions from anon, authenticated;

create or replace function public.can_refresh_push_list() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(auth_role() = 'admin', false)
     and exists (select 1 from user_permissions where user_id = auth.uid() and permission = 'refresh_push_list')
$$;
revoke execute on function public.can_refresh_push_list() from public, anon;
grant execute on function public.can_refresh_push_list() to authenticated;
