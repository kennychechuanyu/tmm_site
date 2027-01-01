-- Apply as the schema owner after creating a dedicated, unprivileged tmm_web login.
BEGIN;
REVOKE ALL ON SCHEMA tmm FROM tmm_web;
REVOKE ALL ON ALL TABLES IN SCHEMA tmm FROM tmm_web;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA tmm FROM tmm_web;
GRANT USAGE ON SCHEMA tmm TO tmm_web;
GRANT EXECUTE ON FUNCTION tmm.expire_membership_data() TO tmm_web;

GRANT SELECT, INSERT, UPDATE, DELETE ON
  tmm."user", tmm.account, tmm.session, tmm.verification, tmm."twoFactor", tmm."rateLimit",
  tmm.organizer, tmm.blocked, tmm.notification
TO tmm_web;

GRANT SELECT, INSERT, UPDATE ON
  tmm.person, tmm.membership, tmm.invitation, tmm.activity, tmm.registration, tmm.recognition,
  tmm.plan_session, tmm.member_notice, tmm.request_review, tmm.reminder, tmm.post, tmm.introduction, tmm.request, tmm.throttle
TO tmm_web;

GRANT SELECT, INSERT ON tmm.finance_entry, tmm.finance_receipt, tmm.audit, tmm.strong_session, tmm.delivery TO tmm_web;
GRANT USAGE ON SEQUENCE tmm.audit_id_seq TO tmm_web;
GRANT SELECT, DELETE ON tmm.staff, tmm.event_claim TO tmm_web;
GRANT SELECT ON tmm.membership_reviewer,tmm.mail_sender TO tmm_web;
GRANT SELECT, INSERT, UPDATE ON tmm.subscriber,tmm.bulletin_delivery TO tmm_web;
GRANT SELECT, INSERT, UPDATE(cancelled_at) ON tmm.bulletin TO tmm_web;
GRANT SELECT, INSERT, DELETE ON tmm.list_confirmation TO tmm_web;
GRANT SELECT ON tmm.member_delivery TO tmm_web;
GRANT SELECT ON tmm.session_report TO tmm_web;
GRANT SELECT, INSERT, UPDATE, DELETE ON tmm.mail_draft,tmm.mail_signature TO tmm_web;
GRANT SELECT, DELETE ON tmm.mail_wakeup TO tmm_web;
GRANT SELECT, INSERT, UPDATE, DELETE ON tmm.calendar_feed TO tmm_web;
GRANT SELECT, INSERT, UPDATE(stopped_at) ON tmm.event_message TO tmm_web;
GRANT SELECT, INSERT, UPDATE(status) ON tmm.event_delivery TO tmm_web;
COMMIT;
