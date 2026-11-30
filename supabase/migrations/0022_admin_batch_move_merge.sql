-- Admin only: move triaged SKUs between batches, and merge batches.
-- The batch lock stays for everyone else; it is lifted only inside these two functions, only for an admin.

create or replace function skus_batch_lock() returns trigger
language plpgsql as $$
begin
  if old.triaged = true and new.batch_id is distinct from old.batch_id
     and not (coalesce(current_setting('app.admin_batch_move', true), '') = 'on' and auth_role() = 'admin') then
    raise exception 'batch_id is immutable after triage (sku %)', old.sku_code
      using errcode = 'check_violation';
  end if;
  return new;
end $$;

create or replace function admin_move_skus(p_sku_ids uuid[], p_batch_id uuid) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform require_role('admin');
  if not exists (select 1 from batches where id = p_batch_id) then raise exception 'target batch not found'; end if;

  perform set_config('app.admin_batch_move', 'on', true);
  update skus set batch_id = p_batch_id where id = any(p_sku_ids) and batch_id is distinct from p_batch_id;
  get diagnostics n = row_count;
  perform set_config('app.admin_batch_move', 'off', true);

  if n > 0 then
    perform log_transition('batch', p_batch_id, null, 'skus_moved', auth.uid(), n || ' SKU(s) moved in');
  end if;
  return n;
end $$;

-- Every SKU of the source batches moves to the target, then the emptied source batches are removed.
create or replace function admin_merge_batches(p_source_ids uuid[], p_target_id uuid) returns int
language plpgsql security definer set search_path = public as $$
declare b batches; n int := 0; moved int;
begin
  perform require_role('admin');
  perform pg_advisory_xact_lock(hashtext('batches_seq'));
  if not exists (select 1 from batches where id = p_target_id) then raise exception 'target batch not found'; end if;

  for b in select * from batches where id = any(p_source_ids) and id <> p_target_id for update loop
    perform set_config('app.admin_batch_move', 'on', true);
    update skus set batch_id = p_target_id where batch_id = b.id;
    get diagnostics moved = row_count;
    perform set_config('app.admin_batch_move', 'off', true);
    n := n + moved;
    perform log_transition('batch', b.id, 'active', 'merged', auth.uid(),
                           coalesce(b.name, 'Batch ' || b.batch_no) || ': ' || moved || ' SKU(s) merged into ' || p_target_id);
    -- deleting a batch cascades to its SKUs, so only ever delete one that is truly empty
    delete from batches where id = b.id and not exists (select 1 from skus where batch_id = b.id);
  end loop;
  return n;
end $$;

grant execute on function admin_move_skus, admin_merge_batches to authenticated;
