\encoding UTF8
\pset pager off

\echo == zero rows before ==
select 'demandActual' t, count(*) from "demandActual" where "actualQuantity" = 0
union all select 'supplyActual', count(*) from "supplyActual" where "actualQuantity" = 0
union all select 'demandForecast', count(*) from "demandForecast" where "forecastQuantity" = 0
union all select 'supplyForecast', count(*) from "supplyForecast" where "forecastQuantity" = 0;

\echo == delete zero rows ==
delete from "demandActual" where "actualQuantity" = 0;
delete from "supplyActual" where "actualQuantity" = 0;
delete from "demandForecast" where "forecastQuantity" = 0;
delete from "supplyForecast" where "forecastQuantity" = 0;

\echo == patch base_items: demand must be > 0 ==
DO $$
DECLARE
  v_def TEXT;
  v_new TEXT;
BEGIN
  v_def := pg_get_functiondef('get_purchasing_planning'::regproc);
  v_new := replace(
    v_def,
    'WHERE d."itemId" = i."id"',
    'WHERE d."itemId" = i."id" AND COALESCE(d."demand", 0) > 0'
  );
  IF v_new = v_def THEN
    RAISE EXCEPTION 'pattern not found in get_purchasing_planning';
  END IF;
  EXECUTE v_new;
END $$;

\echo == function still valid ==
select pg_get_functiondef('get_purchasing_planning'::regproc) ilike '%COALESCE(d."demand", 0) > 0%' as patched;

\echo == remaining forecast rows for the two materials ==
select 'demandActual' src, i."readableId", da."actualQuantity" qty
from "demandActual" da join item i on i.id = da."itemId"
where i."readableId" in ('SUS304-TUBE-50X50X1.5','SUS304-PLATE-3.0')
union all
select 'supplyActual', i."readableId", sa."actualQuantity"
from "supplyActual" sa join item i on i.id = sa."itemId"
where i."readableId" in ('SUS304-TUBE-50X50X1.5','SUS304-PLATE-3.0');
