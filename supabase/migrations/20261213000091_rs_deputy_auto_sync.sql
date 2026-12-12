-- Keep Matside in step with Deputy while AMA still runs on Deputy.
-- Every 5 minutes: shifts and clock-ins (quick). Nightly 2:13am Sydney (15:13 UTC): everything (staff, leave, availability).
-- Reads Deputy only; never writes to Deputy and never sends messages. Unschedule both jobs when moving off Deputy.
select cron.unschedule(jobname) from cron.job where jobname in ('rs-deputy-quick', 'rs-deputy-nightly');
select cron.schedule('rs-deputy-quick', '*/5 * * * *',
  $$select public.rs_deputy_call('{"action":"import","business":"259e2b46-6249-4ebf-b0e5-2182791d7b48","weeks_back":1,"light":true}'::jsonb)$$);
select cron.schedule('rs-deputy-nightly', '13 15 * * *',
  $$select public.rs_deputy_call('{"action":"import","business":"259e2b46-6249-4ebf-b0e5-2182791d7b48","weeks_back":2}'::jsonb)$$);
