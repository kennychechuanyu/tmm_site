import { Cite } from '@citation-js/core'
import '@citation-js/plugin-csl'
import { decodeHTML } from 'entities'
import { MemberError } from './core.mjs'
import { siteOrigin } from './domains.mjs'
import { doiFrom, workLink } from './work-links.mjs'

const types = new Map([
  ['journal-article', 'article-journal'],
  ['proceedings-article', 'paper-conference'],
  ['book', 'book'],
  ['monograph', 'book'],
  ['book-chapter', 'chapter'],
  ['posted-content', 'article'],
  ['report', 'report'],
  ['dataset', 'dataset'],
  ['dissertation', 'thesis'],
])
const clean = (value) => {
  const part = Array.isArray(value) ? value[0] : value
  if (typeof part !== 'string' && typeof part !== 'number') return ''
  if (typeof part === 'string' && part.length > 2000) throw Error('Oversized publication field')
  return decodeHTML(String(part))
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function authors(list = []) {
  // APA 7 prints the first 19 and final author for groups of 21 or more.
  const entries = list.length > 21 ? [...list.slice(0, 20), list.at(-1)] : list
  return entries
    .map((a) => {
      const family = clean(a.family)
      return family
        ? { family, given: clean(a.given), suffix: clean(a.suffix) }
        : { literal: clean(a.name || a.literal) }
    })
    .filter((a) => a.family || a.literal)
}

// Only suggest sentence case for likely English title case. Keep the published
// title intact on the profile and let the author correct names in the reference.
function referenceTitle(title, language) {
  if (language && !/^en(?:-|$)/i.test(language)) return title
  const words = title.match(/\b[A-Za-z]{4,}\b/g) || []
  if (words.length < 3 || words.filter((w) => /^[A-Z][a-z]+$/.test(w)).length < words.length * 0.7)
    return title
  return title.replace(/\p{L}+/gu, (word, index) => {
    if (!/^[A-Z][a-z]+$/.test(word) || !index) return word
    const prefix = title.slice(0, index).trimEnd()
    return !/\p{L}/u.test(prefix) || /[:.!?—][“"‘']?$/u.test(prefix) ? word : word.toLowerCase()
  })
}

export function asWork(data, doi) {
  const type = types.get(data.type)
  const title = clean(data.title)
  const venue = clean(data['container-title'])
  const publisher = clean(data.publisher)
  const year = Number((data['published-print'] || data.issued || data.published)?.['date-parts']?.[0]?.[0])
  if (
    data.DOI?.toLowerCase() !== doi.toLowerCase() ||
    !type ||
    !title ||
    title.length > 500 ||
    !Number.isInteger(year) ||
    year < 1000
  )
    throw Error('Incomplete metadata')
  const item = {
    id: 'work',
    type,
    title: referenceTitle(title, data.language),
    author: authors(data.author),
    editor: authors(data.editor),
    issued: { 'date-parts': [[year]] },
    'container-title': venue,
    publisher,
    volume: clean(data.volume),
    issue: clean(data.issue),
    page: clean(data.page),
    edition: clean(data['edition-number']),
  }
  if (type === 'article-journal') {
    if (!venue) throw Error('Missing journal')
    const article = clean(data['article-number'])
    if (article && (!item.page || item.page === article)) {
      item.number = article
      delete item.page
    }
  }
  if (data.type === 'posted-content' && data.subtype === 'preprint') item.genre = 'Preprint'
  const markup = new Cite(item).format('bibliography', { style: 'apa', lang: 'en-US', format: 'html' })
  // Keep the editable reference as text. No external markup is rendered in a profile.
  const reference = decodeHTML(markup.replace(/<\/?i>/gi, '*').replace(/<[^>]*>/g, ''))
    .replace(/\s+/g, ' ')
    .trim()
  return {
    title,
    source: [year, venue || publisher].filter(Boolean).join(' · '),
    url: workLink(doi),
    reference,
    note: '',
  }
}

export async function lookupWork(doi, request = fetch) {
  if (!doi || doiFrom(doi) !== doi) throw new MemberError(400, 'Check the DOI or add the work manually.')
  try {
    const response = await request('https://api.crossref.org/works/' + encodeURIComponent(doi), {
      redirect: 'error',
      signal: AbortSignal.timeout(6000),
      headers: { Accept: 'application/json', 'User-Agent': `TMM/1.0 (${siteOrigin(process.env)}/contact/)` },
    })
    if (!response.ok) throw Error('Lookup failed')
    let length = 0
    const chunks = []
    for await (const chunk of response.body) {
      length += chunk.byteLength
      if (length > 2_000_000) throw Error('Oversized metadata')
      chunks.push(chunk)
    }
    const { message } = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    return asWork(message, doi)
  } catch {
    throw new MemberError(422, 'Couldn’t import this work from Crossref. Check the DOI or add it manually.')
  }
}
