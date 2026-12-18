import { ref } from 'lit-html/directives/ref.js'
import { repeat } from 'lit-html/directives/repeat.js'
import { doiFrom, maxWorks, workKey, workLink } from '../../members/work-links.mjs'
import { api, external, html, render } from './ui.js'

function reference(work) {
  const url = workLink(work.url)
  const text = work.reference.trim()
  const parts = text.split(/(\*[^*\n]+\*)/g)
  return html`${parts.map((part, i) => i % 2 ? html`<i>${part.slice(1, -1)}</i>` : part)}${url && !text.endsWith(url) ? html` ${external(url, url)}` : ''}`
}

async function copy(event, link) {
  const article = event.currentTarget.closest('article')
  const status = article.querySelector('[role=status]')
  const citation = article.querySelector('.work-reference')
  const plain = link || citation.textContent
  try {
    if (!link && window.ClipboardItem && navigator.clipboard.write) {
      // Only copy the reference made from text nodes, italics and a validated link.
      const clean = citation.cloneNode(true)
      const comments = document.createTreeWalker(clean, NodeFilter.SHOW_COMMENT)
      const markers = []
      while (comments.nextNode()) markers.push(comments.currentNode)
      for (const marker of markers) marker.remove()
      const item = new ClipboardItem({
        'text/plain': new Blob([plain], { type: 'text/plain' }),
        'text/html': new Blob([clean.innerHTML], { type: 'text/html' }),
      })
      await navigator.clipboard.write([item]).catch(() => navigator.clipboard.writeText(plain))
    } else await navigator.clipboard.writeText(plain)
    status.textContent = link ? 'Link copied' : 'APA reference copied'
  } catch {
    const target = link ? article.querySelector('.work-address') : citation
    if (link) {
      target.hidden = false
      target.textContent = link
    } else article.querySelector('details').open = true
    const range = document.createRange()
    range.selectNodeContents(target)
    const selection = window.getSelection()
    selection.removeAllRanges()
    selection.addRange(range)
    status.textContent = 'Text selected. Use Copy on your device.'
  }
}

export function selectedWorks(works) {
  if (!works?.length) return null
  return html`<section class="selected-works">
    <h2>Selected works</h2>
    ${works.map((work) => {
      const url = workLink(work.url)
      return html`<article>
        ${work.source && html`<p class="work-source">${work.source}</p>`}
        <h3>${url ? external(url, work.title) : work.title || 'Untitled work'}</h3>
        ${work.note && html`<p class="prose-text">${work.note}</p>`}
        <div class="work-tools">
          ${work.reference && html`<button type="button" class="link" @click=${(e) => copy(e)}>Copy APA</button>`}
          ${url && html`<button type="button" class="link" @click=${(e) => copy(e, url)}>Copy link</button>`}
          <small role="status"></small>
        </div>
        <div class="work-address" hidden></div>
        <details><summary>View APA 7 reference</summary><p class="work-reference">${reference(work)}</p></details>
      </article>`
    })}
  </section>`
}

const blank = () => ({ title: '', source: '', url: '', reference: '', note: '' })

