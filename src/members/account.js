import { findProfile, confirmProfile, pendingProfile } from './profile-claims.js'
import { attendanceHelp } from './attendance.js'
import roles from '../../members/roles.json'
import { activities, callFor } from '../../members/open-call.mjs'
import { minPasswordLength, maxNewPasswordLength, newPasswordPattern } from '../../members/password-policy.mjs'
import {
  html,
  nothing,
  app,
  api,
  btn,
  act,
  form,
  fold,
  select,
  area,
  text,
  email,
  agree,
  heading,
  change,
  go,
  note,
  download,
} from './ui.js'

function password(key = 'password', label = 'Password', fresh = false) {
  function toggle(event) {
    const button = event.currentTarget
    const input = button.parentElement.querySelector('input')
    const visible = input.type === 'password'
    input.type = visible ? 'text' : 'password'
    button.textContent = visible ? 'Hide' : 'Show'
    button.setAttribute('aria-label', visible ? 'Hide password' : 'Show password')
  }
  const range = `${minPasswordLength}–${maxNewPasswordLength} characters`
  const validate = ({ target }) =>
    target.setCustomValidity(target.validity.patternMismatch ? `Use ${range} for your password.` : '')
  return html`<div class="secret-field" @input=${fresh ? validate : nothing}>
    ${text(key, fresh ? `${label} (${range})` : label, '', {
      type: 'password',
      min: fresh ? minPasswordLength : nothing,
      pattern: fresh ? newPasswordPattern.source : nothing,
      // Validate the full value instead of silently cutting off a pasted password.
      max: nothing,
      auto: fresh ? 'new-password' : 'current-password',
    })}
    <button type="button" class="link" aria-label="Show password" @click=${toggle}>Show</button>
  </div>`
}
const deliveryHelp = html`<p class="mail-help">Look for <strong>Your TMM verification code</strong> in your inbox or <strong>Junk or Spam</strong>. The code expires in 10 minutes. Enter it only here.</p>`
const otp = () =>
  text('otp', 'Eight-digit email code', '', {
    auto: 'one-time-code',
    pattern: '[0-9]{8}',
    max: 8,
    mode: 'numeric',
  })
