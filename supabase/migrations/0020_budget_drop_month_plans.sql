-- Budget: the year plan (`budget_year_plans`, 0019) replaces the plan per month; a month's plan is now
-- the year plan's monthly average. The month plans table was empty when this ran (no data to move).
-- Applied as `0020_budget_drop_month_plans`.
begin;

drop table public.budget_month_plans;

commit;