export function workEditor(initial = [], changed) {
  const works = initial.map((work) => ({ ...work }))
  let root
  let busy = false
  let error = ''
  let doi = ''
  const doiField = () => root.querySelector('[data-work=doi]')
  const redraw = () => render(content(), root)
  function edit() {
    error = ''
    redraw()
    changed()
  }
  function changeOrder(from, to) {
    works.splice(to, 0, works.splice(from, 1)[0])
    edit()
    root.querySelectorAll('summary')[to].focus()
  }
  function add(work) {
    doi = ''
    works.push(work)
    edit()
    const row = root.querySelectorAll('details')[works.length - 1]
    row.open = true
    row.querySelector('textarea').focus()
  }
  function manual() {
    if (busy || works.length >= maxWorks) return
    const work = blank()
    work.url = workLink(doi)
    add(work)
  }
  async function lookup() {
    if (busy || works.length >= maxWorks) return
    const id = doiFrom(doi)
    if (!id) error = 'Paste a DOI such as 10.1037/ppm0000185, or add the work manually.'
    else if (works.some((w) => workKey(w.url) === workKey(id))) error = 'This work is already in your selection.'
    else {
      busy = true
      error = ''
      redraw()
      try {
        const { work } = await api('lookupWork', { doi: id })
        if (!root.isConnected) return
        if (works.some((w) => workKey(w.url) === workKey(id))) throw Error('This work is already in your selection.')
        busy = false
        add(work)
        return
      } catch (reason) {
        error = reason.message
      } finally {
        busy = false
      }
    }
    if (root.isConnected) redraw()
  }
  const row = (work, i) => {
    const update = (key) => (e) => {
      work[key] = e.target.value
      redraw()
    }
    return html`<div class="work-entry"><details>
      <summary>${label(work, i)}</summary>
      <label>Title<textarea required rows="2" maxlength="500" .value=${work.title} @input=${update('title')}></textarea></label>
      <label>Year and source (optional)<input maxlength="300" placeholder="2026 · Theory & Psychology"
        .value=${work.source} @input=${update('source')} /></label>
      <label>DOI or public HTTPS link<input required maxlength="600" data-work="url"
        .value=${work.url} @input=${update('url')} /></label>
      <label>Why I chose this work (optional)<textarea rows="2" maxlength="280"
        placeholder="What might other members find useful or worth discussing?"
        .value=${work.note} @input=${update('note')}></textarea></label>
      <label>APA 7 reference<textarea required rows="5" maxlength="3000"
        .value=${work.reference} @input=${update('reference')}></textarea></label>
      <small>Check author names, dates and capitalization, especially proper names. Use *italics* for the journal and volume. The link is added automatically.</small>
      <p class="work-reference">${reference(work)}</p>
      <div class="work-tools">
        <button type="button" class="link" @click=${() => {
          if (work.title && !confirm('Remove this work from your profile?')) return
          works.splice(i, 1)
          edit()
          doiField()?.focus()
        }}>Remove work</button>
      </div>
    </details>
    <div class="work-tools">
        ${i > 0 && html`<button type="button" class="link" @click=${() => changeOrder(i, i - 1)}>Move up</button>`}
        ${i + 1 < works.length && html`<button type="button" class="link" @click=${() => changeOrder(i, i + 1)}>Move down</button>`}
    </div></div>`
  }
  const label = (work, index) => (index + 1) + '. ' + (work.title.trim() || 'New work')
  const content = () => html`
    <h2>Selected works <small>(optional)</small></h2>
    <p>Choose up to three of your own works. Anyone who can see your profile can open these works and copy their APA references.</p>
    ${repeat(works, (work) => work, row)}
    ${works.length < maxWorks ? html`
      <label>DOI or DOI link<input data-work="doi" maxlength="600" .value=${doi} ?disabled=${busy}
        placeholder="10.… or https://doi.org/…" @input=${(e) => { doi = e.target.value }}
        @keydown=${(e) => {
          if (e.key === 'Enter' && !e.isComposing) {
            e.preventDefault()
            lookup()
          }
        }} /></label>
      <div class="work-tools">
        <button type="button" class="line" ?disabled=${busy} @click=${lookup}>${busy ? 'Looking up DOI…' : 'Import from DOI'}</button>
        <button type="button" class="link" ?disabled=${busy} @click=${manual}>Add manually</button>
      </div>
      <small>Import sends the DOI to Crossref. Review the reference, then choose Save profile.</small>
    ` : html`<small>Three works selected. Remove a work to add another.</small>`}
    <p role="status">${error}</p>`
  return {
    works,
    view: html`<div class="work-editor" ${ref((el) => {
      if (el) {
        root = el
        redraw()
      }
    })}></div>`,
    validate() {
      if (busy) throw Error('Wait for the DOI lookup to finish.')
      if (doi.trim()) {
        doiField().focus()
        throw Error('Import the DOI, add it manually or clear the DOI field before saving.')
      }
      const seen = new Set()
      works.forEach((work, index) => {
        const row = root.querySelectorAll('.work-entry details')[index]
        if (!work.title.trim() || !work.reference.trim()) {
          row.open = true
          row.querySelectorAll('textarea[required]')[work.title.trim() ? 1 : 0].focus()
          throw Error('Include a title and an APA reference for each work.')
        }
        const key = workKey(work.url)
        if (!key || seen.has(key)) {
          row.open = true
          row.querySelector('[data-work=url]').focus()
          throw Error(key ? 'Each work should appear only once.' : 'Enter a DOI or a public https:// link.')
        }
        seen.add(key)
      })
    },
  }
}
