grant usage on schema public to service_role;

grant select, update on public.profiles to service_role;
grant select on public.task_catalog to service_role;
grant select, insert, update on public.user_alerts to service_role;
grant select, insert on public.admin_audit_logs to service_role;
grant select on public.task_unlocks to service_role;
grant select on public.task_submissions to service_role;
grant select, insert, update on public.paystack_transactions to service_role;
grant select on public.payout_requests to service_role;
grant select on public.referrals to service_role;
