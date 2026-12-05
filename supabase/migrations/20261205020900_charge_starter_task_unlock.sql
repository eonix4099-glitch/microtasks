drop trigger if exists profiles_grant_free_starter_task on public.profiles;
drop function if exists public.grant_free_starter_task();

with charged_profiles as (
  update public.profiles profile
  set credit_balance = profile.credit_balance - 2
  where profile.credit_balance >= 2
    and exists (
      select 1
      from public.task_unlocks task_unlock
      where task_unlock.user_id = profile.id
        and task_unlock.credits_spent = 0
    )
  returning profile.id
)
update public.task_unlocks task_unlock
set credits_spent = 2
where task_unlock.credits_spent = 0
  and exists (
    select 1
    from charged_profiles
    where charged_profiles.id = task_unlock.user_id
  );

delete from public.task_unlocks task_unlock
where task_unlock.credits_spent = 0
  and not exists (
    select 1
    from public.task_submissions submission
    where submission.user_id = task_unlock.user_id
      and submission.task_code = task_unlock.task_code
  );
