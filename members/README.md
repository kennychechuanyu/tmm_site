# My TMM

A default local build has membership disabled. The hosted release uses both production switches. The portal uses the same Astro layout and a same-origin Node function backed by PostgreSQL. All account, profile and record requests go through `api/members.js`. No database or SMTP credentials belong in the static build.

## Public domains

Keep both production aliases on the same project so existing profile links, review links and printed QR codes continue to work. Each host requires its own sign-in. The original installation identifier in `members/domains.mjs` must stay fixed for existing encrypted keys, backups, database ownership checks and PDF signatures.

Deploy support for both hosts before changing DNS. Check HTTPS, the directory, verification and the anonymous portal on each host. Then set production `TMM_ORIGIN` to `https://tmmpsych.org` and rebuild to change canonical links, the sitemap, messages and new certificates. To roll back, restore the previous production origin and rebuild. Keep the same database and secrets. Change `TMM_FROM` to `contact@tmmpsych.org` only after verifying the mailbox and sending domain. Rebuild to publish the new contact address.

## Run locally

Use Node 22.23.4 or newer and a regular user account. Run from the project root.

```sh
npm ci
npx playwright install chromium
npm test
npm run members:dev
```

### Keep test progress

Run `npm run members:pilot` from this checkout. The pilot listens on `http://127.0.0.1:4329`. Open the invitation in the terminal and create a local account with `kenny@example.test`. Use the eight-digit code printed in the terminal, choose a disposable password of 6 to 15 characters, then sign in and confirm the profile. Accept the Lead Organizer and Moderator records separately. Opening a new invitation invalidates the previous one. After the profile has been connected, the next launch prints the sign-in page.

On macOS this uses a private folder at `~/Library/Application Support/TMM/Pilot`. Other supported Unix systems use `~/.local/share/TMM/Pilot`. Use synthetic data on a trusted, single-user computer. Mail and invitations appear in terminal history. Local HTTP cookies are scoped by host, so avoid other untrusted services on the same loopback host. Do not copy this cluster into a production database. The pilot uses its own keys and test roles and never reads production credentials.

| Terminal command | Result |
| --- | --- |
| `staff` | After Kenny connects the test record, grant coordination access and require another sign-in. |
| `reviewer` | Print a separate invitation for `reviewer@example.test`. Use a second browser profile to test independent review. |
| `staff reviewer` | Grant that second verified account access. It can review Kenny's proposals. |
| `remove` or `remove reviewer` | Remove the specified test coordinator and event permissions and end their sessions. |
| `backup` | Create a new encrypted snapshot. The pilot retains the seven newest automatically named snapshots, including hourly snapshots. |
| `check` | Take a snapshot, restore it in a temporary empty database, check privacy defaults and discard the copy. |
| `stop` | Save a snapshot, close the web server and database, then exit. Use this before closing the terminal. |

For a persistent recovery exercise, stop the pilot and run `npm run members:pilot -- --restore-copy "/absolute/path/to/file.tmm-backup"` with a snapshot from this pilot. It reads the original `local-keys.json` and creates a new sibling folder named `Recovered`. It refuses to overwrite an existing folder. Use `npm run members:pilot -- --recovered` to work in that copy. The normal command still opens the original. A failed restore can leave an incomplete folder. Keep it separate until inspected. After an interrupted database shutdown, check the running process and preserve a copy of the full private directory before attempting repairs. Do not delete a lock file to bypass startup checks.

The pilot keeps the key file next to the database for convenience. File permissions limit access, but a backup on the same device cannot protect against device loss. Store a spare copy of the keys and an encrypted snapshot separately if you need to keep work. A lost key cannot be recreated from an encrypted backup.

### Discard test progress

The `npm run members:dev` preview builds a separate `.members-dist/`, starts a temporary PostgreSQL cluster on loopback and serves the site at `http://127.0.0.1:4328`. Follow the invitation in the terminal. Use `kenny@example.test`, the code printed in the terminal and a disposable password. Review both roles and try the certificate controls. The database and mail capture are independent of any deployed environment. Ctrl+C discards the cluster. A forced OS shutdown can leave a private directory named `tmm-*` under the OS temporary directory. Inspect ownership and confirm the server is stopped before cleaning up a leftover test directory.

`npm test` builds the portal, then exercises the Node API, PostgreSQL and Chromium. Tests run on disposable databases. The local sample and test fixtures live outside the function's import tree. The preview never connects to SMTP. Avoid entering any real credentials.

## Membership and recognition

