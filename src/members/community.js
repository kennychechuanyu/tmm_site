import {
  html,
  app,
  api,
  act,
  form,
  fold,
  select,
  area,
  text,
  email,
  agree,
  heading,
  change,
  date,
} from './ui.js'
const categories = {
  collaboration: 'Research collaboration',
  methods: 'Methods question',
  discussion: 'Paper discussion',
  'co-organizer': 'Co-organizer wanted',
}
const introductionStatus = {
  pending: 'Introduction sent. Waiting for the author.',
  accepted: 'Introduction accepted. You can now contact the author by email.',
  declined: 'Introduction declined. No email addresses were shared.',
  withdrawn: 'Request withdrawn. You can send one introduction per post.',
}
function introductionFor(post) {
  if (post.my_introduction) {
    return html`<p>${introductionStatus[post.my_introduction]}
      ${post.my_introduction !== 'withdrawn' && html`<a href="#board/introductions">View introductions →</a>`}</p>`
  }
  return fold(
    'Request an introduction',
    form(
      'Request introduction',
      html`
        <p>You can send one introduction per post.</p>
        ${area('message', 'Introduce yourself to the author. Leave contact details out of your message.', '', 600)}
        ${email('address', 'Email to share if the author accepts')}
        ${agree('Show my name and message to the author and share my contact address only if accepted.')}
      `,
      (d) => change('introduction', { ...d, post: post.id }, 'board/introductions'),
    ),
  )
}
export async function board(selected, page) {
  const { posts, introductions, blocked } = page ?? await api('board')
  const { me, staff } = app.state
  return html`${heading('Community board', html`Use this members-only board to find a collaborator, ask about a method, discuss a paper or find a co-organizer.
    <a href="/community/#board">How introductions work →</a>`)}
    <p><strong>Looking for someone?</strong> Write a post. A coordinator reviews it before other members can see it. Posts expire 30 days after submission.</p>
    <p><strong>Interested in a post?</strong> Choose <strong>Request an introduction</strong> to send the author a private message.
      Check <strong>Introductions</strong> for replies. You exchange email addresses only if the author accepts.</p>
    ${fold(
      'Write a post',
      form(
        'Send for review',
        html`
      <p>For example, “Two models fit my data equally well. Could someone help me design a task to tell them apart?”</p>
      ${select('kind', 'What is your post about?', categories)}
      ${text('title', 'Title', '', { max: 160, hint: 'Help comparing two models of forgetting' })}
      ${area('details', 'What would you like to work on or discuss together?', '', 1400)}
      ${text('commitment', 'How much time would it take and how would you credit the work?', '', { max: 240, hint: 'A 30-minute call and an acknowledgement in the paper' })}
      ${agree('Members may see my name with this post. I have permission to share this material and have left out contact details and sensitive information.')}
    `,
        (d) => change('post', d, 'board'),
      ),
      selected === 'post',
    )}
    ${fold(
      'Introductions (' + introductions.length + ')',
      html`
      ${!introductions.length && html`<p>Requests you send or receive will appear here. Once the author accepts, you’ll each see the other’s contact email.</p>`}
      ${introductions.map((i) => {
        const mine = i.sender === me.id
        const person = mine ? i.person : i.sender
        return html`<article class="row"><h3>${i.title}</h3>
          <p>${mine ? 'To ' + i.author : 'From ' + i.sender_name} · ${i.state}</p><p>${i.message}</p>
          ${i.state === 'accepted' && html`<p>Continue by email · ${mine ? i.reply : i.address}</p>`}
          ${i.state === 'pending' && html`<p>${mine ? 'Waiting for the author to respond. Your email is still hidden.' : 'Accept to share the address you enter below and see theirs. Declining keeps both addresses private.'}</p>`}
          ${i.state === 'declined' && html`<p>No email addresses were exchanged.</p>`}
          ${
            i.state === 'pending' &&
            (mine
              ? act('Withdraw request', 'reply', { item: i.id, decision: 'withdrawn' })
              : html`
            ${form('Accept and share email addresses', email('address', 'Email to share'), (d) => change('reply', { ...d, item: i.id, decision: 'accepted' }, 'board/introductions'))}
            ${act('Decline', 'reply', { item: i.id, decision: 'declined' })}`)
          }
          ${act('Block', 'block', { person, block: true }, 'link', 'Block future contact and remove shared addresses here?')}
        </article>`
      })}
      ${blocked.map((p) => html`<p>${p.name} · ${act('Unblock', 'block', { person: p.id, block: false }, 'link')}</p>`)}`,
      selected === 'introductions',
    )}
    ${posts.length === 0 && html`<p class="aside">No posts yet. Try asking for feedback on a method or inviting someone to discuss a paper.</p>`}
    ${posts.map((p) => {
      const mine = p.person === me.id
      const expired = new Date(p.expires) <= new Date()
      return html`<article class="row">
        <p class="eyebrow">${categories[p.kind]} · ${expired ? 'expired' : p.state === 'pending' ? 'awaiting review' : p.state}</p>
        <h2>${p.title}</h2><p>${p.name} · Until ${date(p.expires)}</p>
        <p class="prose-text">${p.details}</p><p>${p.commitment}</p>
        <div class="actions">
          ${staff && !mine && p.state === 'pending' && !expired && act('Approve', 'moderate', { post: p.id, decision: 'open' }, 'primary')}
          ${(staff || mine) && p.state !== 'closed' && act('Close post', 'moderate', { post: p.id, decision: 'closed' })}
          ${mine && (expired || p.state === 'closed') && act('Renew for review', 'moderate', { post: p.id, decision: 'renew' })}
        </div>
        ${
          !mine &&
          p.state === 'open' &&
          !expired &&
          html`
          ${introductionFor(p)}
          ${fold(
            'Report or block',
            html`${form('Report privately', area('detail', 'Reason', '', 600), (d) => change('report', { ...d, post: p.id }))}
            ${act('Block author', 'block', { person: p.person, block: true })}`,
          )}`
        }
      </article>`
    })}
    <p class="aside">Ready to organize a TMM activity? <a href="/activities/">Propose an activity or volunteer to organize one →</a></p>`
}
