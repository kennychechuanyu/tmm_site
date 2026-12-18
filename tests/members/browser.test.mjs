import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { serve } from '../../scripts/members/http.mjs'
import { sample, sampleAddress } from '../../scripts/members/sample.mjs'
import { code, password } from './client.mjs'

test('Kenny Yu connects an invitation, controls two records and prints a private certificate', async (t) => {
  const c = await serve({ dist: '.members-dist', debug: true })
  t.after(() => c.stop())
  const link = await sample(c)
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const context = await browser.newContext({ viewport: { width: 1360, height: 940 } })
  const page = await context.newPage()
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  page.on('console', (message) => {
    if (message.type() === 'error' && /Content Security Policy/i.test(message.text()))
      errors.push(message.text())
  })
  page.on('response', (res) => {
    if (res.status() >= 400) console.warn(res.status(), new URL(res.url()).pathname)
  })
  await page.route('**/*', (route) => {
    if (new URL(route.request().url()).origin === c.origin) return route.continue()
    return route.abort()
  })
  const folder = process.env.TMM_SAMPLE_OUTPUT
  const shot = async (label) => {
    await page.evaluate(() => document.fonts.ready)
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
      false,
      label + ' overflow',
    )
    if (folder) {
      await mkdir(folder, { recursive: true })
      await page.screenshot({ path: join(folder, label + '.png'), fullPage: true })
    }
  }
  const button = (name) => page.getByRole('button', { name, exact: true }).first()
  const nav = (name) =>
    page.getByRole('navigation', { name: 'Member area' }).getByRole('link', { name, exact: true })
  const field = (name) => page.locator('input[name="' + name + '"]').first()
  try {
    await page.goto(link)
    await field('email').waitFor()
    assert.equal(page.url().includes('claim='), false)
    await shot('01-account')
    await page.keyboard.press('Control+k')
    const search = page.locator('#search-modal .pagefind-ui__search-input')
    await search.fill('measurement')
    await page.locator('#search-modal .pagefind-ui__result').first().waitFor()
    await page.keyboard.press('Escape')
    await field('email').fill(sampleAddress)
    await button('Send verification code').click()
    await field('otp').waitFor()
    await page.getByText('Junk or Spam', { exact: true }).waitFor()
    await page.getByText('Your TMM verification code', { exact: true }).waitFor()
    await field('otp').fill(code(c, sampleAddress))
    assert.equal(await field('password').getAttribute('maxlength'), null)
    assert.equal(await field('password').getAttribute('minlength'), '6')
    await page.getByText('Choose a password (6–15 characters)').waitFor()
    for (const [value, valid] of [
      ['short', false],
      ['abcd🌿', false],
      ['abcde🌿', true],
      ['abcdef', true],
      ['🌿'.repeat(15), true],
      ['a'.repeat(16), false],
    ]) {
      await field('password').fill(value)
      assert.equal(await field('password').inputValue(), value)
      assert.equal(await field('password').evaluate((input) => input.validity.valid), valid)
    }
    await field('password').fill(password)
    await button('Save password').click()
    await page.getByText('Password saved. Sign in to continue.').waitFor()
    await field('password').waitFor()
    await button('Sign in').waitFor()
    assert.equal(await field('password').getAttribute('maxlength'), null)
    await field('password').fill(password)
    await button('Sign in').click()
    await page.getByText('Kenny Yu', { exact: true }).first().waitFor()
    const visibility = page.locator('select[name=visibility]')
    assert.equal(await visibility.inputValue(), 'public')
    await field('agree').check()
    await button('Link to my account').click()
    await button('Accept certificate').waitFor()
    await shot('02-claim')
    await button('Accept certificate').click()
    await page.getByText('View certificate', { exact: true }).first().waitFor()
    await button('Accept certificate').click()
    await page.locator('.record img.seal[src][alt*="Lead Organizer & Moderator"]').waitFor()
    assert.equal(await page.locator('.record img.seal').count(), 1)
    assert.equal(await page.locator('.record-role').count(), 2)
    await nav('My TMM').click()
    await page.locator('.overview img').waitFor()
    assert.equal(await page.getByText('Loading TMM…').count(), 0)
    await page.locator('.brief img[src]').waitFor()
    assert.equal(await page.locator('.brief').count(), 1)
    assert.equal(await page.locator('.brief-role a').count(), 2)
    await shot('03-home')
    for (const width of [320, 768, 1024, 1200]) {
      await page.setViewportSize({ width, height: 844 })
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
        false,
        'Header overflow at ' + width,
      )
    }
    await page.setViewportSize({ width: 1360, height: 940 })
    await nav('Profile').click()
    assert.equal(await visibility.inputValue(), 'public')
    assert.equal(await page.locator('[name=languages]').count(), 0)
    const zone = page.locator('select[name=timezone]')
    assert.equal(await zone.inputValue(), '')
    await zone.selectOption('Europe/Brussels')
    await page.getByRole('button', { name: 'Visitor', exact: true }).click()
    await page
      .locator('.live-preview')
      .getByText(/Europe\/Brussels/)
      .waitFor()
    await field('methods').fill('Mathematical psychology')
    const preview = page.locator('.live-preview')
    await page.evaluate(() => document.fonts.ready)
    const lines = await preview.locator('.profile-view .lead').evaluate((el) =>
      Math.round(el.clientHeight / parseFloat(getComputedStyle(el).lineHeight)),
    )
    assert.equal(lines, 1)
    const choices = page.getByRole('group', { name: 'Open to (optional)' })
    const papers = choices.getByLabel('Discussing papers')
    const feedback = choices.getByLabel('Exchanging feedback on drafts')
    assert.equal(await choices.getByRole('checkbox', { checked: true }).count(), 0)
    assert.equal(await preview.getByText('Open to', { exact: true }).count(), 0)
    await papers.check()
    await feedback.check()
    await choices.getByText('Add your own').click()
    await field('looking').fill('Comparing memory models')
    const interests = 'Open to · Discussing papers · Exchanging feedback on drafts · Comparing memory models'
    await preview.getByText(interests, { exact: true }).waitFor()
    await page.locator('select[name=visibility]').selectOption('members')
    await button('Member').click()
    await page
      .locator('.live-preview')
      .getByText(/Mathematical psychology/)
      .waitFor()
    await button('Visitor').click()
    await page.getByText('No directory entry').waitFor()
    assert.equal(await preview.getByText(interests).count(), 0)
    await button('Member').click()
    await button('Save profile').click()
    await page.getByText('Profile saved.').waitFor()
    assert.equal(await zone.inputValue(), 'Europe/Brussels')
    assert.ok(await papers.isChecked())
    assert.ok(await feedback.isChecked())
    assert.equal(await field('looking').inputValue(), 'Comparing memory models')
    await preview.getByText(interests, { exact: true }).waitFor()
    await shot('04-profile')
    await page.setViewportSize({ width: 360, height: 800 })
    await shot('04-profile-mobile')
    await papers.uncheck()
    await feedback.uncheck()
    await preview.getByText('Open to · Comparing memory models', { exact: true }).waitFor()
    await field('looking').fill('')
    await button('Save profile').click()
    await page.getByText('Profile saved.').waitFor()
    assert.equal(await choices.getByRole('checkbox', { checked: true }).count(), 0)
    assert.equal(await preview.getByText('Open to', { exact: true }).count(), 0)
    await page.setViewportSize({ width: 1360, height: 940 })
    await nav('Certificates').click()
    await page.locator('.record img.seal[src]').waitFor()
    await page.getByText('Badge downloads', { exact: true }).click()
    await page.locator('.event-downloads img.plate[src]').waitFor()
    const badgeDownload = page.waitForEvent('download')
    await button('Save horizontal badge').click()
    assert.match((await badgeDownload).suggestedFilename(), /^TMM-lead-moderator-2026-/)
    await page.getByText('Badge downloads', { exact: true }).click()
    const pdfDownload = page.waitForEvent('download')
    await button('Download certificate (PDF)').click()
    assert.match((await pdfDownload).suggestedFilename(), /^TMM-lead-2026\.pdf$/)
    await shot('05-records')
    await page.setViewportSize({ width: 390, height: 844 })
    await shot('06-mobile')
    await page.setViewportSize({ width: 1360, height: 940 })
    await page.getByText('View certificate', { exact: true }).first().click()
    await page.locator('.certificate .seal[src]').waitFor()
    await shot('07-certificate')
    const pdf = await page.pdf({
      preferCSSPageSize: true,
      printBackground: true,
      ...(folder ? { path: join(folder, 'Kenny-Yu-Local-Sample.pdf') } : {}),
    })
    assert.equal((pdf.toString('latin1').match(/\/Type\s*\/Page\b/g) || []).length, 1)
    await nav('Certificates').click()
    await page.getByRole('link', { name: 'Prepare service record →' }).click()
    await page.locator('.statement .entry img[src]').waitFor()
    assert.equal(await page.locator('.statement .entry').count(), 1)
    assert.equal(await page.locator('.statement [data-entry]').count(), 2)
    await shot('09-service')
    const statement = await page.pdf({
      preferCSSPageSize: true,
      printBackground: true,
      ...(folder ? { path: join(folder, 'Kenny-Yu-Service-Record.pdf') } : {}),
    })
    assert.equal((statement.toString('latin1').match(/\/Type\s*\/Page\b/g) || []).length, 1)
    await page.locator('.statement-tools input').first().uncheck()
    assert.equal(await page.locator('.statement .entry:visible').count(), 1)
    await page.locator('.statement .entry img[src]').waitFor()
    assert.equal(await page.locator('.statement [data-entry]').count(), 1)
    assert.doesNotMatch(await page.locator('.statement img').getAttribute('alt'), /Lead Organizer/)
    await nav('Certificates').click()
    await page.getByText('Sharing options', { exact: true }).first().click()
    await button('Create review link').click()
    await page.getByRole('dialog').waitFor()
    const privateURL = await page.getByRole('dialog').locator('input').inputValue()
    await button('Done').click()
    const reviewer = await browser.newPage()
    reviewer.setDefaultTimeout(5000)
    await reviewer.goto(privateURL)
    await reviewer.getByText('Kenny Yu', { exact: true }).waitFor()
    assert.equal(reviewer.url().includes('review='), false)
    assert.equal(await reviewer.locator('.qr').count(), 0)
    await page.getByText('Sharing options', { exact: true }).first().click()
    await page.getByText('Revoke link').waitFor()
    await shot('10-sharing')
    await button('Share publicly').waitFor()
    page.on('dialog', (dialog) => dialog.accept())
    await button('Share publicly').click()
    await page.getByText('Public verification', { exact: true }).first().click()
    await page.getByRole('link', { name: 'Verification page' }).waitFor()
    await reviewer.goto(privateURL)
    await reviewer.getByText('This item is unavailable.').waitFor()
    await reviewer.close()
    const verifyURL = await page.getByRole('link', { name: 'Verification page' }).getAttribute('href')
    const outsider = await browser.newPage()
    outsider.setDefaultTimeout(5000)
    await outsider.goto(verifyURL)
    await outsider.getByText('Kenny Yu', { exact: true }).waitFor()
    await outsider.locator('.qr').waitFor()
    await outsider.locator('.certificate .seal[src]').waitFor()
    const published = await outsider.pdf({ preferCSSPageSize: true, printBackground: true })
    assert.equal((published.toString('latin1').match(/\/Type\s*\/Page\b/g) || []).length, 1)
    await button('Make private').click()
    await page.getByRole('link', { name: 'Verification page' }).waitFor({ state: 'detached' })
    await outsider.reload()
    await outsider.getByText('This item is unavailable.').waitFor()
    assert.equal(await outsider.getByText('Kenny Yu', { exact: true }).count(), 0)
    await outsider.close()
    await c.pool.query(`INSERT INTO activity(title,notes,kind,starts,ends,capacity,state,meeting_url)
      VALUES('Reading group · Measurement invariance','Bring a short reflection on one model assumption.','reading',now()+interval '10 days',now()+interval '10 days 1 hour',12,'open','https://meeting.example.test/room')`)
    await nav('My activities').click()
    await page.getByText('Propose an activity or research project').waitFor()
    await button('Register').click()
    await button('Join meeting').waitFor()
    const download = page.waitForEvent('download')
    await button('Add to calendar').click()
    const saved = await download
    assert.match(saved.suggestedFilename(), /\.ics$/)
    await page.getByText('Volunteer as an organizer', { exact: true }).click()
    await page
      .locator('textarea[name=detail]')
      .fill('I can facilitate discussion and prepare a reading guide.')
    await shot('11-activities')
    await button('Send application').click()
    await button('Withdraw application').click()
    await page.getByText('Volunteer as an organizer', { exact: true }).waitFor()
    await button('Cancel').click()
    await button('Register').waitFor()
    assert.equal(await button('Join meeting').count(), 0)
    await nav('Board').click()
    await page.getByText('Write a post', { exact: true }).waitFor()
    await nav('Settings').click()
    await page.getByText('Change your password').waitFor()
    assert.equal(await page.getByText('New password (6–15 characters)').count(), 1)
    assert.equal(await field('currentPassword').getAttribute('maxlength'), null)
    assert.equal(await field('newPassword').getAttribute('maxlength'), null)
    assert.equal(await field('newPassword').getAttribute('minlength'), '6')
    const other = await page.context().newPage()
    other.setDefaultTimeout(5000)
    await other.goto(c.origin + '/my-tmm/#records')
    await other.locator('.record img.seal[src]').first().waitFor()
    await button('Sign out').click()
    await field('email').waitFor()
    await other.locator('input[name=email]').waitFor()
    assert.equal(await other.locator('.record').count(), 0)
    await other.close()
    await page.goto(c.origin + '/people/')
    await page.locator('.people-grid').waitFor()
    assert.equal(await page.getByText('Kenny Yu', { exact: true }).count(), 0)
    assert.deepEqual(errors, [])
  } catch (error) {
    console.error(
      errors,
      await page.locator('#member-message').textContent(),
      await page.locator('#member-frame h1, #member-frame h2').allTextContents(),
    )
    throw error
  }
})