const switchAuth = async (step, address) => {
  app.auth = { step, address }
  await go()
}
const signedIn = async () => {
  app.auth = null
  await go(app.invitation ? 'claim' : app.next || '')
  app.next = ''
}
const authenticatorCode = () => text('code', 'Six-digit authenticator code', '', {
  auto: 'one-time-code',
  mode: 'numeric',
  max: 6,
  pattern: '[0-9]{6}',
})
const challenge = (enrollment = false) => html`
  ${form(
    'Verify authenticator',
    authenticatorCode(),
    async (d) => {
      const result = await api('challenge', { ...d, recovery: false })
      app.enroll = null
      if (enrollment) {
        await go('settings')
        note(result.note)
      } else await signedIn()
    },
  )}
  ${
    !enrollment &&
    fold(
      'Use a recovery code',
      form('Use recovery code', text('code', 'One unused backup code'), async (d) => {
        await api('challenge', { ...d, recovery: true })
        await signedIn()
      }),
    )
  }
`
export function login() {
  const checkingClaim = app.next === 'claim/status'
  const registering = app.invitation || app.next === 'join' || app.next === 'attendance/create' || (app.next?.split('/')[0] === 'claim' && !checkingClaim)
  const { step = registering ? 'create' : 'login', address = '' } = app.auth || {}
  const choices = { login: 'Sign in', create: 'Create account', code: 'Email code', reset: 'Reset password' }
  const destination = app.next?.split('/')[0]
  const claiming = destination === 'claim' && step === 'create'
  const switchStep = (key) => switchAuth(key, document.querySelector('.welcome input[name=email]')?.value.trim() ?? address)
  const activityName = activities.find((a) => a.slug === app.next?.split('/')[1])?.name
  const guidance = {
    join: app.next === 'join/status' ? 'Sign in to check your membership application or reply to a question.' : 'Create your account, then apply for free membership. A coordinator will review your application before your profile appears in People.',
    organize: activityName && 'Sign in to help organize the ' + activityName + '.',
    interest: activityName && 'Sign in to get an email when registration opens for the ' + activityName + '.',
    board: html`Sign in to the members-only Community board to post a question or reply privately. <a href="/community/#board">How introductions work →</a>`,
    calendar: 'Sign in to see your personal calendar and manage your calendar subscription.',
    statement: 'Sign in to prepare your service record from your accepted certificates.',
    manage: 'Sign in with your password to manage an assigned session.',
    activities:
      app.next === 'activities/applications'
        ? 'Sign in to check your proposals and applications.'
        : app.next === 'activities/hosting'
        ? 'Sign in with your password to see the sessions you organize.'
        : app.next?.startsWith('activities/schedule')
        ? 'Sign in to submit a scheduled session for review.'
        : app.next === 'activities/propose'
        ? 'Sign in to propose an activity.'
        : 'Sign in to manage your registrations.',
    attendance: 'Collect your attendance certificate as a guest. Use the email you used for the event. You won’t join TMM or appear in People.',
    records: html`<span>Sign in to review your contributions and certificates.</span> <a href="/community/recognition/#inaugural">Attended the inaugural event?</a>`,
    claim: checkingClaim
      ? 'Sign in with the account you used to request your profile. You can read the decision or reply to a question here.'
      : 'Connect your existing profile with the email you use today.',
    profile: 'Sign in to review and edit your My TMM profile.',
  }
  const intent = Object.hasOwn(guidance, destination) ? guidance[destination] : ''
  let content
  if (step === 'totp') content = challenge()
  else if (step === 'set')
    content = form(
      'Save password',
      html`
      <p>Check ${address} for your code.</p>${deliveryHelp}
      ${otp()}${password('password', 'Choose a password', true)}
    `,
      async (d) => {
        const r = await api('setPassword', { ...d, email: address })
        await switchAuth('login', address)
        note(r.note)
      },
    )
  else if (step === 'enter')
    content = form(
      'Sign in with code',
      html`
      <p>Check ${address}. Coordinators, organizers and anyone with two-step sign-in must use a password.</p>${deliveryHelp}${otp()}
    `,
      async (d) => {
        await api('codeLogin', { ...d, email: address })
        await signedIn()
      },
    )
  else if (step === 'login')
    content = form('Sign in', html`${email('email', 'Sign-in email', address)}${password()}`, async (d) => {
      const result = await api('login', d)
      if (result.challenge) return switchAuth('totp', d.email)
      await signedIn()
    })
  else
    content = form(
      'Send verification code',
      html`
      <p>${step === 'code' ? 'For verified accounts without two-step sign-in. Coordinators and organizers use a password.' : step === 'reset' ? 'Set a new password with your verified email.' : 'Use an email you expect to keep. We’ll send you a code to set your password. After signing in, apply for free membership or connect an existing record.'}</p>
      ${email('email', 'Sign-in email', address)}
    `,
      async ({ email }) => {
        const r =
          step === 'code'
            ? await api('sendCode', { email })
            : await api('start', { email, create: step === 'create' })
        await switchAuth(step === 'code' ? 'enter' : 'set', email)
        note(r.note)
      },
    )
  return html`
    <div class="columns welcome">
      <div class="welcome-title">
        ${heading('My TMM', '', 'Theory, Model, Measurement')}
        <p class="lead">${intent || 'Your research profile, activities and contributions to the network.'}</p>
      </div>
      <section class="panel">
        <h2>${choices[step] || { totp: 'Second verification', set: 'Set your password', enter: 'Verify your address' }[step]}</h2>
        ${claiming && html`<p>Already have a My TMM account? ${btn('Sign in', () => switchStep('login'), 'link')}</p>`}
        ${destination === 'records' && step === 'login' && html`<p>New to My TMM? Choose <strong>Create account</strong> below. Use the email you gave the organizers or used to attend.</p>`}
        ${content}
        <div class="actions separated">${Object.entries(choices)
          .filter(([k]) => k !== step && !(claiming && k === 'login'))
          .map(([k, label]) => btn(label, () => switchStep(k), 'link'))}</div>
      </section>
      <div class="welcome-help">
        <div class="aside">
          <h2>Already in the directory?</h2>
          <p>${app.invitation ? 'Your invitation is ready. Sign in or create an account with the address that received it.' : 'Use an email you can access. We’ll show any matching event record after sign-in. If your email has changed, search for your name and request a profile claim.'}</p>
          <p>Guests can receive <a href="/community/recognition/">badges and certificates</a> without joining TMM.</p>
        </div>
        <div class="actions">${destination !== 'attendance' && html`<a href="#attendance">Get an attendance certificate →</a>`}
          <a href="/community/">How TMM works →</a>
          <a href="/people/">Explore the public directory →</a>
          <a href="#privacy" target="_blank" rel="noopener">How My TMM uses your data ↗</a></div>
      </div>
    </div>`
}
const rules = html`I agree to respectful academic exchange. I will share only material I have permission to share, protect other members’ details and avoid unsolicited advertising. <a href="#privacy" target="_blank" rel="noopener">Read about data and visibility ↗</a>`
function joinForm(me) {
  const a=app.state.application
  if(a?.revision){
    const ref={ticket:a.ticket,revision:a.revision}
    return html`<section class="panel">
      <h2>${a.status==='clarification'?'More information needed':'Application under review'}</h2>
      ${a.addressChanged && html`<p>Your sign-in address has changed. Withdraw and reapply to confirm your new address.</p>`}
      ${me && me.name !== a.name && html`<p>Your certificate name differs from this application. Withdraw and reapply with your connected name, or contact the team for a correction.</p>`}
      <p>${a.name} · ${a.group} · ${a.institution}</p><p>${a.interests}</p>
      ${a.question && html`<p><strong>Question from the coordinating team</strong><br>${a.question}</p>`}
      ${a.answer && html`<p>Your reply · ${a.answer}</p>`}
      ${!a.addressChanged && (a.status==='clarification' ? form('Send reply',area('answer','Your reply','',1000),d=>change('replyMembership',{...ref,...d}))
        : html`<p>We’ll email you when a coordinator responds. Your profile won’t appear in People until approved.</p>`)}
      ${a.announcements && !a.addressChanged && html`<p>You’ve asked to receive TMM announcements after approval. <a href="#mailing">Manage this preference</a></p>`}
      ${act('Withdraw application','withdrawMembership',ref,'link','Withdraw your application? You can apply again.')}
    </section>`
  }
  return html`${a?.status==='declined' && html`<p>Your last application was declined. You can apply again or <a href="/contact/">contact us</a>.</p>`}
    ${form('Apply for membership',html`
      <p>A coordinator will review your application. We’ll email you the decision or ask for more information in My TMM.</p>
      ${me ? html`<p>Apply as ${me.name}. Your records will stay connected.</p>` : text('name','Full name','',{max:120})}
      ${text('institution','Institution or organization',me?.institution,{hint:'University, employer or Independent'})}
      ${text('group','Department or field',me?.profile.group,{max:160})}
      ${area('interests','Research interests',me?.profile.interests,360)}
      ${fold('Website and ORCID (optional)',html`${text('website','Website',me?.profile.website,{type:'url',max:400,optional:true,hint:'https://'})}
        ${text('orcid','ORCID',me?.profile.orcid,{optional:true,hint:'0000-0000-0000-000X',max:19})}`)}
      <p>Once approved, these details will be public in <a href="/people/">People</a>. Your sign-in email and certificates stay private unless you share them.</p>
      ${me && html`<p>Your saved profile details, including any public contact email and photo, will also be public.</p>`}
      ${app.state.subscribed
        ? html`<p>You already receive TMM announcements. <a href="#mailing">Manage subscription</a></p>`
        : html`<label class="agree"><input type="checkbox" name="announcements">
          <span>Email me TMM announcements if my membership is approved (optional). I can unsubscribe at any time.</span></label>`}
      ${agree(rules)}`,d=>change('join',{...d,name:me?.name??d.name,announcements:!!d.announcements}))}`
}
export async function connect() {
  if (app.state.me) {
    return html`<section>
      ${heading('Join TMM', 'Membership is free. Join to register for sessions, use the Community board or organize an activity. You can keep your certificates without joining.')}
      ${joinForm(app.state.me)}
    </section>`
  }
  const [route, selected] = location.hash.slice(1).split('/')
  const checkingClaim = route === 'claim' && selected === 'status'
  const manual = route === 'claim' && selected && !checkingClaim
  const requested = app.state.requests.some(r => r.kind === 'profile claim' && !r.resolved_at)
  const found = app.invitation || requested || checkingClaim || selected === 'search' ? null : (await api('eventMatch')).match
  if (app.invitation || (found && (!manual || found.person === selected))) {
    const row = found || await api('previewInvite', { code: app.invitation })
    return html`${heading('Connect your record', 'Check the name and affiliation before confirming.')}
      <section class="panel"><h2>${row.name}</h2><p>${[row.institution, row.status === 'guest' ? 'Guest' : 'Member'].filter(Boolean).join(' · ')}</p>
        ${found && html`<h3>${row.title}</h3>
          <p>15 October 2026 · ${row.roles.map((role) => roles[role]).join(' · ')}</p>
          <p>Your verified email matches our event records. Link the record to your account, then review each entry. If the details are correct, choose <strong>Accept certificate</strong> to download the PDF.</p>
          ${row.status === 'guest' && html`<p>You can collect your certificate as a guest. Joining TMM is optional.</p>`}`}
        <p>Past event programs remain unchanged. You control certificate sharing separately.</p>
        ${form(
          'Link to my account',
          html`${row.status === 'member' ? html`<p>This member profile is public in People. Your sign-in email stays private.</p>` : html`<p>Linking a guest record does not create a public member profile.</p>`}${agree(rules)}`,
          async (data) => {
            if (found) await api('connectEvent', { match: found.id, ...data })
            else await api('claim', { code: app.invitation, ...data })
            app.invitation = ''
            await go('records')
          },
        )}
        ${btn(
          'This is not my record',
          () => {
            app.invitation = ''
            return go('claim/search')
          },
          'link',
        )}
      </section>`
  }
  if (route === 'attendance' && !requested)
    return html`${heading('Attendance certificate', 'No automatic match for this email. You can request a private review without joining TMM.')}
      ${attendanceHelp(true)}
      <p>Already listed in People? <a href="#claim/search">Connect your member profile →</a></p>`
  if (app.state.application?.revision) return html`${heading('TMM membership')}${joinForm()}<p><a href="#attendance">Get an attendance certificate as a guest →</a></p>`
  const { people, pending, previous } = await api('claimOptions')
  if (pending) return pendingProfile(pending)
  const person = manual && people.find((p) => p.id === selected)
  if (person) return confirmProfile(person, rules)
  return html`${heading('Welcome to TMM', 'Your email is verified. Connect your existing profile or join for the first time.')}
    ${manual && selected !== 'search' && html`<p class="aside">This entry is unavailable. Search again or request help in Settings.</p>`}
    ${['declined','closed'].includes(previous) && html`<p class="aside">Your last claim was ${previous}. No profile was connected to this account. <a href="#settings">Ask for help or appeal</a> if this seems incorrect.</p>`}
    ${location.hash === '#records' && html`<p class="aside">No automatic match for this email. You can request a review below without joining TMM. If you already have another account, sign in with it first.</p>`}
    <p>Only here for a certificate? <a href="#attendance">Get an attendance certificate as a guest →</a></p>
    <div class="columns">
      ${findProfile(people)}
      <section class="panel"><h2>New to the network?</h2><p>Membership is free. Announcement emails are optional.</p>${joinForm()}</section>
    </div>
    ${attendanceHelp()}`
}
const saveExport = async () => {
  const result = await api('export')
  const url = URL.createObjectURL(new Blob([JSON.stringify(result, null, 2)], { type: 'application/json' }))
  download('my-tmm.json', url)
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}
function twoStepSettings() {
  const { enrolled, recovery } = app.state
  if (app.enroll && !enrolled)
    return html`<section class="panel two-step">
      <h3>Set up two-step sign-in</h3>
      <p>Scan the QR code in your authenticator app or enter the key manually.</p>
      <img alt="Authenticator setup QR code" src=${app.enroll.image} />
      <p>Manual key</p><code>${app.enroll.key}</code>
      <h3>Save these recovery codes</h3>
      <p>Keep them somewhere private. Each works once. They won’t be shown again.</p>
      <pre>${app.enroll.backupCodes.join('\n')}</pre>
      <p>Enter a code from your app to finish. Two-step sign-in stays off until you do.</p>
      ${challenge(true)}
      ${btn('Cancel setup', async () => {
        app.enroll = null
        await go()
      }, 'link')}
    </section>`
  return html`<h3>Two-step sign-in · ${enrolled ? 'On' : 'Off'}</h3>
    ${recovery
      ? html`<p>You used a recovery code. Sign in with your authenticator to change security settings or manage activities. If you have lost access, request account recovery below.</p>`
      : enrolled
        ? html`<p>Sign in with your password and a six-digit code from your app.</p>
          ${fold('Turn off two-step sign-in', form(
              'Confirm and turn off',
              html`<p>Your password alone will allow sign-in. Your recovery codes will stop working and other sessions will end.</p>
                ${password('password', 'My TMM password')}${authenticatorCode()}`,
              (d) => change('disableTwoFactor', d, 'settings'),
              'danger',
            ))}`
        : html`<p>Optional. A code from your authenticator app protects your account if someone learns your password.</p>
          ${fold('Set up two-step sign-in', form(
            'Generate setup key',
            html`<p>Enter your current password. You’ll need an authenticator app for the next step.</p>
              ${password('password', 'My TMM password')}`,
            async (d) => {
              app.enroll = await api('enroll', d)
              await go()
            },
          ))}`}
  `
}

