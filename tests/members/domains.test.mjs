import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { token, digest } from '../../members/core.mjs'
import { checked, originalPdf, verificationQr } from '../../members/certificate.mjs'
import {
  certificateOrigin,
  contactAddress,
  installationOrigin,
  networkOrigin,
  productionOrigin,
  siteOrigin,
  verificationUrl,
} from '../../members/domains.mjs'

test('Public links and contact details change independently and only to known values', () => {
  assert.equal(siteOrigin({ TMM_ORIGIN: 'https://other.invalid' }), installationOrigin)
  assert.equal(siteOrigin({ TMM_ORIGIN: networkOrigin }), networkOrigin)
  assert.equal(contactAddress({ TMM_FROM: 'private@example.test' }), 'tmm.psych@outlook.com')
  assert.equal(contactAddress({ TMM_FROM: 'contact@tmmpsych.org' }), 'contact@tmmpsych.org')
  assert.equal(productionOrigin(installationOrigin, 'tmmpsych.org'), networkOrigin)
  assert.equal(productionOrigin(networkOrigin, 'tmmpsych.vercel.app'), installationOrigin)
  assert.equal(productionOrigin('https://other.invalid', 'tmmpsych.org'), undefined)
  for (const host of [
    'www.tmmpsych.org',
    'tmmpsych.org:444',
    'tmmpsych.org.evil.test',
    'preview.vercel.app',
    undefined,
  ])
    assert.equal(productionOrigin(networkOrigin, host), undefined)
})

test('Certificates use the official domain on both hosts and keep sample links local', async () => {
  const id = randomUUID()
  const local = 'http://127.0.0.1:4321'
  for (const host of [networkOrigin, installationOrigin]) {
    assert.equal(certificateOrigin(host), networkOrigin)
    assert.equal(verificationUrl(host, id), networkOrigin + '/verify/#' + id)
  }
  assert.equal(verificationUrl(local, id), local + '/verify/#' + id)
  assert.equal(await verificationQr(installationOrigin, id), await verificationQr(networkOrigin, id))
})

test('The original PDF signature survives the domain change and still rejects altered records', async () => {
  const secret = token()
  const row = {
    id: randomUUID(),
    activity: randomUUID(),
    role: 'speaker',
    issued_name: 'Sample Member',
    affiliation: 'Example University',
    title: 'Sample event',
    starts: new Date('2026-10-15'),
    detail: 'Example talk',
    session_no: 1,
    issued_at: new Date('2026-12-01'),
    visible: true,
  }
  const old = { origin: installationOrigin, secret }
  const current = { origin: networkOrigin, secret }
  for (const issuer of [old, current]) {
    const pdf = Buffer.from(await originalPdf(issuer, row), 'base64')
    assert.ok(pdf.includes(networkOrigin + '/verify/#' + row.id))
    assert.ok(!pdf.includes(installationOrigin))
    const offset = pdf.indexOf('TMM1_' + row.id + '_') + 6 + row.id.length
    const tag = pdf.toString('ascii', offset, offset + 64)
    pdf.write('0'.repeat(64), offset, 64, 'ascii')
    const hash = createHash('sha256').update(pdf).digest('hex')
    const proof = { tag, hash }
    const originalTag = digest(
      secret,
      'certificate-pdf-v1',
      JSON.stringify([
        'https://tmmpsych.vercel.app',
        false,
        row.id,
        row.activity,
        row.role,
        row.issued_name,
        row.affiliation,
        row.title,
        row.starts,
        row.detail,
        row.session_no,
        row.issued_at,
        true,
        hash,
      ]),
    )
    assert.equal(tag, originalTag)
    assert.equal(checked(current, row, proof).fileMatch, true)
    assert.equal(checked(old, row, proof).fileMatch, true)
    assert.equal(checked(current, { ...row, role: 'lead' }, proof).fileMatch, false)
    assert.equal(checked(current, row, { ...proof, hash: '0'.repeat(64) }).fileMatch, false)
    assert.equal(checked({ ...current, origin: 'https://elsewhere.test' }, row, proof).fileMatch, false)
  }
})
