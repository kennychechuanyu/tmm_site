import test from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { serve } from '../../scripts/members/http.mjs'

test('Public forms wait for an acknowledgement and keep a draft after an uncertain submission', async (t) => {
  const c = await serve({ dist: '.members-dist' })
  t.after(() => c.stop())
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 640, height: 320 } })
  page.setDefaultTimeout(6000)
  // The local server intentionally permits only same-origin requests.
  await page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => {
    for (const form of document.querySelectorAll('form[data-site-form]')) form.action = '/test-submit'
  }))
  const sent = []
  let reply = 'reject'
  await page.route('**/*', (route) => {
    const req = route.request()
    const url = new URL(req.url())
    if (url.origin !== c.origin) return route.abort()
    if (url.pathname !== '/test-submit' || req.method() !== 'POST') return route.continue()
    sent.push(new URLSearchParams(req.postData()))
    if (reply === 'offline') return route.abort()
    const headers = { 'Access-Control-Allow-Origin': c.origin }
    if (reply === 'html') return route.fulfill({ headers, contentType: 'text/html', body: 'Sign in' })
    return route.fulfill({ headers, json: { ok: reply === 'accept' } })
  })

  await page.goto(c.origin + '/contact/')
  await page.fill('#name', 'Sample Visitor')
  await page.fill('#email', 'visitor@example.test')
  await page.selectOption('#subject', 'general')
  await page.fill('#message', 'A test question')
  const send = page.locator('form[data-site-form] button[type=submit]')
  for (const result of ['reject', 'offline', 'html']) {
    reply = result
    const before = sent.length
    await send.click()
    await page.locator('form [role=alert]:focus').waitFor()
    assert.equal(sent.length, before + 1)
    assert.equal(await page.inputValue('#message'), 'A test question')
    assert.ok(await page.locator('#contact-success').isHidden())
    assert.ok(await send.isEnabled())
  }
  reply = 'accept'
  await send.click()
  await page.locator('#contact-success:focus').waitFor()
  assert.equal(sent.length, 4)
  assert.equal(sent[3].get('form'), 'contact')

  await page.goto(c.origin + '/resources/')
  const open = page.getByRole('button', { name: 'Submit a Resource' })
  await open.click()
  const dialog = page.getByRole('dialog', { name: 'Submit a Resource' })
  const close = dialog.getByRole('button', { name: 'Close resource form' })
  await close.waitFor()
  assert.ok((await close.boundingBox()).y >= 0)
  await page.keyboard.press('Control+k')
  assert.ok(await page.locator('#search-modal').isHidden())
  await dialog.locator('#name').fill('Test Reader')
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  assert.ok(await open.evaluate((el) => el === document.activeElement))
  await open.click()
  assert.equal(await dialog.locator('#name').inputValue(), 'Test Reader')
  await dialog.locator('#email').fill('reader@example.test')
  await dialog.locator('#title').fill('Sample paper')
  await dialog.locator('#type').selectOption({ index: 1 })
  await dialog.locator('#description').fill('A review')
  await dialog.locator('#url').fill('doi: 10.1234/abc')
  await dialog.getByRole('button', { name: 'Submit Resource' }).click()
  await page.locator('#resource-success:focus').waitFor()
  assert.equal(sent.length, 5)
  assert.equal(sent[4].get('resource_url'), 'https://doi.org/10.1234/abc')
  await close.click()
  await dialog.waitFor({ state: 'hidden' })
})
