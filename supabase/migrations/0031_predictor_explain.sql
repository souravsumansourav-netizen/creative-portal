-- 0031: why each product is on the push list: its chance of selling, what moved it and the closest designs that sold.
alter table public.predictor_picks
  add column if not exists chance numeric(4,3),
  add column if not exists history text,
  add column if not exists reasons jsonb,
  add column if not exists lookalikes jsonb,
  add column if not exists traits jsonb;
