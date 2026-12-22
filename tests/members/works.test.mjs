import test from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { serve } from '../../scripts/members/http.mjs'
import { account, client, password } from './client.mjs'
import { maxProfileLinks } from '../../members/profile-options.mjs'
import { doiFrom, workLink } from '../../members/work-links.mjs'
import { asWork, lookupWork } from '../../members/work-lookup.mjs'

const doi = '10.1234/Memory.1'
const metadata = {
  DOI: doi,
  type: 'journal-article',
  language: 'en',
  title: ['Two Models of Memory: A Test With EEG'],
  author: [
    { family: 'Chen', given: 'Jo Ann' },
    { family: 'Lee', given: 'June' },
  ],
  issued: { 'date-parts': [[2025]] },
  'published-print': { 'date-parts': [[2026]] },
  'container-title': ['Theory &amp; Psychology'],
  volume: '36',
  issue: '6',
  page: '616-640',
}
const reference =
  'Chen, J. A., & Lee, J. (2026). Two models of memory: A test with EEG. *Theory & Psychology*, *36*(6), 616–640.'
const work = asWork(metadata, doi)
const profile = {
  position: '',
  group: 'Data science',
  bio: '',
  website: '',
  website2: '',
  orcid: '',
  contact: '',
  interests: 'Memory',
  methods: '',
  looking: '',
  timezone: '',
}
const mockResponse = () => Response.json({ message: metadata })

test('Additional profile links are optional, editable and separate from the personal website', async (t) => {
  const c = await serve({ dist: '.members-dist' })
  t.after(() => c.stop())
  const email = 'links@example.test'
  const member = await account(c, email)
  await member.seedMember({ name: 'Link Example', institution: 'Independent', agree: true })
  const { me } = await member('state')
  const website = 'https://example.test/'
  const website2 = 'https://example.test/other'
  const existing = { label: 'Lab', url: 'https://example.test/lab' }
  const save = { person: me.id, name: me.name, institution: me.institution, version: me.profile_version }
  const submit = (links, status) =>
    member('saveProfile', { ...save, profile: { ...profile, website, website2, links } }, status)
  for (const url of ['', 'javascript:alert(1)', 'https://user:pass@example.test/'])
    await submit([{ ...existing, url }], 400)
  assert.equal(maxProfileLinks, 5)
  await submit(Array(6).fill(existing), 400)
  await submit(Array(5).fill(existing), 400)
  await submit([existing], 200)
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 360, height: 800 } })
  page.setDefaultTimeout(6000)
  await page.route('**/*', (r) => new URL(r.request().url()).origin === c.origin ? r.continue() : r.abort())
  await page.goto(c.origin + '/my-tmm/#profile')
  await page.locator('[name=email]').fill(email)
  await page.locator('[name=password]').fill(password)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  const rows = page.locator('.profile-links fieldset')
  const url = (i) => rows.nth(i).getByLabel('URL')
  const label = (i) => rows.nth(i).getByLabel('Link name')
  const add = page.getByRole('button', { name: 'Add another link' })
  const remove = (i) => rows.nth(i).getByRole('button', { name: 'Remove link' }).click()
  const saveForm = async () => {
    await page.getByRole('button', { name: 'Save profile' }).first().click()
    await page.getByText('Profile saved.').waitFor()
  }
  assert.equal(await url(0).inputValue(), website2)
  assert.equal(await label(1).inputValue(), 'Lab')
  await saveForm()
  assert.equal((await member('state')).me.profile.website2, website2)
  await add.click()
  await label(2).fill('Public work')
  assert.equal(await url(2).evaluate((el) => el.validity.valueMissing), true)
  await url(2).fill('javascript:alert(1)')
  assert.equal(await url(2).evaluate((el) => el.checkValidity()), false)
  await url(2).fill('https://osf.io/example/')
  await add.click()
  await url(3).fill('https://www.example.org/archive')
  await add.click()
  await url(4).fill('https://example.test/fifth')
  assert.equal(await add.count(), 0)
  await saveForm()
  assert.equal(await rows.count(), 5)
  assert.equal(await add.count(), 0)
  await remove(4)
  assert.ok(await add.isVisible())
  await remove(0)
  await page.locator('.live-preview').getByRole('link', { name: 'Public work' }).waitFor()
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await saveForm()
  assert.equal(await rows.count(), 3)
  assert.equal(await url(0).inputValue(), existing.url)
  await page.goto(c.origin + '/people/#person/' + me.id)
  const link = (name) => page.locator('.profile-view').getByRole('link', { name, exact: true })
  assert.equal(await link('Website').getAttribute('href'), website)
  assert.equal(await link('Lab').getAttribute('href'), existing.url)
  assert.equal(await link('Public work').getAttribute('href'), 'https://osf.io/example/')
  assert.equal(await link('example.org').getAttribute('href'), 'https://www.example.org/archive')
  assert.equal(await link('Other work').count(), 0)
  await page.goto(c.origin + '/my-tmm/#profile')
  for (let i = 0; i < 3; i++) await remove(0)
  await saveForm()
  assert.equal(await rows.count(), 0)
  assert.ok(await add.isVisible())
  assert.deepEqual((await member('state')).me.profile.links, [])
})

