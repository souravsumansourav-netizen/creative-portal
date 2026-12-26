-- 0035: "Similar to best sellers" (the in-stock seller a new design resembles) and "Worth showing" (expected add-to-cart rate once seen).
alter table public.predictor_picks
  add column if not exists expected_atc numeric(5,4),
  add column if not exists seller jsonb,
  add column if not exists seller_sku text;
create index if not exists idx_predictor_picks_atc on public.predictor_picks(run_id, is_new, expected_atc desc);
