-- 0032: the "New designs" view: designs that never sold and were barely seen, and how distinct each looks.
alter table public.predictor_picks
  add column if not exists is_fresh boolean not null default false,
  add column if not exists novelty numeric(5,1);
create index if not exists idx_predictor_picks_fresh on public.predictor_picks(run_id, is_fresh, score desc);