- Members can feature up to three works in their profile. Titles, notes, links and editable references are stored in the existing profile JSON and follow its audience. The list endpoint never returns works. Import from DOI sends only the DOI to Crossref after the membership check. Citation.js prepares an APA draft on the server. Review names, dates, title capitalization and publication details before saving. Manual entry and viewing saved references work without Crossref.

- A verified account can exist without a person. An invitation expires in 48 hours and requires the verified recipient address. For the inaugural event, a verified sign-in can also find a pre-approved match for the same address. Confirming the preview connects the record. A guest can collect a certificate without joining.
- Joining TMM or linking a member profile lists it publicly in People. A verified account alone creates no listing. Guests can use `/my-tmm/#attendance` to collect a certificate or request a private review. Links and public sharing for certificates are controlled separately.
- Two-step sign-in is optional in Settings. A verified password sign-in or an authenticator sign-in is required for coordination and assigned event work. Role and session validity are checked on each request.
- A coordinator reviews new proposals and assigns individual activities to members with verified accounts. Assignments expire within a year. A membership badge grants no administrative permissions. An organizer can see their event roster and record attendance or submit work for review. Organizers cannot draft their own records.
- Members can apply to organize an upcoming open activity. The coordination queue shows the application, affiliation and eligibility. A withdrawn application cannot be approved. Staff may separately assign eligible organizers. A confirmed registration permits retrieval of the current private HTTPS meeting link until the activity ends. Cancellations and waitlists do not. Access to an external meeting depends on its provider. Rotate copied links there. Calendar attachments include public activity data only. Reimport or update calendar entries after schedule changes.
- Registration and expressions of interest confer no credit. The inaugural attendance certificate confirms verified presence only. Service, completion and attendance are separate. Use the activity description to document criteria for reading groups and challenges. Confirm equivalent remote contributions before recording completion.
- People links inaugural role badges to the published programme using the original roster key. It never uses private offers to infer a role. When correcting an event, review the public programme and the related records separately.
- A coordinator other than the recipient checks the evidence and offers a record. The recipient can decline, request a correction, accept privately or later share an issued certificate. The [network owner](OPERATIONS.md#network-owner-and-handover) can also approve an existing draft of their own completed work after signing in following appointment. The audit log retains the approval. Only the live verification result shows whether a second approval was waived on shared records. A correction invalidates the old identifier and requires new acceptance.
- The public guide at `/community/` covers membership, the board, proposals, registration and recognition. See `/community/recognition/` for verification and sharing, and `/my-tmm/#records` for downloads.
- The original PDF is generated on the server for the recipient. TMM checks a SHA-256 digest of the bytes with the fixed-width metadata tag zeroed, using HMAC-SHA-256 bound to the current record and visibility. This check is specific to TMM. No PDF signature trusted by desktop readers is provisioned. The browser sends the digest and tag to the live verifier without uploading the file. The SVG, browser printouts and selected service statements are display copies.
- Verification requires a currently issued public record at `/verify/` or an active private link. Previous public links at `/my-tmm/#verify/ID` still work. A copied QR code can lead to a genuine record, so compare the subject and details and check the original file. After a visibility change, site origin change or TMM secret rotation, advise recipients to download a fresh PDF. A file check cannot establish the identity of the presenter. When a name cannot be typeset faithfully, share the live link instead.
- Only accepted records can appear on the printable academic service statement. Public certificates link to verification with a QR code. A private record can have one 1, 7 or 30 day review link. Anyone holding that link may forward it. The raw link is shown once. Replacing, ending, making public, correcting, revoking or hiding the record ends the link. The server checks its status on retrieval. Copies already seen or saved can persist.
- Profile edits include the portrait and a version number. After a conflict, copy the changes before reloading. The home privacy action hides the directory entry and ends public and temporary verification together. The sign-in screen and Settings link to `/my-tmm/#privacy`.
- Closing a profile to search, unsharing a certificate, ending membership and closing an account have different effects. Account closure removes login credentials. A deletion request is a separate, human-reviewed case. Review original activity pages, copies, public programme credit and applicable retention requirements before marking a case resolved.
- The board is visible to members. Calls are reviewed and expire after 30 days. An introduction exchanges the two addresses supplied for that purpose after acceptance. Reports go to the review queue. A block stops further exchanges on the board. Previously copied addresses remain outside TMM's control.

## Hosted setup

The [operations guide](OPERATIONS.md) covers the assisted Supabase setup, private operator keys, deployment checks and transfer. Choose an existing project carefully. The setup command keeps both public switches off. The commands below are also available individually for operators who manage the database directly.

## Deployment checklist

The following operations need an approved environment. They never run during the static build. Keep `PUBLIC_TMM_MEMBERS` and `TMM_ENABLED` off until cutover.

1. Choose a responsible coordinator and an independent reviewer. Agree on privacy wording, retention, access recovery, moderation, appeals, permitted hosting use and a spending ceiling. Confirm who will monitor backups and mail.
2. Use a dedicated database with a direct or session-mode PostgreSQL connection. Use a migration owner for setup and a separate, restricted runtime role. Keep `tmm` out of all exposed Data API schemas. No browser role should have schema access. Verify default privileges and remove any direct grants to anonymous or authenticated client roles. The application performs authorization in the Node function. It assumes the runtime connection is private.
3. Supply the values in `.env.example` through the server environment. `TMM_ORIGIN` is the canonical HTTPS origin without a trailing slash. Supply a PostgreSQL URL with an encoded password and no query options. The client verifies TLS and accepts a custom PEM CA via `TMM_DATABASE_CA`. Use an authenticated STARTTLS relay on port 587 and a verified sender. Set an independent `CRON_SECRET` of at least 43 random URL-safe characters. Apply the schema and runtime grants before using the scheduled endpoint. Set a random `TMM_SECRET` with at least 32 bytes of entropy, encoded as at least 43 characters. Preserve it in a separate secret backup. Replacing it can break authenticator decryption and invalidate invitations.
4. For maintenance, set `TMM_ADMIN_ORIGIN` to the same origin in a protected operator shell. Use the intended target credentials. The command line never reads a local `.env` automatically. Run `npm run members:admin -- migrate` on a fresh instance or a tested copy first. Better Auth manages the authentication tables. The migration applies `members/schema.sql` followed by `members/network-owner.sql`. Review future schema changes and rehearse a restore before applying them.
5. The optional one-time `npm run members:admin -- import` reads the public roster and programme, preserves existing listed names, and creates 28 **draft** roles. It never imports login emails, creates accounts or sends mail. Review the public roster before importing. A second run leaves existing profiles and records intact. Handle subsequent changes by stable person ID. The source mapping expects the October 2026 inaugural program. Organizing and moderating are independent roles. Discarding an unoffered draft keeps an audit trail without notifying the recipient.
6. Create an unprivileged login named `tmm_web` with a separate random password. Apply `npm run members:admin -- grants` as the schema owner. Use only the `tmm_web` connection string for the hosted function. It rejects a schema owner or a role allowed to create staff or rewrite audit entries. Reserve schema creation, migration, staff grants and roster import for the operator. Restrict staff-table access to read and removal for membership withdrawal, and reserve audit updates and deletion for an authorized maintenance role. Test that the function cannot add staff.
7. With the restricted runtime credentials, run `npm run members:admin -- check` in the protected shell. It checks the runtime role, required schema columns and the mail relay connection including authentication. It sends no message. Direct schema access by PUBLIC, anon or authenticated, extra role memberships and elevated database privileges prevent startup. Check actual delivery to an approved test address separately. Test a separate closed environment with synthetic data before exposing accounts. The hosted entry point requires the Vercel production environment, a matching host and origin, and the platform client IP header. Check TLS, cookies, function packaging including fonts, redirects, SMTP delivery, bounce handling, quotas, cache behavior and Pagefind. Keep preview deployments disconnected from production data. The two switches both need the value `1` for access. Rebuild the static pages after a change to the public switch.
8. For the first legacy coordinator, verify the original contact independently. In the protected operator shell, set `TMM_VERIFIED_PERSON` to the matching UUID and `TMM_INVITE_RECIPIENT` to that verified address. The command `npm run members:admin -- invite LEGACY_KEY` sends a real invitation. Remove those temporary values afterwards. After the person claims the profile, run `npm run members:admin -- staff-add PERSON_UUID`. This revokes existing sessions. Check the account and UUID independently before granting access. Follow the same procedure for a second coordinator.
9. Confirm that the legacy Community forms are absent from the enabled site. Retire obsolete form endpoints separately after reconciling outstanding applications. The Google Group remains independent.

## Operations

- The production schedule calls `/api/membership-daily` once a day. It checks a separate bearer secret, the canonical host, the runtime role and both activation flags. It performs expiry cleanup, retries profile claim emails and processes optional notifications. Run `npm run members:admin -- deliver` to handle a backlog. Queued messages expire after seven days and allow up to three attempts at least one hour apart. Delivery can repeat after an interrupted send. The scheduled job stops taking new items after 32 seconds. Monitor scheduled job failures and pending updates.
- A manual profile review queues an account notice in the claim detail and attempts delivery immediately after commit. This works before the applicant has a linked profile and is independent of optional updates. Each attempt rechecks the verified address against a keyed fingerprint and checks the current claim. Replies and subsequent decisions replace the previous notice. Data exports and recovery snapshots exclude delivery metadata.
- Required sign-in codes and invitations use synchronous mail. A rolling 24-hour limit defaults to 120 attempts. Claim notices and optional notifications can use at most the first 70% of the budget. Adjust `TMM_MAIL_LIMIT` below the actual provider allowance. The cap covers sends made through this application. It cannot constrain provider charges or unrelated senders.
- If the schedule is disabled, run `npm run members:admin -- cleanup` regularly to clear expired review and meeting links, close stale organizer applications and remove expired sessions, verification data, invitations, temporary rate counters, old queue entries and unverified accounts older than seven days without a linked person. Review retained requests, historic contributions, board content, introductions and audit records under the approved retention policy.
- Remove event access on the event dashboard. `npm run members:admin -- staff-remove PERSON_UUID` removes staff and event assignments and ends current sessions. Recovery-code sessions cannot administer the network. For lost access, suspend management rights and use independent identity checks before any operator-assisted recovery. Do not rely on a public biography or a newly supplied email address.
- Maintain full encrypted database backups outside the repository. Include all tables, indexes, constraints and sequences in the private schema. Test restoration to a separate database with outbound mail disabled. Revoke restored sessions and pending codes, reconcile deletion requests and revoked records since the snapshot, and repeat authorization tests before reopening.
- To pause service, disable the backend and serve a maintenance page for People and My TMM. Avoid reverting to a stale public roster after anyone has hidden or withdrawn a profile. Restore the last compatible application and database together, then check private visibility before opening access.
## Application snapshots

For a small installation, an operator can make an additional encrypted data snapshot. Run from a protected shell using the schema owner, the original origin and secret, and an independent `TMM_BACKUP_KEY`. Generate that key once from 32 random bytes encoded in base64url and put it in a separate secret store. Keep both the key and privileged connection details out of the web environment. Keep all backup files outside the checkout.

```sh
npm run members:admin -- backup "/secure/private/path/snapshot.tmm-backup"
npm run members:admin -- restore "/secure/private/path/snapshot.tmm-backup"
```

Run the second command only against a **separate, empty, migrated database** with the same schema and no web traffic. The snapshot uses a consistent, read-only transaction and AES-256-GCM. Files are created exclusively with owner-only permissions. Restore checks the authentication tag, origin, authentication secret, tables and column types before importing. A changed schema requires a matching release or a reviewed migration. The data must fit in memory. Keep independent database-level backups, especially as storage grows.

Sessions, invitations, pending verification codes, notification queues, meeting URLs and temporary review links are excluded. Restore resets profile and certificate visibility, optional mail subscriptions and delegated privileges. Login credentials, authenticators and earlier records remain. Before reconnecting any service, reconcile password changes, consumed recovery codes, closures, deletions, suspensions, board exchanges and revocations since the snapshot. Review staff independently, reapply database grants, replace meeting URLs and test sign-in and privacy settings. Keep the original database isolated for comparison until recovery has been verified.

## Finances

Open My TMM → Coordination → Finances. Active coordinators signed in with their approved method can read the ledger and download a private CSV. A public team listing or an event organizer role grants no access. The appointed owner can record transactions throughout the signed-in session. These actions have no banking integration.

Enter the payment date, gross amount and any VAT already included. Record personal advances separately from expenses paid out of TMM funds. A personal contribution is an expense with no repayment due. Use the original reference for each expense and a new payment reference for each actual reimbursement. Partial payments reduce the open amount. Net cash flow is recorded income less payments from TMM funds, calculated separately for each currency. It does not establish a bank balance.

Keep original documents in the internal TMM folder under `admin/finance/YYYY`. By default the website saves only the filename and SHA-256 digest. To share a PDF of up to 3 MB, select the attachment checkbox when recording a payment or choose **Attach PDF** on an existing entry. Check personal details before sharing. Only a file matching an existing digest can be added. Each entry can hold one PDF. Coordinators can view and download it, including after a correction. The CSV contains metadata only. Keep private details out of filenames and notes. Correct mistakes by voiding the erroneous entry with a reason and recording a replacement. Void linked reimbursements before voiding an advance. The private journal and attachments are included in encrypted backups. Each PDF is encrypted separately using a key derived from TMM_SECRET and the entry ID. Re-encrypt and verify attachments before rotating the application secret.

For an existing installation, apply `members/finance.sql` as the schema owner inside a transaction. Grant only SELECT and INSERT on `tmm.finance_entry` and `tmm.finance_receipt` to `tmm_web`. Check the role and run a recovery rehearsal before deployment.
