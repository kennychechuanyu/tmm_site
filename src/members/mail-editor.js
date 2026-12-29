import { Schema } from 'prosemirror-model'
import { EditorState, TextSelection } from 'prosemirror-state'
import { EditorView } from 'prosemirror-view'
import { baseKeymap, setBlockType, splitBlockAs, toggleMark } from 'prosemirror-commands'
import { history, undo, redo } from 'prosemirror-history'
import { keymap } from 'prosemirror-keymap'
import { ref } from 'lit-html/directives/ref.js'
import { html, render, nothing } from './ui.js'
import { colors, fromText, linkUrl, visibleText } from '../../members/message-format.mjs'
import 'prosemirror-view/style/prosemirror.css'
import './mail-editor.css'

const mark = (tag, other, style) => ({
  toDOM: () => [tag, 0],
  parseDOM: [{ tag }, { tag: other }, style],
})
const schema = new Schema({
  nodes: {
    doc: { content: 'paragraph+' },
    paragraph: {
      attrs: { kind: { default: 'p' } },
      content: 'text*',
      group: 'block',
      toDOM: (node) => ['div', { 'data-kind': node.attrs.kind }, 0],
      parseDOM: [
        ...['p', 'bullet', 'number', 'heading'].map((kind) => ({
          tag: 'div[data-kind="' + kind + '"]',
          attrs: { kind },
        })),
        { tag: 'li', getAttrs: (el) => ({ kind: el.parentElement?.tagName === 'OL' ? 'number' : 'bullet' }) },
        { tag: 'h1,h2,h3,h4,h5,h6', attrs: { kind: 'heading' } },
        { tag: 'p' },
        { tag: 'div' },
      ],
    },
    text: { group: 'inline' },
  },
  marks: {
    link: {
      attrs: { href: {} },
      inclusive: false,
      toDOM: (m) => ['a', { href: m.attrs.href, rel: 'noopener noreferrer' }, 0],
      parseDOM: [
        {
          tag: 'a[href]',
          getAttrs: (el) => {
            const href = linkUrl(el.getAttribute('href'))
            return href ? { href } : false
          },
        },
      ],
    },
    bold: mark('strong', 'b', {
      style: 'font-weight',
      getAttrs: (value) => (/^(bold(er)?|[5-9]00)$/.test(value) ? {} : false),
    }),
    italic: mark('em', 'i', { style: 'font-style=italic' }),
    underline: { toDOM: () => ['u', 0], parseDOM: [{ tag: 'u' }, { style: 'text-decoration=underline' }] },
    strike: mark('s', 'del', { style: 'text-decoration=line-through' }),
    color: {
      attrs: { name: {} },
      toDOM: (m) => ['span', { 'data-ink': m.attrs.name, style: 'color:' + colors[m.attrs.name] }, 0],
      parseDOM: [
        {
          tag: 'span[data-ink]',
          getAttrs: (el) => (Object.hasOwn(colors, el.dataset.ink) ? { name: el.dataset.ink } : false),
        },
      ],
    },
  },
})

function documentFor(lines) {
  return schema.node(
    'doc',
    null,
    lines.map(({ kind, runs }) =>
      schema.node(
        'paragraph',
        { kind },
        runs.map((r) => {
          const marks = ['bold', 'italic', 'underline', 'strike']
            .filter((k) => r[k])
            .map((k) => schema.mark(k))
          if (r.color) marks.push(schema.mark('color', { name: r.color }))
          if (linkUrl(r.href)) marks.push(schema.mark('link', { href: linkUrl(r.href) }))
          return schema.text(r.text, marks)
        }),
      ),
    ),
  )
}
function linesOf(doc) {
  const lines = []
  doc.forEach((block) => {
    const runs = []
    block.forEach((node) => {
      const run = { text: node.text }
      for (const mark of node.marks) {
        if (mark.type.name === 'color') run.color = mark.attrs.name
        else if (mark.type.name === 'link') run.href = mark.attrs.href
        else run[mark.type.name] = true
      }
      runs.push(run)
    })
    lines.push({ kind: block.attrs.kind, runs })
  })
  return lines
}

const isList = (kind) => kind === 'bullet' || kind === 'number'
function enter(state, dispatch) {
  const parent = state.selection.$from.parent,
    kind = parent.attrs.kind
  if (isList(kind) && !parent.content.size)
    return setBlockType(schema.nodes.paragraph, { kind: 'p' })(state, dispatch)
  return splitBlockAs(() => ({ type: schema.nodes.paragraph, attrs: { kind: isList(kind) ? kind : 'p' } }))(
    state,
    dispatch,
  )
}
function changeMark(view, type, attrs) {
  const {
    tr,
    selection: { from, to, empty },
  } = view.state
  if (empty) attrs ? tr.addStoredMark(type.create(attrs)) : tr.removeStoredMark(type)
  else attrs ? tr.addMark(from, to, type.create(attrs)) : tr.removeMark(from, to, type)
  view.dispatch(tr)
  view.focus()
}

