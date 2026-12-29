import { ref } from 'lit-html/directives/ref.js'
import { repeat } from 'lit-html/directives/repeat.js'
import { maxProfileLinks, openToOptions } from '../../members/profile-options.mjs'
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

function linkLabel({ label, url }) {
  if (label) return label
  try {
    return new URL(url).hostname.replace(/^www\./i, '')
  } catch {
    return ''
  }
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
        ${external(p.website, 'Website')}${external(p.website2, 'Other work')}${p.links?.map((l) => external(l.url, linkLabel(l)))}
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
  if (file.size > 12_000_000 || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type))
    throw Error('Choose a JPEG, PNG or WebP of 12 MB or less.')
  const source = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => null)
  if (!source || source.width * source.height > 50_000_000) {
    source?.close()
    throw Error('Choose a readable photograph up to 50 megapixels.')
  }
  return source
}

function cropPhoto(source, controls) {
  const [zoom, x, y] = [...controls.querySelectorAll('input')].map((el) => Number(el.value) / 100)
  const size = Math.min(source.width, source.height) / zoom
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 512
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, 512, 512)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(source, (source.width - size) * x, (source.height - size) * y, size, size, 0, 0, 512, 512)
  const data = canvas.toDataURL('image/webp', 0.9)
  return data.startsWith('data:image/webp') ? data : canvas.toDataURL('image/jpeg', 0.9)
}

function linkEditor(p, changed) {
  const rows = (p.links || []).map((link) => ({ ...link }))
  if (p.website2) rows.unshift({ url: p.website2, label: 'Other work' })
  let root
  let edited = false
  const add = () => {
    if (rows.length >= maxProfileLinks) return
    rows.push({ url: '', label: '' })
    draw()
    root.querySelector('fieldset:last-of-type input').focus()
  }
  const remove = (index) => {
    const [row] = rows.splice(index, 1)
    draw()
    if (row.url || row.label) {
      edited = true
      changed()
    }
    const next = root.querySelectorAll('fieldset')[index]?.querySelector('input')
    const target = next || root.querySelector('[data-add-link]')
    target?.focus()
  }
  const row = (item, index) => html`<fieldset>
    <legend>Additional link ${index + 1}</legend>
    <label>URL<input type="url" maxlength="400" placeholder="https://…" .value=${item.url}
      ?required=${!!item.label.trim()} @input=${(e) => {
        item.url = e.target.value
        edited = true
      }} /></label>
    <label>Link name (optional)<input maxlength="80" placeholder="e.g. Google Scholar or OSF"
      .value=${item.label} @input=${(e) => {
        item.label = e.target.value
        edited = true
        e.target.closest('fieldset').querySelector('input[type=url]').required = !!item.label.trim()
      }} /></label>
    ${btn('Remove link', () => remove(index), 'link')}
  </fieldset>`
  function draw() {
    render(html`${repeat(rows, (item) => item, row)}
      ${rows.length < maxProfileLinks
        ? html`<button type="button" class="link" data-add-link @click=${add}>Add another link</button>`
        : rows.length === maxProfileLinks
          ? html`<small>You can share up to ${maxProfileLinks} additional links.</small>`
          : html`<small>Your existing links are saved. To change them, keep up to ${maxProfileLinks} links.</small>`}`, root)
  }
  return {
    view: html`<div class="profile-links" ${ref((el) => {
      if (el) {
        root = el
        draw()
      }
    })}></div>`,
    values() {
      // Older profiles may store one URL separately. Keep it intact until a link is edited.
      if (!edited) return { website2: p.website2 || '' }
      const links = rows
        .filter((item) => item.url.trim())
        .map(({ url, label }) => ({ url: url.trim(), label: label.trim() }))
      return { website2: '', links }
    },
  }
}

