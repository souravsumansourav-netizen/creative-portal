-- PDP / Performance hand-off check:
--   pending  -> (team marks done) -> done, not verified  -> (reviewer OK) -> verified = archive -> (reviewer deletes) -> gone
--   a reviewer can also flag a done item back to pending with a note.
alter table routings
  add column verified_at timestamptz,
  add column verified_by uuid references profiles(id),
  add column flag_note text,
  add column flagged_at timestamptz,
  add column flagged_by uuid references profiles(id);

-- everything already done before this existed counts as checked, so reviewers don't start with a backlog
update routings set verified_at = coalesce(completed_at, now()) where status = 'done';

create or replace function complete_routing(p_routing_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare r routings; role_ role_enum := auth_role();
begin
  select * into r from routings where id = p_routing_id for update;
  if not found then raise exception 'routing not found'; end if;
  if not (role_ = 'admin'
       or (role_ = 'pdp_uploader' and r.destination = 'pdp')
       or (role_ = 'performance' and r.destination = 'performance')) then
    raise exception 'permission denied' using errcode = '42501';
  end if;
  if not r.released then raise exception 'this routing has not been released yet'; end if;
  if r.status = 'done' then return; end if;
  update routings set status='done', completed_by=auth.uid(), completed_at=now(),
         verified_at=null, verified_by=null, flag_note=null
   where id = r.id;
  perform log_transition('routing', r.id, 'pending', 'done', auth.uid(), r.destination::text);
  if not exists (select 1 from routings where shot_id = r.shot_id and status <> 'done') then
    update shots set status='done' where id = r.shot_id and status = 'approved';
    if found then perform log_transition('shot', r.shot_id, 'approved', 'done', auth.uid()); end if;
  end if;
end $$;

-- reviewer / admin: the delivered image matches the live one
create or replace function verify_routings(p_ids uuid[]) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform require_role('approver');
  with u as (
    update routings set verified_at = now(), verified_by = auth.uid()
     where id = any(p_ids) and status = 'done' and verified_at is null
    returning id
  )
  insert into transitions (entity_type, entity_id, from_state, to_state, actor)
  select 'routing', id, 'done', 'verified', auth.uid() from u;
  get diagnostics n = row_count;
  return n;
end $$;

-- reviewer / admin: something is wrong, send it back to the team with a note
create or replace function flag_routing(p_id uuid, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare r routings;
begin
  perform require_role('approver');
  if coalesce(trim(p_note), '') = '' then raise exception 'write a note for the team'; end if;
  select * into r from routings where id = p_id for update;
  if not found then raise exception 'item not found'; end if;
  if r.status <> 'done' then raise exception 'this item is not marked done'; end if;
  update routings set status='pending', completed_by=null, completed_at=null, verified_at=null, verified_by=null,
         flag_note=trim(p_note), flagged_at=now(), flagged_by=auth.uid()
   where id = r.id;
  update shots set status='approved' where id = r.shot_id and status = 'done';
  perform log_transition('routing', r.id, 'done', 'pending', auth.uid(), 'flagged: ' || trim(p_note));
end $$;

-- reviewer / admin: remove checked items from the archive (only the PDP/Performance entry; the SKU and images stay)
create or replace function delete_verified_routings(p_ids uuid[]) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform require_role('approver');
  with d as (
    delete from routings where id = any(p_ids) and verified_at is not null returning id
  )
  insert into transitions (entity_type, entity_id, from_state, to_state, actor)
  select 'routing', id, 'verified', 'deleted', auth.uid() from d;
  get diagnostics n = row_count;
  return n;
end $$;

grant execute on function complete_routing, verify_routings, flag_routing, delete_verified_routings to authenticated;
