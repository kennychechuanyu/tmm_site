import test from 'node:test'
import assert from 'node:assert/strict'
import { certificateText } from '../../members/certificate-text.mjs'
import { renderCertificate } from '../../members/render-certificate.mjs'
import roles from '../../members/roles.json' with { type: 'json' }

const event = {
  title: 'Interpretability in Psychological Models',
  starts: new Date('2026-10-15T13:30:00Z'),
  issued_at: new Date('2026-12-19T10:00:00Z'),
  issued_name: 'Sample Member',
  affiliation: 'Example University',
  detail: 'Details from the reviewed record',
}

test('Each role has a specific attestation and keeps the reviewed details', () => {
  for (const role of Object.keys(roles)) {
    const copy = certificateText({ ...event, role })
    const type =
      role === 'attendance'
        ? 'Attendance'
        : ['reading', 'challenge'].includes(role)
          ? 'Participation'
          : 'Academic Service'
    assert.equal(copy.purpose, type)
    assert.ok(copy.verb && !copy.verb.includes('undefined'))
    assert.ok(copy.detail.includes(event.detail))
    assert.equal(copy.when, 'on 15 October 2026.')
    assert.equal(copy.issued, '19 December 2026')
  }
  const talk = certificateText({ ...event, role: 'speaker', session_no: 2, inaugural: true })
  assert.match(talk.detail, /^Session 2 .*Details from the reviewed record$/)
  const guest = certificateText({
    ...event,
    role: 'attendance',
    inaugural: true,
    detail: 'Attended the online event on 15 October 2026.',
  })
  assert.equal(guest.verb, 'attended the inaugural TMM webinar,')
  assert.equal(guest.when, 'held online on 15 October 2026.')
  assert.equal(guest.detail, '')
})

test('Long names and extended Latin characters fit one portrait A4 without dropping glyphs', async () => {
  const render = (row) => renderCertificate(row, 'https://tmmpsych.org', true, 'SAMPLE', null)
  const row = {
    ...event,
    role: 'discussant',
    issued_name: 'Ádám Szűcs '.repeat(10),
    affiliation: 'Department of Psychology '.repeat(7),
    title: 'Modelling and measurement '.repeat(6),
    detail: 'Details of the contribution. '.repeat(20),
    self_approved: true,
  }
  const pdf = (await render(row)).toString('latin1')
  assert.equal(pdf.match(/\/Type\s*\/Page\b/g)?.length, 1)
  assert.match(pdf, /\/MediaBox\s*\[0 0 595\.28 841\.89\]/)
  await assert.rejects(render({ ...row, issued_name: 'Missing \u{10ffff}' }), { status: 422 })
})
