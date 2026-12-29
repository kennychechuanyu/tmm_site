import { ref } from 'lit-html/directives/ref.js'
import { api, html, nothing } from './ui.js'

export function directoryPhoto(person) {
  const local = /^\/images\/people\/([\w-]+)\.(?:png|jpe?g|webp)$/i.exec(person.photo)
  if (!local && !person.uploaded) return nothing
  const thumbnail = local && '/images/people/small/' + local[1] + '.webp'
  const fallback = (event) => {
    const image = event.currentTarget
    if (local && image.getAttribute('src') !== person.photo) image.src = person.photo
    else image.hidden = true
  }
  return html`<img class="directory-photo" width="88" height="88" alt="" loading=${person.team ? 'eager' : 'lazy'} decoding="async"
    src=${local && person.team ? thumbnail : nothing}
    data-portrait=${local && !person.team ? thumbnail : nothing}
    data-upload=${person.uploaded ? person.id : nothing} @error=${fallback} />`
}

// Native lazy loading may fetch several screens at once. Reserve the portrait
// space, then load nearby rows, including rows revealed by a search.
// Uploaded images still require a fresh audience check on the server.
export function watchPortraits(publicOnly) {
  let observer
  return ref((grid) => {
    observer?.disconnect()
    if (!grid) return
    queueMicrotask(() => {
      if (!grid.isConnected) return
      const images = grid.querySelectorAll('img[data-portrait], img[data-upload]')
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
      const show = (img) => {
        // This row is already near the viewport. Start decoding as soon as
        // the source arrives, without a second native lazy-loading delay.
        if (observer) img.loading = 'eager'
        if (img.dataset.portrait) {
          observer?.unobserve(img)
          img.src = img.dataset.portrait
        } else pending.add(img)
      }
      if (!window.IntersectionObserver) {
        images.forEach(show)
        load()
        return
      }
      observer = new IntersectionObserver(
        (entries) => {
          if (!grid.isConnected) return
          for (const { target, isIntersecting } of entries) {
            if (isIntersecting) show(target)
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
