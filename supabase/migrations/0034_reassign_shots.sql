-- Reassign shots (SKUs) from one creator to another. Reviewer (approver) and admin only.
--
-- Creators have no UPDATE policy on shots and approvers only have select/insert, so shots.creator_id
-- can only change through this function (or an admin's own full-access policy). The role check lives here.
--
-- Rules (product decisions, see the hand-over notes):
--  * Only shots still `in_production` move. That includes brand-new shots and shots sent back for redo.
--    Shots that are submitted / in_review / approved / done are skipped with a reason, never moved.
--  * p_include_siblings: when on (default), the other shot of the same SKU (mood <-> model) moves too,
--    but only if it is in_production and currently belongs to the same creator as the selected shot.
--  * Versions, comments and reference images stay on the shot, so the new creator inherits the history.
--  * One `shot_assignment` row per move goes into `transitions` (not `shot`, so stage-aging views are unaffected).

create or replace function reassign_shots(
  p_shot_ids uuid[], p_creator_id uuid, p_include_siblings boolean default true
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_ids uuid[];
  s shots;
  v_code text;
  v_moved int := 0;
  v_skipped jsonb := '[]'::jsonb;
  v_to text;
begin
  perform require_role('approver');   -- approver or admin; creators and everyone else are refused

  select coalesce(full_name, email) into v_to from profiles where id = p_creator_id and role = 'creator';
  if not found then raise exception 'the new owner must be a creator'; end if;
  if p_shot_ids is null or coalesce(array_length(p_shot_ids, 1), 0) = 0 then
    raise exception 'no shots selected';
  end if;

  -- selected shots, plus (optionally) the sibling shot of the same SKU that sits with the same creator
  select array(
    select distinct x.id from (
      select id from shots where id = any(p_shot_ids)
      union
      select sib.id from shots sel join shots sib on sib.sku_id = sel.sku_id and sib.id <> sel.id
       where p_include_siblings and sel.id = any(p_shot_ids)
         and sib.creator_id is not distinct from sel.creator_id
    ) x order by x.id
  ) into v_ids;

  for s in select * from shots where id = any(v_ids) order by id for update loop
    select sku_code into v_code from skus where id = s.sku_id;
    if s.status <> 'in_production' then
      if s.id = any(p_shot_ids) then
        v_skipped := v_skipped || jsonb_build_object('shot_id', s.id, 'sku_code', v_code, 'shot_type', s.shot_type,
          'reason', 'already ' || replace(s.status::text, '_', ' ') || ' (only shots still in production can be reassigned)');
      end if;
    elsif s.creator_id is not distinct from p_creator_id then
      if s.id = any(p_shot_ids) then
        v_skipped := v_skipped || jsonb_build_object('shot_id', s.id, 'sku_code', v_code, 'shot_type', s.shot_type,
          'reason', 'already assigned to ' || v_to);
      end if;
    else
      update shots set creator_id = p_creator_id where id = s.id;
      perform log_transition('shot_assignment', s.id, s.creator_id::text, p_creator_id::text, auth.uid(),
        'reassigned to ' || v_to);
      v_moved := v_moved + 1;
    end if;
  end loop;

  return jsonb_build_object('moved', v_moved, 'skipped', v_skipped);
end $$;

revoke all on function reassign_shots(uuid[], uuid, boolean) from public, anon;
grant execute on function reassign_shots(uuid[], uuid, boolean) to authenticated;
