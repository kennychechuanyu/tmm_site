export const maxWorks = 3

// Use the same identifier for bare DOIs and links copied from a publisher.
export function doiFrom(input) {
  let value = input.trim().replace(/^doi:\s*/i, '')
  if (/^https?:\/\/(?:dx\.)?doi\.org\//i.test(value)) {
    try {
      value = decodeURIComponent(value.replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '').split(/[?#]/)[0])
    } catch {
      return ''
    }
  }
  if (!/^10\.\d{4,9}\/[a-z0-9._;()/:+-]+$/i.test(value) || value.length > 255) return ''
  return value.split('/').some((part) => !part || part === '.' || part === '..') ? '' : value
}

export function workLink(input) {
  const doi = doiFrom(input)
  if (doi) return 'https://doi.org/' + doi
  try {
    const url = new URL(input)
    if (url.protocol !== 'https:' || url.username || url.password || url.href.length > 600) return ''
    if (/^(?:dx\.)?doi\.org$/i.test(url.hostname)) return ''
    return url.href
  } catch {
    return ''
  }
}

export function workKey(input) {
  return doiFrom(input).toLowerCase() || workLink(input)
}
