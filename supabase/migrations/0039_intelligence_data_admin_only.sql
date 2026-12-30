-- 0039: Intelligence, Live Feed, Data Uploader and Analytics are for admins only.
-- Triage still reads sku_market_data, so that is unchanged.

-- admin_all already covers admins on these tables
drop policy if exists tanishq_feed_runs_select on public.tanishq_feed_runs;
drop policy if exists tanishq_feed_products_select on public.tanishq_feed_products;
drop policy if exists tanishq_feed_events_select on public.tanishq_feed_events;
drop policy if exists intel_select on public.sku_intelligence_scores;
drop policy if exists intel_select on public.sku_period_metrics;
drop policy if exists intel_select on public.sku_master_attributes;
drop policy if exists intel_select on public.intel_upload_batches;
drop policy if exists intel_batches_insert on public.intel_upload_batches;

alter policy analytics_select on public.analytics_model_shot using ((select auth_role()) = 'admin');
alter policy predictor_select on public.predictor_runs using ((select auth_role()) = 'admin');
alter policy predictor_select on public.predictor_groups using ((select auth_role()) = 'admin');
alter policy predictor_select on public.predictor_picks using ((select auth_role()) = 'admin');

-- same function as 0019, now for admins
create or replace function assign_intel_to_triage(p_codes text[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  clean text[];
  to_insert text[];
  given int;
  inserted_count int := 0;
  skipped_count int := 0;
  b1 uuid;
  up uuid;
begin
  perform require_role('admin');

  select array_agg(code order by ord) into clean from (
    select distinct on (upper(c)) upper(c) as code, ord
    from (select trim(c) as c, ord from unnest(p_codes) with ordinality as t(c, ord)) x
    where c <> ''
    order by upper(c), ord
  ) y;

  given := coalesce(cardinality(clean), 0);
  if given = 0 then raise exception 'no SKU codes provided'; end if;

  select array_agg(c order by o) into to_insert
  from unnest(clean) with ordinality as t(c, o)
  where not exists (
    select 1 from skus s where upper(s.sku_code) = c and s.triaged = false
  );

  inserted_count := coalesce(cardinality(to_insert), 0);
  skipped_count := given - inserted_count;

  if inserted_count = 0 then
    return jsonb_build_object('inserted', 0, 'skipped', skipped_count);
  end if;

  perform pg_advisory_xact_lock(hashtext('batches_seq'));
  select id into b1 from batches where batch_no = 1;
  if b1 is null then
    insert into batches (batch_no, created_by) values (1, auth.uid()) returning id into b1;
    perform log_transition('batch', b1, null, 'created', auth.uid());
  end if;

  insert into uploads (uploaded_by, file_name, sku_count)
  values (auth.uid(), 'Intelligence Discovery', inserted_count)
  returning id into up;

  with ins as (
    insert into skus (sku_code, upload_id, batch_id, triaged)
    select c, up, b1, false from unnest(to_insert) with ordinality as t(c, o) order by o
    returning id
  )
  insert into transitions (entity_type, entity_id, from_state, to_state, actor, note)
  select 'sku', id, null, 'ingested', auth.uid(), 'intelligence ' || up from ins;

  return jsonb_build_object('upload_id', up, 'inserted', inserted_count, 'skipped', skipped_count);
end $$;
revoke execute on function assign_intel_to_triage(text[]) from public, anon;
grant execute on function assign_intel_to_triage(text[]) to authenticated;
