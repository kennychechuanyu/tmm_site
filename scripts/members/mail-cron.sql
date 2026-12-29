-- Production only. Run as the database operator after deploying the mail endpoint.
CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;
CREATE OR REPLACE FUNCTION tmm.wake_mail() RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  key uuid;
BEGIN
  IF extract(minute FROM now())=0 THEN
    DELETE FROM cron.job_run_details AS runs USING cron.job AS jobs
      WHERE jobs.jobname='tmm-mail' AND jobs.jobid=runs.jobid
        AND runs.end_time < now()-interval '7 days';
  END IF;
  DELETE FROM tmm.mail_wakeup WHERE expires <= now();
  IF EXISTS (SELECT FROM tmm.mail_wakeup) THEN RETURN; END IF;
  IF NOT EXISTS (SELECT FROM tmm.event_delivery WHERE status='queued') AND NOT EXISTS (
    SELECT FROM tmm.bulletin_delivery d
    JOIN tmm.bulletin b ON b.id=d.bulletin
    JOIN tmm.subscriber s ON s.id=d.subscriber AND s.revision=d.revision
    WHERE d.status='queued' AND b.cancelled_at IS NULL AND b.send_at<=now() AND s.mode='each'
  ) THEN RETURN; END IF;
  -- Skip HTTP calls when the shared optional budget is exhausted.
  IF (SELECT count(*) FROM tmm.delivery WHERE attempted_at>now()-interval '24 hours') >= 210
    THEN RETURN; END IF;
  INSERT INTO tmm.mail_wakeup(expires) VALUES(now()+interval '55 seconds') RETURNING ticket INTO key;
  -- Treat the extension queue as shared. Only send an expiring signal, never
  -- credentials, recipient identifiers, mail content or attachment data.
  PERFORM net.http_post(
    url := 'https://tmmpsych.org/api/membership-mail',
    headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||key::text),
    body := '{}'::jsonb, timeout_milliseconds := 52000);
END;
$$;
REVOKE ALL ON FUNCTION tmm.wake_mail() FROM PUBLIC;
SELECT cron.schedule('tmm-mail','* * * * *','select tmm.wake_mail()');
