import { ref } from 'lit-html/directives/ref.js'
import { api, html, nothing } from './ui.js'

export function directoryPhoto(person) {
  const local = /^\/images\/people\/([\w-]+)\.(?:png|jpe?g|webp)$/i.exec(person.photo)
  if (!local && !person.uploaded) {
    const parts = person.name.trim().split(/\s+/)
    const initials = [parts[0], parts.length > 1 ? parts.at(-1) : '']
      .map((part) => Array.from(part)[0])
      .join('')
    return html`<span class="directory-initials" aria-hidden="true">${initials.toUpperCase()}</span>`
  }
  const fallback = (event) => {
    const image = event.currentTarget
    if (local && image.getAttribute('src') !== person.photo) image.src = person.photo
    else image.hidden = true
  }
  return html`<img class="directory-photo" width="88" height="88" alt="" loading="lazy" decoding="async"
    src=${local ? '/images/people/small/' + local[1] + '.webp' : nothing}
    data-upload=${person.uploaded ? person.id : nothing} @error=${fallback} />`
}

// Uploaded WebP portraits are private to the profile's audience. Only request nearby rows.
export function watchPortraits(publicOnly) {
  let observer
  return ref((grid) => {
    observer?.disconnect()
    if (!grid) return
    queueMicrotask(() => {
      if (!grid.isConnected) return
      const images = grid.querySelectorAll('img[data-upload]')
      if (!images.length) return
      const pending = new Set()
      let busy = false
      const load = async () => {
        if (busy) return
        busy = true
        while (pending.size && grid.isConnected) {
          const batch = [...pending].slice(0, 4)
          for (const img of batch) {
            observer?.unobserve(img)
            pending.delete(img)
          }
          const ids = batch.map((img) => img.dataset.upload)
          const data = await api('directory', { publicOnly, portraits: ids }).catch(() => null)
          if (!grid.isConnected) return
          for (const img of batch) {
            const row = data?.portraits?.find((p) => p.id === img.dataset.upload)
            if (row) img.src = row.photo
            else img.hidden = true
          }
        }
        busy = false
      }
      if (!window.IntersectionObserver) {
        images.forEach((image) => pending.add(image))
        load()
        return
      }
      observer = new IntersectionObserver(
        (entries) => {
          for (const { target, isIntersecting } of entries) {
            if (isIntersecting) pending.add(target)
            else pending.delete(target)
          }
          load()
        },
        { rootMargin: '300px' },
      )
      images.forEach((image) => observer.observe(image))
    })
  })
}