const paths = {
  Undo: 'M8 5 3 10l5 5M3 10h10a7 7 0 0 1 7 7v2',
  Redo: 'M16 5l5 5-5 5m5-5H11a7 7 0 0 0-7 7v2',
  'Bulleted list': 'M4 6h.5M4 12h.5M4 18h.5M9 6h12M9 12h12M9 18h12',
  'Numbered list': 'M3 5l1-1v6M3 14c2-3 5 0 0 5h3M10 6h11M10 12h11M10 18h11',
  'Insert link': 'M9 15l6-6m-4-2 2-2a4.25 4.25 0 0 1 6 6l-2 2m-4 4-2 2a4.25 4.25 0 0 1-6-6l2-2',
  'Clear formatting': 'M5 5h15m-7 0-5 14m7-5 6 6m-6 0 6-6',
}
const icon = (label) =>
  html`<svg
    aria-hidden="true"
    viewBox="0 0 24 24"
    width="20"
    height="20"
    fill="none"
    stroke="currentColor"
    stroke-width="1.85"
    stroke-linecap="round"
    stroke-linejoin="round"
  >
    <path d=${paths[label]} />
  </svg>`

export function editor(name, label, initial, max, onEdit) {
  let view, toolbar, panel, count
  const lines = () => linesOf(view.state.doc)
  const run = (command) => {
    command(view.state, view.dispatch, view)
    view.focus()
  }

  function linkPanel() {
    const {
      selection: { from, to, $from, $to },
      doc,
    } = view.state
    let start = from,
      end = to
    const type = schema.marks.link
    const mark = type.isInSet($from.marks()) || type.isInSet($from.nodeAfter?.marks || [])
    if (!$from.sameParent($to)) {
      render(html`<span role="alert">Select words within a single line to add a link.</span>`, panel)
      return true
    }
    if (mark && start === end) {
      // Expand the caret to the full link, even when some words are bold.
      while (start > $from.start() && mark.isInSet(doc.resolve(start).nodeBefore?.marks || [])) start--
      while (end < $from.end() && mark.isInSet(doc.resolve(end).nodeAfter?.marks || [])) end++
    }
    const original = doc.textBetween(start, end)
    const close = () => {
      render(nothing, panel)
      view.focus()
    }
    const apply = (remove) => {
      const address = panel.querySelector('[data-address]'),
        caption = panel.querySelector('[data-label]')
      const href = linkUrl(address.value.trim())
      if (!href && !remove) {
        address.setAttribute('aria-invalid', 'true')
        panel.querySelector('[role=alert]').textContent =
          'Enter a complete https:// address without spaces or sign-in details.'
        address.focus()
        return
      }
      const text = caption.value.trim() ? caption.value : href
      const tr = view.state.tr
      if (!remove && text !== original) {
        tr.insertText(text, start, end)
        end = start + text.length
      }
      if (remove) tr.removeMark(start, end, type)
      else tr.addMark(start, end, type.create({ href }))
      tr.setSelection(TextSelection.create(tr.doc, end)).removeStoredMark(type)
      view.dispatch(tr)
      close()
    }
    render(
      html`<div
        class="mail-link-fields"
        @keydown=${(event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            close()
          }
          if (event.key === 'Enter' && event.target.tagName === 'INPUT') {
            event.preventDefault()
            apply(false)
          }
        }}
      >
        <label
          >Link text<input data-label .value=${original} maxlength=${max} placeholder="Use the address"
        /></label>
        <label
          >Web address<input
            type="text"
            inputmode="url"
            autocomplete="off"
            data-address
            .value=${mark?.attrs.href || ''}
            placeholder="https://"
            maxlength="1024"
        /></label>
        <span role="alert"></span>
        <div class="actions">
          <button type="button" class="line" @click=${() => apply(false)}>Apply link</button>
          ${mark && html`<button type="button" class="link" @click=${() => apply(true)}>Remove link</button>`}
          <button type="button" class="link" @click=${close}>Cancel</button>
        </div>
      </div>`,
      panel,
    )
    panel.querySelector(original ? '[data-address]' : '[data-label]').focus()
    return true
  }

  function draw() {
    const { state } = view,
      {
        selection: { from, to, empty, $from },
      } = state
    const marks = state.storedMarks || $from.marks()
    const active = (key) =>
      empty ? !!schema.marks[key].isInSet(marks) : state.doc.rangeHasMark(from, to, schema.marks[key])
    const current = empty ? marks : state.doc.nodeAt(from)?.marks || []
    const color = schema.marks.color.isInSet(current)?.attrs.name || ''
    const kind = $from.parent.attrs.kind
    const block = (k) => run(setBlockType(schema.nodes.paragraph, { kind: k === kind ? 'p' : k }))
    const tool = (label, click, pressed, content = icon(label), disabled = false) =>
      html`<button
        type="button"
        aria-label=${label}
        title=${label}
        ?disabled=${disabled}
        aria-pressed=${pressed === undefined ? nothing : String(pressed)}
        @mousedown=${(e) => e.preventDefault()}
        @click=${click}
      >
        ${content}
      </button>`
    const clear = () => {
      const tr = state.tr
      if (empty) tr.setStoredMarks([])
      else tr.removeMark(from, to)
      tr.setBlockType(from, to, schema.nodes.paragraph, { kind: 'p' })
      view.dispatch(tr)
      view.focus()
    }
    render(
      html`<div class="mail-tools" role="group" aria-label=${label + ' formatting'}>
        <span>
          ${tool('Undo', () => run(undo), undefined, icon('Undo'), !undo(state))}
          ${tool('Redo', () => run(redo), undefined, icon('Redo'), !redo(state))}
        </span>
        <span>
          ${tool('Heading', () => block('heading'), kind === 'heading', html`<b>H</b>`)}
          ${tool('Bold', () => run(toggleMark(schema.marks.bold)), active('bold'), html`<b>B</b>`)}
          ${tool('Italic', () => run(toggleMark(schema.marks.italic)), active('italic'), html`<i>I</i>`)}
          ${tool('Underline', () => run(toggleMark(schema.marks.underline)), active('underline'), html`<u>U</u>`)}
          ${tool('Strikethrough', () => run(toggleMark(schema.marks.strike)), active('strike'), html`<s>S</s>`)}
        </span>
        <span>
          <select
            aria-label="Text color"
            title="Text color"
            style=${'color:' + (colors[color] || colors.Ink)}
            @change=${(e) => changeMark(view, schema.marks.color, e.target.value ? { name: e.target.value } : null)}
          >
            <option value="" .selected=${!color}>Color</option>
            ${Object.keys(colors).map((k) => html`<option value=${k} style=${'color:' + colors[k]} .selected=${color === k}>${k}</option>`)}
          </select>
          ${tool('Insert link', linkPanel, active('link'))}
        </span>
        <span>
          ${tool('Bulleted list', () => block('bullet'), kind === 'bullet')}
          ${tool('Numbered list', () => block('number'), kind === 'number')}
          ${tool('Clear formatting', clear)}
        </span>
      </div>`,
      toolbar,
    )
    const n = visibleText(lines()).length
    count.textContent = n + ' / ' + max
    count.classList.toggle('over-limit', n > max)
  }
  function mount(el) {
    if (!el) {
      view?.destroy()
      return
    }
    const root = el.closest('.mail-editor')
    toolbar = root.querySelector('[data-toolbar]')
    panel = root.querySelector('[data-link-panel]')
    count = root.querySelector('[data-count]')
    const bindings = {
      'Mod-b': toggleMark(schema.marks.bold),
      'Mod-i': toggleMark(schema.marks.italic),
      'Mod-u': toggleMark(schema.marks.underline),
      'Mod-k': linkPanel,
      'Mod-z': undo,
      'Mod-Shift-z': redo,
      'Mod-y': redo,
      Enter: enter,
      'Shift-Enter': enter,
    }
    view = new EditorView(el, {
      state: EditorState.create({
        doc: documentFor(initial || fromText()),
        plugins: [history(), keymap(bindings), keymap(baseKeymap)],
      }),
      attributes: {
        name,
        role: 'textbox',
        'aria-label': label,
        'aria-multiline': 'true',
        spellcheck: 'true',
      },
      dispatchTransaction(tr) {
        view.updateState(view.state.apply(tr))
        if (tr.docChanged || tr.selectionSet) render(nothing, panel)
        draw()
        if (tr.docChanged) onEdit()
      },
    })
    draw()
  }
  return {
    field: html`<div class="mail-editor" data-field=${name}>
      <div class="mail-label"><strong>${label}</strong><small data-count></small></div>
      <div class="mail-border">
        <div data-toolbar></div>
        <div data-link-panel></div>
        <div class="mail-copy" ${ref(mount)}></div>
      </div>
    </div>`,
    lines,
    read() {
      if (panel.querySelector('input')) throw Error('Apply or cancel the link before continuing.')
      const data = lines()
      if (visibleText(data).length > max) throw Error(label + ' must be ' + max + ' characters or fewer.')
      const signature = name === 'signoff'
      if (
        data.length > (signature ? 24 : 300) ||
        data.some((l) => l.runs.length > 300) ||
        data.reduce((n, l) => n + l.runs.length, 0) > (signature ? 80 : 450) ||
        new TextEncoder().encode(JSON.stringify(data)).length > (signature ? 6000 : 32000)
      )
        throw Error(
          'Too many lines or styles in the ' +
            label.toLowerCase() +
            '. Shorten it or select the text and choose Clear formatting.',
        )
      return data
    },
    replace(data) {
      const tr = view.state.tr
      view.dispatch(tr.replaceWith(0, tr.doc.content.size, documentFor(data).content))
      view.focus()
    },
  }
}
