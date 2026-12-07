update public.task_catalog
set payout_kes = 416
where code in (
  'KP-BCF-001',
  'KP-BCF-002',
  'KP-BCF-003',
  'KP-WGR-001',
  'KP-WGR-002',
  'KP-WGR-003'
);
