import { serve } from './http.mjs'
import { sample, sampleAddress } from './sample.mjs'

const config = await serve({ webPort: 4328, dist: '.members-dist' })
const link = await sample(config)
console.log('Local preview · All mail stays in this terminal. Do not enter real credentials.')
console.log('Open the invitation below and choose Create account with', sampleAddress)
console.log(link)
console.log('Stop with Ctrl+C to discard the temporary database.')
let cursor = config.inbox.length
const poll = setInterval(() => {
  while (cursor < config.inbox.length) {
    const { to, subject, text } = config.inbox[cursor++]
    console.log('\nLocal message for', to, '·', subject, '\n', text)
  }
}, 500)
async function close() {
  clearInterval(poll)
  // EmbeddedPostgres stops its own process and removes the temporary cluster on SIGINT and SIGTERM.
  await Promise.all([config.pool.end(), config.runtime.end()])
}
process.prependOnceListener('SIGTERM', close)
process.prependOnceListener('SIGINT', close)
