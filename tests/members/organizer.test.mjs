import test from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { join } from 'node:path'
import { mkdir } from 'node:fs/promises'
import { serve } from '../../scripts/members/http.mjs'
import { account, password, totp } from './client.mjs'

test('An organizer can manage one assigned event but cannot approve their own contribution', async (t) => {
  const c = await serve({ dist: '.members-dist' })
  t.after(() => c.stop())
  const email = 'local-organizer@example.test'
  const post = await account(c, email)
  await post('join', { name: 'Local Organizer', institution: 'Example Institute', agree: true })
  const setup = await post('enroll', { password })
  await post('challenge', { code: totp(setup.key), recovery: false })
  const person = (await post('state')).me.id
  const {
    rows: [activity],
  } = await c.pool.query('SELECT id FROM activity WHERE inaugural')
  await c.pool.query("INSERT INTO organizer(person,activity,expires) VALUES($1,$2,now()+interval '1 day')", [
    person,
    activity.id,
  ])
  await post('logout')
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1360, height: 940 } })
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(c.origin + '/my-tmm/')
  await page.locator('input[name=email]').fill(email)
  await page.locator('input[name=password]').fill(password)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await page.locator('input[name=code]').first().fill(totp(setup.key))
  await page.getByRole('button', { name: 'Verify authenticator' }).click()
  await page.getByRole('navigation', { name: 'Member area' }).getByText('My activities', { exact: true }).click()
  await page.getByText('Manage activity').click()
  await page.getByText('Recognition review').waitFor()
  assert.equal(await page.getByText('Offer to recipient').count(), 0)
  assert.equal(await page.getByText('Correct and reissue').count(), 0)
  assert.equal(await page.getByText('Grant event access').count(), 0)
  assert.equal(await page.locator('article.row').count(), 28)
  await page.locator('.duty-filters input').fill('Kenny')
  assert.equal(await page.locator('article.row:visible').count(), 2)
  await page.locator('.duty-filters [name=role]').selectOption('lead')
  assert.equal(await page.locator('article.row:visible').count(), 1)
  await page.locator('.duty-filters [name=role]').selectOption('')
  if (process.env.TMM_SAMPLE_OUTPUT) {
    await mkdir(process.env.TMM_SAMPLE_OUTPUT, { recursive: true })
    await page.screenshot({ path: join(process.env.TMM_SAMPLE_OUTPUT, '08-organizer.png') })
  }
  await c.pool.query('DELETE FROM organizer WHERE person=$1', [person])
  await page.reload()
  await page.getByText('You do not have access to this action.').waitFor()
  assert.equal(await page.locator('article.row').count(), 0)
  assert.deepEqual(errors, [])
})