export async function profile(page) {
  const me = app.state.me,
    p = me.profile
  const { records } = page ?? await api('records')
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
  const changed = () => {
    app.dirty = true
    refresh()
  }
  const selection = workEditor(p.works, changed)
  const links = linkEditor(p, changed)
  let source, image,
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
    const result = { ...p, ...profile, ...links.values(), openTo: selectedInterests(), works: selection.works }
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
    const controls=editor.querySelector('[data-crop]')
    if(source) controls.querySelector('img').src=image
    editor.querySelector('[data-independent]').hidden = !!institution.trim()
    editor.querySelector('[data-remove-photo]').hidden = !(image === undefined ? me.photo : image)
  }
  const update = (e) => {
    const el = e.target
    if (el.name === 'portrait') return
    if(source && el.closest('[data-crop]')) image=cropPhoto(source,el.closest('[data-crop]'))
    if (el.required && el.name)
      el.setCustomValidity(el.value.trim() ? '' : 'Please fill in this field before saving your profile.')
    if (el.name === 'name' && /[<>]/.test(el.value))
      el.setCustomValidity('Enter your name without angle brackets.')
    if (el.name === 'orcid')
      el.setCustomValidity(
        !el.value || validOrcid(el.value) ? '' : 'Check the ORCID iD, including its final digit.',
      )
    if (el.type === 'url') {
      let message = ''
      if (el.value) {
        if (!/^https?:\/\//i.test(el.value) || !URL.canParse(el.value))
          message = 'Use a link starting with https:// or http://.'
        else {
          const url = new URL(el.value)
          if (url.username || url.password) message = 'Remove the username and password from this link.'
        }
      }
      el.setCustomValidity(message)
    }
    app.dirty = true
    refresh()
  }
  const choosePhoto = async (e) => {
    const input = e.target
    if (!input.files.length) return
    const current=++revision
    pending = true
    refresh()
    try {
      const next = await readPhoto(input)
      if (!input.isConnected || revision !== current) return next.close()
      const controls=input.form.querySelector('[data-crop]')
      for(const field of controls.querySelectorAll('input')) field.value=field.defaultValue
      image=cropPhoto(next,controls)
      source?.close()
      source=next
      controls.hidden=false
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
    source?.close()
    source=undefined
    document.querySelector('.profile-edit [data-crop]').hidden=true
    image = ''
    pending = false
    document.querySelector('.profile-edit input[type=file]').value = ''
    app.dirty = true
    refresh()
  }
  const save = async ({ name, institution, portrait, ...profile }) => {
    if (pending) throw Error('Wait for your photograph to load.')
    selection.validate()
    const additional = links.values()
    if (additional.links?.length > maxProfileLinks)
      throw Error(`Keep up to ${maxProfileLinks} additional links before saving these changes.`)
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
      profile: { ...profile, ...additional, openTo: selectedInterests(), works: selection.works },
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
    ${publicListing && html`<div class="actions">
      <a target="_blank" rel="noopener" href=${'/people/#person/'+me.id}>View public profile ↗</a>
      ${btn('Copy profile link',async()=>{
        await navigator.clipboard.writeText(location.origin+'/people/#person/'+me.id)
        note('Public profile link copied.')
      },'link')}
    </div>`}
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
          <label>Portrait <small>JPEG, PNG or WebP up to 12 MB. Only the cropped square is uploaded when you save.</small>
            <input type="file" name="portrait" accept="image/png,image/jpeg,image/webp" @change=${choosePhoto} />
          </label>
          <fieldset data-crop hidden>
            <legend>Adjust portrait</legend><img width="124" height="124" alt="Cropped portrait preview">
            <label>Zoom<input type="range" min="100" max="300" value="100"></label>
            <label>Horizontal position<input type="range" min="0" max="100" value="50"></label>
            <label>Vertical position<input type="range" min="0" max="100" value="50"></label>
          </fieldset>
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
          ${optional('website', 'Personal website', 400, 'url')}
          ${links.view}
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