test('Editing other profile fields preserves links saved before the five-link limit', async (t) => {
  const c = await serve()
  t.after(() => c.stop())
  const member = await account(c, 'existing-links@example.test')
  await member.seedMember({ name: 'Existing Member', institution: 'Independent', agree: true })
  const { me } = await member('state')
  const links = Array.from({ length: 6 }, (_, i) => ({ label: '', url: 'https://example.test/' + i }))
  await c.pool.query('UPDATE person SET profile=$1 WHERE id=$2', [{ ...profile, links }, me.id])
  const save = { person: me.id, name: me.name, institution: me.institution, version: me.profile_version }
  await member('saveProfile', { ...save, profile: { ...profile, bio: 'Updated' } })
  assert.deepEqual((await member('state')).me.profile.links, links)
  save.version++
  await member('saveProfile', { ...save, profile: { ...profile, website2: 'https://example.test/new' } }, 400)
  await member('saveProfile', { ...save, profile: { ...profile, links: links.slice(0, 5) } })
  assert.equal((await member('state')).me.profile.links.length, 5)
})

test('DOI imports use a fixed host, preserve the publication title and prepare an editable APA reference', async () => {
  assert.equal(doiFrom('https://doi.org/10.1234%2FMemory.1?source=example'), doi)
  assert.equal(doiFrom('doi: ' + doi), doi)
  for (const unsafe of [
    'https://doi.org.evil.test/' + doi,
    '10.1234/../works',
    'https://user:pass@example.org',
    'javascript:alert(1)',
    'http://example.org',
    'https://doi.org/10.1234/%2E%2E',
  ]) {
    assert.equal(doiFrom(unsafe), '')
    if (!unsafe.includes('evil.test')) assert.equal(workLink(unsafe), '')
  }
  const result = await lookupWork(doi, async (url, options) => {
    assert.equal(url, 'https://api.crossref.org/works/10.1234%2FMemory.1')
    assert.equal(options.redirect, 'error')
    return mockResponse()
  })
  assert.equal(result.title, metadata.title[0])
  assert.equal(result.source, '2026 · Theory & Psychology')
  assert.equal(result.reference, reference)
  const many = asWork(
    { ...metadata, author: Array.from({ length: 22 }, (_, i) => ({ family: 'Test' + (i + 1), given: 'A' })) },
    doi,
  )
  assert.match(many.reference, /Test19, A\., … Test22, A\./)
  const article = asWork({ ...metadata, page: 'e010', 'article-number': 'e010' }, doi)
  assert.match(article.reference, /Article e010/)
  for (const response of [
    new Response('', { status: 404 }),
    new Response('not json'),
    Response.json({ message: { ...metadata, DOI: '10.1234/other' } }),
    new Response('x'.repeat(2_000_001)),
  ]) {
    await assert.rejects(
      lookupWork(doi, async () => response),
      { status: 422 },
    )
  }
})

test('Only members can import. Works follow profile visibility and survive older profile forms', async (t) => {
  const c = await serve()
  t.after(() => c.stop())
  const visitor = client(c)
  const member = await account(c, 'researcher@example.test')
  await visitor('lookupWork', { doi }, 401)
  await member('lookupWork', { doi }, 403)
  await member.seedMember({ institution: '', name: 'Test Researcher', agree: true, visibility: 'public' })
  const person = (await member('state')).me.id
  const viewer = await account(c, 'viewer@example.test')
  await viewer.seedMember({ institution: '', name: 'Another Researcher', agree: true })
  const save = { name: 'Test Researcher', institution: 'Independent', visibility: 'public', person, version: 0 }
  const submit = (works, status = 200) =>
    member('saveProfile', { ...save, profile: { ...profile, works } }, status)
  const copies = Array.from({ length: 4 }, (_, i) => ({ ...work, url: 'https://example.test/work/' + i }))
  await submit(copies, 400)
  await submit([work, { ...work, url: 'doi:' + doi.toUpperCase() }], 400)
  await submit([{ ...work, url: 'javascript:alert(1)' }], 400)
  await submit([{ ...work, note: 'x'.repeat(281) }], 400)
  await viewer('saveProfile', { ...save, profile: { ...profile, works: [work] } }, 403)
  await submit(copies.slice(0, 3))
  const detail = { person, publicOnly: false }
  assert.deepEqual((await visitor('person', detail)).person.profile.works, copies.slice(0, 3))
  assert.ok(!JSON.stringify(await visitor('directory', { publicOnly: true })).includes(work.title))
  save.version++
  save.visibility = 'members'
  await submit(undefined, 400)
  save.visibility = 'private'
  await submit([work], 400)
  delete save.visibility
  await submit(undefined)
  assert.equal((await visitor('person', detail)).person.profile.works.length, 3)
  save.version++
  await submit([])
  assert.deepEqual((await member('state')).me.profile.works, [])
})

