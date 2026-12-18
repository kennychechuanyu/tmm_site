import { ref } from 'lit-html/directives/ref.js'
import { openToOptions } from '../../members/profile-options.mjs'
import { selectedWorks, workEditor } from './works.js'
import {
  html,
  app,
  api,
  btn,
  form,
  area,
  text,
  email,
  heading,
  go,
  note,
  render,
  external,
} from './ui.js'

export function profileReminder(connectedHeading = false) {
  const { profileGuide, me } = app.state
  if (!profileGuide || me?.status !== 'member' || app.reviewLater) return null
  const linked = profileGuide === 'linked'
  const title = linked ? 'Your profile is connected' : profileGuide === 'new' ? 'Welcome to TMM' : 'Review your profile'
  const later = async () => {
    app.reviewLater = true
    await go(connectedHeading ? 'overview' : undefined)
    note('You can finish this later under Profile.')
  }
  return html`<section class="profile-reminder">
    ${!connectedHeading && html`<h2>${title}</h2>`}
    <p>${linked
      ? 'Check the details already listed in People and update anything that has changed. Your contributions and certificates are still linked to your account.'
      : 'Help others find you in People. Check your name and add your affiliation, department or field, and research interests.'}</p>
    <div class="actions"><a class="primary" href="#profile">Review my profile</a>
      ${btn('Do this later', later, 'link')}</div>
  </section>`
}

// Preview, profile and People search use the same wording and omit blank fields.
export function profileFields(p) {
  const choices = Object.entries(openToOptions)
    .filter(([key]) => p.openTo?.includes(key))
    .map(([, label]) => label)
  return [
    ['Research interests', p.interests],
    ['Open to', [...choices, p.looking?.trim()].filter(Boolean).join(' · ')],
    ['Time zone', p.timezone?.replaceAll('_', ' ')],
  ].filter(([, value]) => value)
}

export const profileDetails = ({ name, institution, photo, profile: p }) => html`
  <article class="profile-view">
    ${
      photo &&
      html`<div><img class="portrait" src=${photo} alt=${name} />
      ${p.credit && html`<small>${p.creditUrl ? external(p.creditUrl, p.credit) : p.credit}</small>`}</div>`
    }
    <div>${app.directory ? html`<h1>${name}</h1>` : html`<h2>${name}</h2>`}<p class="lead">${[...new Set([p.position, p.group, institution].filter(Boolean))].join(' · ')}</p>
      <p class="prose-text">${p.bio}</p>
      ${profileFields(p).map(([label, value]) => html`<p><b>${label}</b> · ${value}</p>`)}
      <div class="actions">
        ${external(p.website, 'Website')}${external(p.website2, 'Other work')}${p.links?.map((l) => external(l.url, l.label))}
        ${p.orcid && external('https://orcid.org/' + encodeURIComponent(p.orcid), 'ORCID')}
        ${p.contact && html`<a href=${'mailto:' + encodeURIComponent(p.contact)}>${p.contact}</a>`}
      </div>
    </div>
  </article>
  ${selectedWorks(p.works)}`

