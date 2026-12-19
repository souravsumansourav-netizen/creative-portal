-- 0029: the four Intelligence tables from 0017 never had row-level security, so the public (anon) key could reach them.
-- Admins: everything. Reviewers and uploaders: read, plus recording their own uploads.
-- The training and scraping jobs use the service role key, which bypasses these rules.
do $$
declare t text;
begin
  foreach t in array array['intel_upload_batches', 'sku_master_attributes', 'sku_period_metrics', 'sku_intelligence_scores'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists admin_all on public.%I', t);
    execute format('create policy admin_all on public.%I for all using ((select auth_role()) = ''admin'') with check ((select auth_role()) = ''admin'')', t);
    execute format('drop policy if exists intel_select on public.%I', t);
    execute format('create policy intel_select on public.%I for select using ((select auth_role()) in (''approver'', ''uploader''))', t);
  end loop;
end $$;

drop policy if exists intel_batches_insert on public.intel_upload_batches;
create policy intel_batches_insert on public.intel_upload_batches for insert
  with check ((select auth_role()) in ('approver', 'uploader') and status = 'uploaded' and r2_key like 'intelligence/%');