test('A member imports, reviews, reorders and shares selected works on mobile and desktop', async (t) => {
  const c = await serve({ dist: '.members-dist' })
  t.after(() => c.stop())
  const email = 'profile@example.test'
  const member = await account(c, email)
  await member.seedMember({ institution: '', name: 'Researcher Example', agree: true, visibility: 'public' })
  const id = (await member('state')).me.id
  const original = globalThis.fetch
  let lookups = 0
  t.mock.method(globalThis, 'fetch', (url, options) => {
    if (String(url).startsWith('https://api.crossref.org/')) {
      lookups++
      return Promise.resolve(mockResponse())
    }
    return original(url, options)
  })
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' })
  const errors = []
  page.setDefaultTimeout(7500)
  page.on('pageerror', (e) => errors.push(e.message))
  await page.context().grantPermissions(['clipboard-write', 'clipboard-read'], { origin: c.origin })
  await page.route('**/*', (r) => (new URL(r.request().url()).origin === c.origin ? r.continue() : r.abort()))
  const button = (name) => page.getByRole('button', { name, exact: true }).first()
  await page.goto(c.origin + '/my-tmm/#profile')
  await page.locator('input[name=email]').fill(email)
  await page.locator('input[name=password]').fill(password)
  await button('Sign in').click()
  await button('Use “Independent”').click()
  await page.locator('[name=group]').fill(profile.group)
  await page.locator('[name=interests]').fill(profile.interests)
  const editor = page.locator('.work-editor')
  const rows = editor.locator('.work-entry')
  const field = editor.getByLabel('DOI or DOI link')
  await field.fill(work.url)
  await button('Import from DOI').click()
  await rows.first().getByLabel('Title', { exact: true }).waitFor()
  assert.equal(await rows.first().getByLabel('APA 7 reference').inputValue(), reference)
  await rows
    .first()
    .getByLabel(/Why I chose/)
    .fill('What can these models explain?')
  await field.fill(doi.toLowerCase())
  await button('Import from DOI').click()
  await editor.getByText('This work is already in your selection.').waitFor()
  assert.equal(lookups, 1)
  await field.clear()
  for (const n of [2, 3]) {
    await button('Add manually').click()
    const row = rows.nth(n - 1)
    await row.getByLabel('Title', { exact: true }).fill('Work ' + n)
    await row.getByLabel('DOI or public HTTPS link').fill('https://example.test/' + n)
    await row.getByLabel('APA 7 reference').fill('Example, R. (2026). *Work ' + n + '*. <img src=x>')
  }
  assert.equal(await button('Add manually').count(), 0)
  await rows.nth(1).getByRole('button', { name: 'Move up' }).click()
  page.once('dialog', (dialog) => dialog.accept())
  await rows.last().getByRole('button', { name: 'Remove work' }).click()
  assert.equal(await rows.count(), 2)
  const preview = page.locator('.live-preview .selected-works')
  assert.equal(await preview.locator('h3').first().textContent(), 'Work 2')
  assert.equal(await page.locator('[name=visibility]').count(), 0)
  await preview.waitFor()
  await button('Save profile').click()
  await page.getByText('Profile saved.').waitFor()
  await page.goto(c.origin + '/people/#person/' + id)
  const list = page.locator('.selected-works')
  await list.getByText('What can these models explain?').waitFor()
  assert.equal(await list.locator('img').count(), 0)
  const selected = list.locator('article').last()
  await selected.getByText('Copy APA').click()
  await selected.getByText('APA reference copied').waitFor()
  assert.equal(
    await page.evaluate(() => navigator.clipboard.readText()),
    reference.replaceAll('*', '') + ' ' + work.url,
  )
  const rich = await page.evaluate(async () => {
    const [item] = await navigator.clipboard.read()
    const doc = new DOMParser().parseFromString(await (await item.getType('text/html')).text(), 'text/html')
    return [...doc.querySelectorAll('i,a')].map((node) => node.textContent)
  })
  assert.deepEqual(rich, ['Theory & Psychology', '36', work.url])
  await selected.getByText('Copy link').click()
  await selected.getByText('Link copied').waitFor()
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), work.url)
  await selected.locator('summary').click()
  for (const width of [320, 390, 810, 1440]) {
    await page.setViewportSize({ width, height: 844 })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
  }
  assert.deepEqual(errors, [])
})