export const audiences = { public: 'Everyone on the web', members: 'Signed-in members', private: 'Only me' }
function timeZoneSelect(value = '') {
  const zones = document.querySelector('#member-frame').dataset.timeZones.split(' ')
  const groups = new Map()
  for (const zone of zones) {
    const region = zone.split('/')[0]
    if (!groups.has(region)) groups.set(region, [])
    groups.get(region).push(zone)
  }
  const option = (zone) =>
    html`<option value=${zone} ?selected=${zone === value}>${zone.replaceAll('_', ' ')}</option>`
  return html`<label><span>Time zone (optional)</span>
    <select name="timezone">
      <option value="" ?selected=${!value}>Not displayed</option>
      ${option('UTC')}
      ${value && value !== 'UTC' && !zones.includes(value) && option(value)}
      ${[...groups].map(([region, names]) => html`<optgroup label=${region}>${names.map(option)}</optgroup>`)}
    </select>
  </label>`
}
const orcidPattern = '[0-9]{4}-[0-9]{4}-[0-9]{4}-[0-9]{3}[0-9X]'
function validOrcid(id) {
  const digits = id.replaceAll('-', '')
  const sum = [...digits.slice(0, 15)].reduce((acc, d) => (acc + Number(d)) * 2, 0)
  return '0123456789X'[(12 - (sum % 11)) % 11] === digits[15]
}
async function readPhoto(input) {
  const file = input.files[0]
  if (!file) return
  if (file.size > 580000 || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type))
    throw Error('Choose a JPEG, PNG or WebP of 580 KB or less.')
  return new Promise((ok, fail) => {
    const reader = new FileReader()
    reader.onload = () => ok(reader.result)
    reader.onerror = () => fail(Error('Unable to read this photo.'))
    reader.readAsDataURL(file)
  })
}
export async function profile() {
  const me = app.state.me,
    p = me.profile
  const { records } = await api('records')
  const shared = records.filter((r) => r.visible).length
  const linked = records.filter((r) => r.link_expires).length
  const optional = (key, label, max = 360, type = 'text') =>
    text(key, label, p[key], { optional: true, max, type })
  const useIndependent = () => {
    const field = document.querySelector('.profile-edit input[name=institution]')
    field.value = 'Independent'
    field.dispatchEvent(new Event('input', { bubbles: true }))
    field.focus()
  }
  const selectedInterests = () =>
    Array.from(document.querySelectorAll('.profile-edit .open-to input:checked'), (el) => el.value)
  const selection = workEditor(p.works, () => {
    app.dirty = true
    refresh()
  })
  let image,
    pending = false,
    revision = 0
  const preview = (person) => {
    return html`
      <div class="eyebrow">People preview</div>
      ${profileDetails(person)}
      <div class="privacy-foot">
        <h3>Certificate visibility</h3>
        <p>${shared} public · ${linked} with a review link. Certificates and event programs have separate visibility.</p>
        <a href="#records">Manage certificates →</a>
      </div>`
  }
  const refresh = () => {
    const editor = document.querySelector('.profile-edit form')
    if (!editor) return
    const { name, institution, portrait, ...profile } = Object.fromEntries(new FormData(editor))
    const result = { ...p, ...profile, openTo: selectedInterests(), works: selection.works }
    if (image !== undefined) delete result.credit
    render(
      preview({
        name,
        institution,
        profile: result,
        photo: image === undefined ? me.photo : image,
      }),
      document.querySelector('.live-preview'),
    )
    const status = editor.querySelector('[data-draft]')
    status.textContent = pending ? 'Reading photograph…' : app.dirty ? 'Unsaved changes' : ''
    editor.querySelector('[data-independent]').hidden = !!institution.trim()
    editor.querySelector('[data-remove-photo]').hidden = !(image === undefined ? me.photo : image)
  }
  const update = (e) => {
    const el = e.target
    if (el.name === 'portrait') return
    if (el.required && el.name)
      el.setCustomValidity(el.value.trim() ? '' : 'Please fill in this field before saving your profile.')
    if (el.name === 'name' && /[<>]/.test(el.value))
      el.setCustomValidity('Enter your name without angle brackets.')
    if (el.name === 'orcid')
      el.setCustomValidity(
        !el.value || validOrcid(el.value) ? '' : 'Check the ORCID iD, including its final digit.',
      )
    if (el.type === 'url')
      el.setCustomValidity(
        !el.value || /^https?:\/\//i.test(el.value) ? '' : 'Use a link starting with https:// or http://.',
      )
    app.dirty = true
    refresh()
  }
  const choosePhoto = async (e) => {
    const input = e.target,
      current = ++revision
    if (!input.files.length) return
    pending = true
    refresh()
    try {
      const next = await readPhoto(input)
      if (!input.isConnected || revision !== current) return
      image = next
      app.dirty = true
      note()
    } catch (error) {
      input.value = ''
      note(error.message, true)
    } finally {
      if (input.isConnected && revision === current) {
        pending = false
        refresh()
      }
    }
  }
  const remove = () => {
    revision++
    image = ''
    pending = false
    document.querySelector('.profile-edit input[type=file]').value = ''
    app.dirty = true
    refresh()
  }
  const save = async ({ name, institution, portrait, ...profile }) => {
    if (pending) throw Error('Wait for your photograph to load.')
    selection.validate()
    if (
      profile.contact !== p.contact && profile.contact &&
      !confirm(
        'Publish your profile' +
          (profile.contact ? ' and ' + profile.contact : '') +
          ' to everyone on the web?',
      )
    )
      return
    await api('saveProfile', {
      person: me.id,
      version: me.profile_version,
      image,
      name,
      institution,
      profile: { ...profile, openTo: selectedInterests(), works: selection.works },
    })
    app.dirty = false
    await go()
    note('Profile saved.')
  }
  const reviewing = app.state.profileGuide
  const publicListing = me.visibility === 'public'
  return html`${heading('My profile', html`${publicListing
    ? 'Anyone can see the details you save in People.'
    : 'Your current directory visibility stays the same.'} Your sign-in email stays private.`)}
    <div class="profile-grid">
      <section class="profile-edit" @input=${update}>
        ${form(
          'Save profile',
          html`
          <div class="save-bar"><span data-draft aria-live="polite"></span><button type="submit" class="primary">Save profile</button></div>
          <h2>Required details</h2>
          <p>${reviewing === 'linked'
            ? 'Check all four fields and fill in any gaps. Choose Save profile to confirm, even if nothing has changed.'
            : 'Fill in all four fields to save your profile. You can add the other details later.'}</p>
          ${text('name', 'Full name', me.name, { max: 120 })}
          ${text('institution', 'Institution or organization', me.institution, { hint: 'University, employer or Independent' })}
          <div class="field-help" data-independent>No affiliation? ${btn('Use “Independent”', useIndependent, 'link')}</div>
          ${text('group', html`Department, team or field
            <small>Use your department or research group, or give your team or professional field, such as clinical practice or data science.</small>`, p.group, { max: 160 })}
          ${text('interests', html`Research interests
            <small>List topics you study, use in your work or want to explore, such as decision making, psychometrics or assessment in schools.</small>`, p.interests, { max: 360 })}
          <h2>Recommended</h2>
          <p>A photo and a short introduction help others get to know you. Both are optional.</p>
          <label>Portrait <small>JPEG, PNG or WebP up to 580 KB</small>
            <input type="file" name="portrait" accept="image/png,image/jpeg,image/webp" @change=${choosePhoto} />
          </label>
          <div data-remove-photo>${btn('Remove portrait', remove, 'link')}</div>
          ${area('bio', html`About my work
            <small>In two or three sentences, describe your work or a question you’d like to explore with others.</small>`, p.bio, 2400, true)}
          <h2>Work & collaboration <small>(optional)</small></h2>
          ${optional('position', 'Position or role', 120)}
          <fieldset class="open-to">
            <legend>Open to <span>(optional)</span></legend>
            ${Object.entries(openToOptions).map(([key, label]) => html`
              <label class="agree">
                <input type="checkbox" value=${key} .checked=${!!p.openTo?.includes(key)} />
                <span>${label}</span>
              </label>`)}
            <details ?open=${!!p.looking}>
              <summary>Add your own</summary>
              ${text('looking', 'Other ways to work together', p.looking, {
                optional: true, max: 360, hint: 'e.g. Comparing models of decision making',
              })}
            </details>
          </fieldset>
          ${timeZoneSelect(p.timezone)}
          ${selection.view}
          <h2>Links & contact <small>(optional)</small></h2>
          ${text('orcid', 'ORCID iD', p.orcid, { optional: true, max: 19, pattern: orcidPattern, hint: '0000-0000-0000-0000' })}
          ${optional('website', 'Personal website', 400, 'url')}${optional('website2', 'Additional link', 400, 'url')}
          ${email('contact', 'Public contact email (optional)', p.contact, true)}
        `,
          save,
        )}
      </section>
      <section class="live-preview" aria-label="Directory preview" ${ref((el) => {
        if (el)
          queueMicrotask(() => {
            if (el.isConnected) refresh()
          })
      })}></section>
    </div>`
}
