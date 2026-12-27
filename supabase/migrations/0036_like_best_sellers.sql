-- 0036: "Like best sellers" now covers every in-stock product, not only barely seen ones.
-- A product counts when one of its closest sold designs (already saved in lookalikes) is a best seller that looks like it
-- in the same material. predictor/core.py applies the same rule from the next refresh; this fills the lists already saved.
update public.predictor_picks p
set seller = b.seller, seller_sku = b.seller->>'sku'
from (
  select k.run_id, k.sku_code, (
    select l.item from jsonb_array_elements(case when jsonb_typeof(k.lookalikes) = 'array' then k.lookalikes else '[]'::jsonb end) with ordinality as l(item, pos)
    where l.item->'same' ? 'look' and l.item->'same' ? 'material' and (l.item->>'units')::int >= 3
    order by (l.item->>'units')::int desc, l.pos
    limit 1
  ) as seller
  from public.predictor_picks k
) b
where p.run_id = b.run_id and p.sku_code = b.sku_code
  and p.units_recent < 3 -- three or more last month makes it a best seller itself
  and p.seller_sku is distinct from b.seller->>'sku';
create index if not exists idx_predictor_picks_seller on public.predictor_picks(run_id, chance desc) where seller_sku is not null;
