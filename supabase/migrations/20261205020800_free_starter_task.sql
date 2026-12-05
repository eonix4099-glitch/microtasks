alter table public.task_unlocks
  drop constraint if exists task_unlocks_credits_spent_check;

alter table public.task_unlocks
  add constraint task_unlocks_credits_spent_nonnegative_check
  check (credits_spent >= 0);

create or replace function public.grant_free_starter_task()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.task_unlocks (user_id, task_code, credits_spent)
  select new.id, task.code, 0
  from public.task_catalog task
  where task.is_active
  order by task.created_at, task.code
  limit 1
  on conflict (user_id, task_code) do nothing;
  return new;
end;
$$;

drop trigger if exists profiles_grant_free_starter_task on public.profiles;
create trigger profiles_grant_free_starter_task
after insert on public.profiles
for each row execute function public.grant_free_starter_task();

insert into public.task_unlocks (user_id, task_code, credits_spent)
select profile.id, task.code, 0
from public.profiles profile
cross join lateral (
  select code
  from public.task_catalog
  where is_active
  order by created_at, code
  limit 1
) task
on conflict (user_id, task_code) do nothing;
