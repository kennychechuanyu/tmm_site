# Operating My TMM

## Ownership and continuity

Keep the existing project and site URL when handing off maintenance. A change of maintainer does not require new member accounts. Maintain the following inventory in the team's access register. Record the responsible people and the location of protected copies there. Keep credentials, personal email addresses and backup files out of the repository.

| Asset | What the incoming maintainer needs |
| --- | --- |
| [Hosting project](https://vercel.com/tmms-projects-74cc4cfa/tmm-site) | Access to the existing team, project, domain aliases, deployment history and rollback controls |
| [Source](https://github.com/kennychechuanyu/tmm_site) | Repository administration and access to the linked deployment integration |
| [Database](https://supabase.com/dashboard/organizations) | TMM organization access, project reference, region, database role and incident contact |
| Transactional mail | Access to the provider, verified sender, DNS if applicable, delivery logs and suppression list |
| Application | Two independently verified coordinators using separate accounts before they review each other's work |
| Recovery | Encrypted operator key file, its passphrase delivered separately, encrypted snapshots and database-level backup procedures |

Use named accounts with multifactor authentication. Do not pass on personal logins, browser profiles, terminal history or CLI token files. Keep the public contact mailbox separate from administrator recovery where several people can read it. Review hosting permissions, data use settings, billing and account recovery with each provider.

## Prepare a new installation

1. Confirm the hosting project from the latest successful GitHub deployment. Use `vercel teams list` and `vercel project inspect tmm-site --scope tmms-projects-74cc4cfa`. Use an isolated CLI configuration for TMM if the host computer also manages other projects. The setup command uses `TMM_VERCEL_CONFIG` when specified or an existing `TMM/Vercel` configuration beside the operations folder.
2. In a TMM-controlled organization confirm the available Free plan allowance. Select a dedicated Supabase project and check its region. The [connection guide](https://supabase.com/docs/guides/database/connecting-to-postgres) describes session pooling. Use the Session pooler on port 5432, the project reference and the database password. Keep the private `tmm` schema out of the Data API. A project URL, anonymous browser key, Supabase login password and database password each have different purposes.
3. Set up a verified sender and an authenticated STARTTLS relay. The assisted flow defaults to [Brevo SMTP](https://help.brevo.com/hc/en-us/articles/7924908994450-Send-transactional-emails-using-Brevo-SMTP). Check the provider's [Free limits](https://help.brevo.com/hc/en-us/articles/208589409-About-Brevo-s-pricing-plans) and [sender requirements](https://help.brevo.com/hc/en-us/articles/14925263522578-Comply-with-Gmail-Yahoo-and-Microsoft-s-requirements-for-email-senders). Record any sender rewriting. Confirm that recipients recognize the displayed sender and can receive mail at an institutional address.
4. Use a protected local terminal with Node, OpenSSL and Vercel CLI installed. Run `npm ci` and install Chromium for Playwright. Set `TMM_TEST_RECIPIENT` only to the approved operator test address. Run `npm run members:setup`. Enter secrets only at the hidden terminal prompts. The setup validates the target, creates a restricted role and the private schema, and imports the public programme once. The existing roster is initially public, all inaugural roles are drafts and no accounts are created. A different schema marker or different credentials stop the operation.
5. The setup writes a password-protected `.tmm-keys` file to `~/Library/Application Support/TMM/Operations` on macOS, or `~/.local/share/TMM/Operations` on supported Unix systems. It holds the application secret, database web-role password, backup key and scheduler secret. Protect the passphrase separately. The file is bound to the project reference and origin. Do not regenerate it when moving to another computer. The database owner password and SMTP credential are supplied interactively. Copy the protected key file to a separate private location before opening registration.
6. Setup takes a snapshot and rehearses restoration in a disposable local database. Use `npm run members:setup -- --backup` for a later snapshot. Keep an independent backup schedule and off-device copies. An encrypted file alone cannot restore the database without its key.
7. With an approved test recipient, the setup checks the SMTP login and sends one receipt challenge, then verifies the existing Vercel target. It stages only runtime variables in production. A local `.staging.json` records keyed fingerprints to recognize a partial upload. An existing setting with no matching receipt blocks an overwrite. Verify remote settings independently if another maintainer has edited them. No deployment or activation occurs in this command.

## Existing Mac installation

Use the TMM operator account on the original Mac. The private operations directory holds `installation.json` with the project and pooler, `supabase-root.crt`, the encrypted project key file and encrypted application snapshots. Two login Keychain items have the Supabase organization reference as their account. `TMM-Membership-Database` holds the owner password and `TMM-Membership-Recovery` unlocks the project key file. The database, encrypted key file and both Keychain items serve different purposes. Keep recovery material in an independent team-controlled location before relying on this Mac for administration. Store the unlock secret separately from encrypted files. Do not copy the CLI login or the entire Keychain.

- Run `npm run members:setup -- --installed --backup` to take a new read-only application snapshot and verify it by restoring into an empty local PostgreSQL instance. The program prints a file path and record count. It does not schedule future backups or move files off this Mac.
- On the Mac, run `npm run members:setup -- --mail --window` to use the native input form, or omit `--window` to use the terminal. The native form requires Apple's command line developer tools and asks the operator to confirm replacement of any compromised sender key. Start the command with `TMM_SENDER` and `TMM_TEST_RECIPIENT` set to the verified organizational sender and the approved test mailbox. Fill in the [SMTP login and SMTP key](https://app.brevo.com/settings/keys/smtp) in the hidden prompts. Confirm the recipient can identify the sender, inspect the footer for inappropriate disclosure, and type the eight-digit challenge into the same local setup terminal. For authentication mail, turn off stored message previews and review the [log retention settings](https://help.brevo.com/hc/en-us/articles/4415743225746-Configure-a-custom-retention-period-for-your-transactional-logs-and-email-previews). Only use a postal address the network has permission to use in outgoing messages.
- The private `.delivery.json` receipt binds the test to the destination and current settings. Restarting with the same settings resumes an outstanding check or reuses the successful receipt. A changed configuration, expired challenge or uncertain delivery requires a review of the provider log. After confirming a new test is authorized, archive the previous receipt in the private directory under a separate name. Never paste SMTP credentials or inbox codes in a chat or commit them to the website.
- The database session pooler and functions use Frankfurt. The [function region](https://vercel.com/docs/project-configuration/vercel-json#regions) only controls compute location. Static content, email and logs have separate handling. Review the portal privacy text when changing providers.

## First coordinator on the original Mac

Set up the initial coordinator only after verifying the original lead organizer's contact, immutable roster UUID and legacy key. The owner-only local command `node scripts/members/first-coordinator.mjs` reads `TMM_VERIFIED_EMAIL`, `TMM_VERIFIED_PERSON` and `TMM_LEGACY_KEY`. The protected operator computer needs the installed database credentials. Do not configure these operator variables in Vercel.

1. The coordinator creates their own account with the checked address, verifies it and signs in with a password. We recommend enabling two-step sign-in in Settings and saving the recovery codes privately.
2. Run the command during the active password session. Confirm the local prompt after checking the name and address. The default browser opens a ten-minute claim link. Review the existing record and the participation terms on the website, then choose **Link to my account**. The member entry will appear in People.
3. Run the command again. Confirm the role only after the account and profile are linked. The grant invalidates sessions. Sign in with a password and, if enabled, an authenticator code and verify the **Coordination** tab.

This local procedure sends no invitations. It requires the schema owner, the inaugural lead record, verified email and an active password session. It closes after the first appointment, including after a later removal. Use the regular operator workflow for subsequent independently verified appointments.

## Network owner and handover

One existing coordinator may hold the network owner role. This adds permission to approve an existing draft for their own completed service. Ordinary review rules continue to apply to creating and revising records, reviewing posts, proposals and other members’ work.

1. Back up the database and rehearse a restore. Apply the migration in `members/network-owner.sql` as part of `npm run members:admin -- migrate` before deploying the portal. The website role can read appointments and remove access on departure. Only the schema operator can appoint an owner.
2. Verify the coordinator’s roster UUID, linked account and email independently. In the protected operator shell set `TMM_VERIFIED_EMAIL`, run `npm run members:admin -- owner-add PERSON_UUID` and clear the email variable. The linked account must have a verified email and an active membership.
3. Sign out and sign in with a password and, if enabled, an authenticator code after appointment. In **My TMM → Certificates** check the activity, name, affiliation and role. **Approve and issue privately** issues that one certificate. A recovery code cannot authorize this. The audit log records who approved the role. The live verifier notes when a second approval was not required. Certificates and CV entries omit approval details. A second coordinator can still review the draft independently.
4. To transfer access, run `npm run members:admin -- owner-remove PERSON_UUID` for the outgoing owner before appointing the incoming coordinator. Removing ownership leaves coordinator rights intact. Use `staff-remove` separately when the coordinator is also leaving. Existing certificates retain their original attribution. After a restore, verify and reappoint staff and the owner explicitly.

## Connecting a public profile

Members can use a current email at `/my-tmm/#claim` or follow the link on their People page. A verified event match still offers direct connection. Other applicants select their public profile. No invitation is needed. A private profile, guest record or existing sign-in needs individual assistance through Settings.

1. As network owner, open **My TMM → Coordination → Profile claims**. Check the name, institution, roles and verified email.
2. Independently confirm the person and their new address through an established channel. Public biographical details or a reply from the new address alone are insufficient. Use **Request clarification** for questions. Keep credentials, verification codes and identity documents out of the conversation.
3. Use **Approve claim** only after confirmation, or **Decline claim** if you cannot establish identity. Approval preserves records, keeps the profile public, closes competing requests and disables earlier invitations and event matches for the profile. Staff and organizer permissions are separate.
4. If a member confirms loss of their old event mailbox, **Retire a former event email** disables that match and outstanding invitations immediately. The profile remains available for a reviewed claim. Changing the email of an already linked account is a separate recovery process.

My TMM saves your decision before emailing the applicant’s verified sign-in address. Approval links to Profile and Certificates. Questions and declines link to the request in My TMM. The email omits the private conversation. An outdated request, a withdrawal or an automatic closure does not trigger an email. If delivery is delayed, the daily job retries it. Do not repeat the review or send an invitation to trigger another message.

## Inaugural certificates

Use **Assign to profile** for reviewed roles. The recipient sees the offer privately in **My TMM → Certificates**. Granting organizer access adds it to **My activities**. Neither assignment sends email, even when optional updates are enabled. Changes to previously issued certificates can still trigger an optional notice.

The public instructions are at `/community/recognition/#inaugural`. A contributor signs in with the address supplied to the organizers. Audience members use the event address. Verified recipients review the suggested name and roles, connect their record, accept each offer privately and download the original PDF. No invitation or membership is needed for an exact match.

- Use the final published programme for roles and session numbers. The earlier speakers and participants spreadsheet also contains withdrawn or superseded roles. Use it only to check addresses. Preserve issued records and withdrawals.
- For attendance, check the Teams participants and in-meeting activity sections against the final registration export. Confirm a positive interval within 15:30–19:30 CEST on 15 October 2026. A registration, duration outside the programme or an unverified name alone is insufficient. Leave ambiguous names, reused links, conflicting accounts and missing addresses for individual review. The certificate makes no claim to hours or completion.
- `prepareInaugural` in `scripts/members/inaugural.mjs` takes verified organizer contacts, screened attendees and the authorizing owner address from the private operator environment. It defaults to a read-only check. Its one-time transaction logs operator offers without sending mail. Keep input files, addresses and reports outside the checkout.
- Existing profiles receive private offers. For other attendees a single-use match holds an encrypted name until they consent to a private guest profile. Only an operator may create matches. The web service may read and consume them. Unclaimed matches expire after 180 days and daily maintenance clears them. Like invitation tokens, matches are omitted from recovery snapshots. After recovery reconcile unresolved eligibility with the original reports before making new offers. Never replay the original batch.
- In **Coordination → Inbox**, open the request and choose **Check inaugural attendance** for an attendance review request. Independently confirm the account, person and attendance. Check for an existing profile first. Choose **Approve attendance privately** only after verification. A request alone cannot issue a certificate. Communicate unresolved cases individually when authorized.

## Activity calls

The public overview at `/activities/` explains the process. Each entry in `members/open-call.mjs` has a stable request ID. Keep it separate from every scheduled meeting or round.

Members can submit an idea at `/my-tmm/#activities/propose` without dates, an organizing commitment or a capacity. Review it under **Coordination → Inbox** and agree with the member on what may be shared. A proposal may wait for a willing Lead. Closing the request does not publish it, grant access or reserve a place. For an approved plan the applicant can use **My TMM → Activities → Submit a session** under the decision. For an independent dated meeting use `/my-tmm/#activities/schedule`.

1. In **Coordination → Activities**, review the volunteer's preferred role, idea and support needs. Agree privately on a lead organizer, who will do what and when to review the arrangement. Get permission from both parties before making introductions. An application or a notice request gives no access, place or credit.
2. When a lead organizer has agreed and the team is ready, change that entry's stage from `recruiting` to `preparing` in the site release. This closes new applications for that activity. Follow up with pending applicants before closing their requests. If the team steps down, reopen recruitment by restoring `recruiting`.
3. Use a separate dated proposal for each session with agreed timing, capacity and participation criteria. Under **Planning teams**, link the same session to each approved organizer application. Check the date and title. Unlinking corrects the association without cancelling the session or revoking access. A coordinator other than the proposer approves it. Grant any event access separately to eligible organizers for that event only.
4. Once registration opens, refresh the private notice list. Contact only current requesters individually and mark each notice sent. The site does not send recruitment mail, copy addresses to the mailing list or transfer interest into registration.

## Release and rollback

- Run `npm test` and `npm run build`. Check the mobile and desktop flows, the public roster, the sender and delivery logs, profile consent, privacy contacts, case handling, retention, recovery and budget. Keep member traffic off until the responsible operators accept the results.
- Verify that the current host points to the intended deployment. Record its ID. Keep the Vercel production switches `PUBLIC_TMM_MEMBERS` and `TMM_ENABLED` out of preview builds. Stage a [production deployment without assigning the domain](https://vercel.com/docs/cli/deploy#skip-domain) and review the build, function packaging, preview protection and headers. An unassigned deployment hostname cannot act as the canonical membership API origin.
- After the provider, backup and delivery checks, set both production switches together. The build rejects partial activation, missing mail settings and privileged configuration. It checks generated files for server credentials, verifies the runtime database role and authenticates to SMTP without sending a message. Create the release with `vercel deploy --prod --skip-domain`, check it through Vercel Authentication, then promote the tested deployment. Check the public URL and one approved test account. Follow the [coordinator bootstrap procedure](README.md#deployment-checklist) after verifying the original member identity. Never import pilot accounts. Confirm the [daily job](https://vercel.com/docs/cron-jobs/manage-cron-jobs) runs and check the queue, SMTP errors and backup status.
- If a check fails, stop new traffic and restore the known compatible deployment. After members change visibility, protect the directory during maintenance. Do not republish a stale static roster. Reconcile intervening privacy, membership, email and credential changes before restoring a database.

## Handover drill

1. Inventory access and take a verified backup before removing any access. Keep the same canonical URL and the original authentication secret. Confirm an incoming maintainer can open the key file and rehearse a restore.
2. Grant the incoming maintainer independent access to the [Supabase organization](https://supabase.com/docs/guides/platform/access-control), mail and domain controls and source. If ownership changes, follow the [repository transfer](https://docs.github.com/en/repositories/creating-and-managing-repositories/transferring-a-repository), [Vercel project transfer](https://vercel.com/docs/projects/transferring-projects) and [database transfer](https://supabase.com/docs/guides/platform/project-transfer) procedures as needed. Check target membership, payment requirements and integration support before initiating any transfer. Reconnect integrations separately and update the scope in the setup tool after a verified change.
3. Verify that the incoming maintainer can deploy privately, roll back, receive a test message and administer a test record. Confirm member sessions, public links and previously hidden records behave as expected.
4. Revoke outgoing access and old sessions, then rotate SMTP and role credentials with corresponding configuration updates. Preserve the authentication secret until a tested rotation procedure exists. Record the date, deployment ID and outcome outside the public repository.

## Sign-in and role changes

Two-step sign-in is optional for every role. We recommend it for anyone with management access. In **My TMM → Settings**, confirm setup with an authenticator code and save the recovery codes offline. Turning it off requires the current password and an authenticator code. Changing this setting ends other sessions and triggers a security notice.

Management requires a verified password session or an authenticator sign-in. Email-only and recovery sessions cannot manage activities, approve claims or access finances. A session lasts at most 24 hours. An owner must sign in after appointment and can act throughout that session. The database checks the appointment and session again for each self-approval. Reapply `members/network-owner.sql` as the schema owner when updating an existing installation.

## Coordination reminders

In **My TMM → Coordination → Reminders**, a coordinator can set the next follow-up, assign a current coordinator, and optionally record a separate deadline. Mark dates from unconfirmed calls as provisional. An item stays on the team overview from its follow-up date in Brussels until someone reschedules or completes it. Reopen a completed item to continue tracking it. Reassign work after a coordinator leaves.

Only coordinators can read or update reminders. Changes use a revision check and are recorded in the audit log. No messages are sent. Calendar downloads copy the title and follow-up date to a personal calendar and do not sync later edits. Keep credentials, applicant data and sensitive financial details out of reminders.

Apply the reminder table and runtime grants before deploying the matching web service. Include reminders in encrypted backups. Restoring an older snapshot starts with an empty reminder list.

## Review inbox and handoffs

Use **Coordination → Inbox** for member requests, proposed sessions, community posts and service records. The network owner also reviews profile claims here. A request waiting for a reply is kept separate from actionable work. Registration notices are listed under **Activities**. Follow-up dates are under **Reminders**.

For a member request, **Manage follow-up** assigns a coordinator and saves a short team note. Omit sensitive information. The note stays within the team and the assignment does not change permissions. A stale revision must be reloaded before saving. Existing profile claims use their dedicated question and reply process.

Approve or decline activity proposals and open-call applications after review. Members see their decisions under **Activities**. These decisions send no email, publish no session and grant no organizer permissions. Previous requests closed without a decision stay closed. Use **People** for invitations, guest records and eligibility changes. Use **Recent changes** for the audit log.

Install the request review table before releasing the web service. Apply only SELECT, INSERT and UPDATE to the web role for this table. Older encrypted snapshots restore with an empty review table.

### Planning and private updates

Install `workspace.sql` after `request-review.sql` before releasing the portal. The web role needs SELECT, INSERT and UPDATE on `plan_session` and `member_notice`. Both tables are included in encrypted snapshots. Earlier snapshots restore with both tables empty. Leave the tables in place during an application rollback.

Use **Assigned to me**, **Unassigned** and **Waiting for a reply** to narrow the inbox. Profile claims stay with the owner. Service records are grouped by event. Check each recipient, role and contribution separately before choosing **Offer certificate**. For corrections, open **Review record**.

**Notifications** is private to the account that held the profile at delivery. Updates appear when the member opens a page in My TMM. No background polling or additional email is required. Existing email preferences and the separate registration notice list still apply.

## Mailing list

Use My TMM → Coordination → Mailing list for new announcements. Keep Google Groups for the historical archive. The import is a one-time transfer. Do not send through both systems or reimport the original roster over later opt-outs.

- The member directory and subscriptions are independent. People & access combines matching profiles and subscriptions. The existing member roster has a one-time default linked to the active membership term. An independent subscription survives leaving. New applicants can opt in on their application. Approval respects later changes including opt-outs.
- Subscribers can opt in or out. Existing digest subscriptions keep their original delivery setting. People without accounts can use a private link valid for 30 minutes. Settings links to the same controls. A sign-in email change leaves the old address’s preference in place.
- Full coordinators can search under People & access → All subscribers and unsubscribe an address on request. Application review alone grants no mailing list access. Only the network owner can schedule or cancel announcements.
- Choose individuals by name, address or institution, or select subscribed members, mailing-list-only addresses or the entire list. Write email in People & access starts with one recipient selected. Changing the search keeps checked recipients. Changing the selection clears the preview.
- Save draft keeps unfinished text, recipient choices and files private to the author. Reopening a draft checks selected recipients against current subscriptions. Sending removes the draft. A stale browser cannot overwrite a newer draft.
- Attach up to three plain PDFs totalling 2.7 MB. Check that the documents can be shared. File checks are not a malware scan. Recipients receive copies directly, without a public URL. Drafts and queued files live in PostgreSQL and encrypted backups. History shows filenames. Each announcement with attachments travels separately during the daily digest run.
- Send now starts delivery on confirmation. Schedule send uses local date, time and time zone. The server rejects ambiguous or missing clock times. Preview the text, attachments and actual recipient list, then confirm delivery. Changing the audience or message requires a fresh preview. New subscribers do not receive earlier announcements. A preference change skips pending deliveries. Cancellation cannot recall messages already handed off for delivery.
- After deploying the production endpoint, install `scripts/members/mail-cron.sql` as the database operator on Supabase. Each minute the job checks for due non-digest recipients. It calls the production endpoint with a single-use ticket only when work is due. Keep the 210-attempt threshold aligned with the optional mail allowance. To disable these calls use `SELECT cron.unschedule('tmm-mail')`. The daily fallback continues. Never enable the production job on a local restore.
- The daily run at 06:20 UTC processes account and activity mail first, then announcements. Each SMTP message has one recipient. The shared optional mail allowance may defer delivery to a later run. A digest covers queued announcements for one address. Check the history for outstanding deliveries. SMTP acceptance does not confirm inbox placement. Check the provider before handling unconfirmed attempts manually.
- Restore leaves all addresses opted out, cancels announcements and drops delivery jobs and confirmation links. Reconcile all changes and opt-outs before resuming mail.