export function settings() {
  const { me, email: address, requests } = app.state
  return html`${heading('Account & privacy', address)}
    <p><a href="#privacy">How My TMM uses your data →</a></p>
    <div class="columns">
      <section>
        <h2>Sign-in and recovery</h2>
        ${twoStepSettings()}
        ${fold(
          'Change your password',
          form(
            'Save and sign out everywhere',
            html`
          ${password('currentPassword', 'Current password')}${password('newPassword', 'New password', true)}
        `,
            (d) => change('changePassword', d),
          ),
        )}
        ${fold(
          'Change your sign-in email',
          html`
          <p>Check both addresses. Your profile and service history will stay connected.</p>${deliveryHelp}
          ${btn('Send code to current address', async () => note((await api('currentCode')).note))}
          ${form('Send code to new address', html`${otp()}${email('newEmail', 'New address')}`, async (d) => {
            const result = await api('newCode', d)
            app.newAddress = d.newEmail
            await go()
            note(result.note)
          })}
          ${app.newAddress && form('Confirm address and sign out', html`<p>Code sent to ${app.newAddress}</p>${otp()}`, (d) => change('changeAddress', { ...d, newEmail: app.newAddress }))}
        `,
        )}
        ${act('Sign out on all devices', 'logoutAll')}
        ${app.state.managementLogin && (app.state.staff || app.state.mailSender || app.state.organizer) && html`<h2>Email signature</h2>
          <a href="#signature">Set up or edit your signature →</a>`}
        <h2>Membership and data</h2>
        <p><a href="#mailing">Manage mailing list →</a> Subscribe or unsubscribe from TMM announcements. This is separate from membership and activity notifications.</p>
        ${
          ['member', 'guest'].includes(me?.status) &&
          html`<p>Optional email updates for registered events, changes to issued certificates and introductions are ${me.updates ? 'on' : 'off'}. New roles appear in My TMM without email. Verification codes, security notices and profile claim emails are separate.</p>
          <div class="actions">${act(me.updates ? 'Turn off updates' : 'Email me about updates', 'updates', { enabled: !me.updates })}</div>`
        }
        ${btn('Download my data (JSON)', saveExport)}
        ${
          me?.status === 'member'
            ? fold(
                'Leave TMM',
                form(
                  'End membership',
                  html`
          <p>This hides your profile and records, closes your calls, cancels future registrations and ends organizer access. Arrange a handover first. You can still sign in for your certificates.</p>
          ${text('confirm', 'Type LEAVE to confirm')}`,
                  (d) => change('leave', d, 'records'),
                  'danger',
                ),
              )
            : me && me.status !== 'suspended' && fold('Join TMM', joinForm(me))
        }
        ${
          (!me || ['left', 'guest'].includes(me.status)) &&
          fold(
            'Close account',
            form(
              'Close and sign out',
              html`
          <p>Save your certificates and data first. Closure removes your login and hides shared records. Historical records are reviewed separately on a deletion request.</p>
          ${text('confirm', 'Type CLOSE to confirm')}`,
              (d) => change('close', d),
              'danger',
            ),
          )
        }
      </section>
      <section>
        <h2>Requests and corrections</h2>
        ${!me && html`<p><a href="#claim">Find your profile or check a pending claim →</a></p>`}
        <p>Ask for a correction or deletion, report a concern or appeal a decision. A coordinator reviews each request privately. Never submit passwords or codes.</p>
        ${form(
          'Send for review',
          html`
          ${select('kind', 'Request type', { correction: 'Correct a record', claim: 'Help finding a profile', deletion: 'Request erasure', report: 'Report a concern', appeal: 'Appeal a decision', recovery: 'Recover access' })}
          ${area('detail', 'How can we help?')}`,
          (d) => change('help', d),
        )}
        ${requests.map(
          (r) =>
            html`<p class="row">${dateLabel(r)} · ${r.kind} · ${
              r.claim_status ? html`${r.claim_status} ${!r.resolved_at && html`<a href="#claim">View request</a>`}` : r.idea_title || callFor(r)
                ? html`${r.idea_title || callFor(r).name} · ${r.resolved_at ? 'Closed' : html`<a href="#activities/applications">Manage response</a>`}`
                : r.resolved_at
                  ? 'Reviewed'
                  : 'Pending review'
            }</p>`,
        )}
        <p><a href="/contact/">Contact the coordinating team</a></p>
      </section>
    </div>`
}
const dateLabel = (row) => new Date(row.created_at).toLocaleDateString('en-GB')
export function privacy() {
  const local = app.state.local
  return html`<article>
    ${heading('Your data at TMM', 'What others can see and how to change it')}
    ${local && html`<p class="aside">Local trial. Use a disposable address and password. Codes appear in the terminal. Anyone with access to that terminal can see local messages. A persistent pilot keeps data and backups on this computer.</p>`}
    <h2>Account and directory</h2>
    <p>To claim a public profile with another email, select it after signing in. The network owner checks your identity and verified address before connecting it. We email your verified sign-in address when your request is approved, declined or needs more information. Questions and replies stay in My TMM and are removed from the request when it closes. You can withdraw a pending claim at any time.</p>
    <p>The <a href="#mailing">mailing list</a> stores the email address, delivery preference, source and time of the last change. The team can see active subscriptions. We retain opt-outs to prevent accidental resubscription. Existing members were included by default. Leaving TMM ends that automatic subscription. Independent subscriptions stay with their email address. You can unsubscribe from any announcement.</p>
    <p>Signing in, joining TMM and subscribing to the mailing list are separate choices. We use your sign-in address to verify access, send account messages and handle requests. Your sign-in address stays out of the directory unless you add it as a contact address.</p>
    <p>A coordinator reviews your application, including your verified email and profile details. We email you when a decision or question is ready. Approval creates a public listing in People. Anyone can see your name, affiliation, photo and other profile details you provide. A My TMM account alone does not create a listing. Guests can collect attendance certificates without joining. Published event programs and news are separate.</p>
    <p>Selected works and your notes have the same audience as your profile. When you choose <strong>Import from DOI</strong>, TMM sends the DOI to Crossref to retrieve publication details. We don’t send your profile or email. You can also add a work manually.</p>
    <h2>Activities and collaboration</h2>
    <p>Optional calendar subscriptions share confirmed session titles and times with the calendar provider and anyone who has the link. Revoke the link in My calendar. Copies already imported may remain.</p>
    <p>Only the coordinating team reviews activity ideas, volunteer applications and registration notice requests. You can withdraw a pending response under <a href="#activities/applications">Activities → Applications &amp; proposals</a>. A notice request covers one activity and is separate from the mailing list.</p>
    <p>The team managing your activity can see your name, affiliation, registration and attendance. It can send session messages in Notifications. With email updates enabled, you also receive an individual copy. This does not subscribe you to announcements or share your address with organizers. Coordinators review proposals, organizer applications, reports and requests. They can see the sign-in address linked to a request. Approved activity descriptions are public.</p>
    <p>Only members can read published board posts. When you request an introduction, the author sees your name and message. Only after acceptance can you see each other's supplied contact addresses. Never put private information in a post.</p>
    <h2>Recognition and verification</h2>
    <p>For the inaugural event, TMM compares your verified email with a private, keyed fingerprint of the address in the organizer or attendance records. Unclaimed matches expire after 180 days. Guest names are encrypted until connection. A match does not join you to the network, publish a certificate or subscribe you to emails.</p>
    <p>Invited guests may accept recognition without joining. An accepted record starts private. A public certificate shows your name, affiliation, role and activity separately from your profile. Anyone holding a temporary link can view that one record until expiry or withdrawal.</p>
    <p>Use Certificates to end sharing and request a correction. Withdrawing access prevents new checks. People may still hold copies of files, meeting links or addresses they saved earlier.</p>
    ${
      !local &&
      html`<h2>Where your information goes</h2>
      <p>Vercel runs the site. We store accounts, password hashes, profiles and records in a Supabase PostgreSQL database in Frankfurt. Our email service, Brevo, processes the delivery address and message. A message may show a Brevo sender address. TMM never asks you to send a password or verification code by email.</p>
      <p>Sign-in cookies expire within 24 hours. Verification codes expire after 10 minutes and unused invitations after 48 hours. Daily maintenance removes expired sign-in data and unclaimed, unverified accounts more than seven days old. These time limits apply to TMM’s database. Email providers and recipients may keep their own copies.</p>`
    }
    <h2>Account controls</h2>
    <p>Notifications are private to your account. We store the type of update, the related record and when the update was created and read. Closing your account removes these notifications. Email preferences are separate.</p>
    <p>Settings lets you download your data, change sign-in details, opt out of optional email, request help, leave TMM or close your account. Closing an account removes the login. Historical credits, case records and the administrative log can remain for review. Request deletion separately in Settings. Backups can contain earlier versions.</p>
    <p>To recover access or discuss a record, ${local ? 'use the test request form in Settings.' : html`<a href="/contact/">contact the coordinating team</a>.`} Never send a password, verification code or recovery key.</p>
    <p><a href=${app.state.email ? '#settings' : '/my-tmm/'}>${app.state.email ? 'Account settings' : 'Return to My TMM'} →</a></p>
  </article>`
}
