import { ref } from 'lit-html/directives/ref.js'
import { openToOptions } from '../../members/profile-options.mjs'
import { selectedWorks, workEditor } from './works.js'
import {
  html,
  app,
  api,
  btn,
  form,
  select,
  area,
  text,
  email,
  heading,
  change,
  go,
  note,
  render,
  external,
} from './ui.js'

// Preview, profile and People search use the same wording and omit blank fields.
export function profileFields(p) {
  const choices = Object.entries(openToOptions)
    .filter(([key]) => p.openTo?.includes(key))
    .map(([, label]) => label)
  return [
    ['Research interests', p.interests],
    ['Methods', p.methods],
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
export const audienceSelect = (value = 'public') =>
  select('visibility', 'Who can find this profile?', audiences, value)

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
const labels = { self: 'Me', members: 'Member', public: 'Visitor' }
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
  const selectedInterests = () =>
    Array.from(document.querySelectorAll('.profile-edit .open-to input:checked'), (el) => el.value)
  const selection = workEditor(p.works, () => {
    app.dirty = true
    refresh()
  })
  let audience = 'self',
    image,
    pending = false,
    revision = 0
  const preview = (person) => {
    const visible =
      audience === 'self' ||
      person.visibility === 'public' ||
      (person.visibility === 'members' && audience === 'members')
    return html`
      <div class="eyebrow">Preview as</div>
      <div class="switches" role="group" aria-label="Preview profile as">
        ${Object.entries(labels).map(
          ([value, label]) => html`<button type="button" aria-pressed=${audience === value}
          @click=${() => {
            audience = value
            refresh()
          }}>${label}</button>`,
        )}
      </div>
      <p class="scope" role="status">${audience === 'self' ? 'Directory visibility · ' + audiences[person.visibility] : visible ? 'This is how your directory entry will look.' : 'Your profile is hidden from this audience.'}</p>
      ${
        visible
          ? profileDetails(person)
          : html`<div class="hidden-profile"><span aria-hidden="true">TMM</span><h3>No directory entry</h3>
        <p>Your name, photo, research interests and contact details will not appear here.</p></div>`
      }
      <div class="privacy-foot">
        <h3>Certificate visibility</h3>
        <p>${shared} public · ${linked} with a review link. Certificates and event programmes have separate visibility.</p>
        <a href="#records">Manage certificates →</a>
      </div>`
  }
  const refresh = () => {
    const editor = document.querySelector('.profile-edit form')
    if (!editor) return
    const { name, institution, visibility, portrait, ...profile } = Object.fromEntries(new FormData(editor))
    const result = { ...p, ...profile, openTo: selectedInterests(), works: selection.works }
    if (image !== undefined) delete result.credit
    render(
      preview({
        name,
        institution,
        visibility,
        profile: result,
        photo: image === undefined ? me.photo : image,
      }),
      document.querySelector('.live-preview'),
    )
    const status = editor.querySelector('[data-draft]')
    status.textContent = pending ? 'Reading photograph…' : app.dirty ? 'Unsaved changes' : ''
  }
  const update = (e) => {
    const el = e.target
    if (el.name === 'portrait') return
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
  const save = async ({ name, institution, visibility, portrait, ...profile }) => {
    if (pending) throw Error('Wait for your photograph to load.')
    selection.validate()
    if (
      visibility === 'public' &&
      (me.visibility !== 'public' || (profile.contact !== p.contact && profile.contact)) &&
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
      visibility,
      profile: { ...profile, openTo: selectedInterests(), works: selection.works },
    })
    app.dirty = false
    await go()
    note('Profile saved.')
  }
  return html`${heading('My profile', 'Preview your directory entry before saving. Your sign-in email stays private.')}
    <div class="profile-grid">
      <section class="profile-edit" @input=${update}>
        ${form(
          'Save profile',
          html`
          <div class="save-bar"><span data-draft aria-live="polite"></span><button type="submit" class="primary">Save profile</button></div>
          ${audienceSelect(me.visibility)}
          <h2>Academic details</h2>
          ${text('name', 'Full name', me.name, { max: 120 })}
          ${text('institution', 'Institution', me.institution, { optional: true })}
          ${optional('position', 'Position', 120)}${optional('group', 'Department or research group', 160)}
          <label>Portrait · JPEG, PNG or WebP up to 580 KB
            <input type="file" name="portrait" accept="image/png,image/jpeg,image/webp" @change=${choosePhoto} />
          </label>
          ${btn('Remove portrait', remove, 'link')}
          <h2>Research & collaboration</h2>
          ${area('bio', 'About my research', p.bio, 2400, true)}
          ${optional('interests', 'Research interests')}${optional('methods', 'Methods I use')}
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
          <h2>Links & contact</h2>
          ${text('orcid', 'ORCID iD', p.orcid, { optional: true, max: 19, pattern: orcidPattern, hint: '0000-0000-0000-0000' })}
          ${optional('website', 'Personal website', 400, 'url')}${optional('website2', 'Additional link', 400, 'url')}
          ${email('contact', 'Contact email shown to your selected audience (optional)', p.contact, true)}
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
