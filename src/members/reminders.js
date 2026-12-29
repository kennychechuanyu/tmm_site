import {
  act, api, app, area, btn, change, date, download, external, fold, form, heading, html, select, text,
} from './ui.js'
import { reminderCalendar } from './calendar.js'

const categories = { funding: 'Funding', event: 'Events', admin: 'Administration', other: 'Other' }

function editor({ people, today }, item) {
  const options = { team: 'Unassigned', ...Object.fromEntries(people.map((p) => [p.id, p.name])) }
  const id = item?.id ?? crypto.randomUUID()
  return form(
    item ? 'Save changes' : 'Add reminder',
    html`
      ${text('title', 'What needs attention?', item?.title, { max: 140 })}
      <div class="reminder-fields">
        ${select('category', 'Category', categories, item?.category ?? 'funding')}
        ${select('assignee', 'Responsible coordinator', options, item?.assignee ?? 'team')}
        ${text('followUp', 'Follow up on', item?.followUp ?? today, { type: 'date' })}
        ${text('deadline', 'Deadline (optional)', item?.deadline, { type: 'date', optional: true })}
      </div>
      <label class="agree"><input type="checkbox" name="provisional" ?checked=${item?.provisional} />
        <span>The deadline still needs confirmation</span></label>
      ${text('source', 'Source link (optional)', item?.source, { type: 'url', hint: 'https://', optional: true, max: 1000 })}
      ${area('notes', 'Next steps and notes (optional)', item?.notes, 1500, true)}
    `,
    (d) => change('saveReminder', {
      ...d, id, revision: item?.revision ?? 0, deadline: d.deadline || null,
      provisional: !!d.provisional, assignee: d.assignee === 'team' ? null : d.assignee,
    }),
  )
}

function entry(data, item) {
  const { id, revision, done, deadline, followUp } = item
  const person = data.people.find((p) => p.id === item.assignee)
  const due = !done && followUp <= data.today
  const follow = followUp === data.today ? 'Follow up today' : 'Follow up ' + date(followUp)
  const dueLabel = item.provisional ? 'Confirm deadline' : deadline < data.today ? 'Deadline passed' : 'Deadline'
  return html`<article class="row reminder">
    <small>${categories[item.category]} · ${person?.name ?? 'Unassigned'}</small>
    <h3>${item.title}</h3>
    ${!done && html`<p><strong class=${due ? 'reminder-due' : ''}>${follow}</strong>
      ${deadline && html` · ${dueLabel} ${date(deadline)}`}</p>`}
    ${item.notes && html`<p class="prose-text">${item.notes}</p>`}
    <div class="actions">
      ${item.source && external(item.source, 'View source ↗')}
      ${!done && html`<details class="reminder-calendar"><summary>Add to calendar</summary>
        <p>Save the title and follow-up date to your own calendar. Later changes won’t sync.</p>
        ${btn('Download .ics', () => download('TMM-reminder.ics',
          'data:text/calendar;charset=utf-8,' + encodeURIComponent(reminderCalendar(item))))}
      </details>`}
      ${act(done ? 'Reopen' : 'Mark complete', 'setReminderDone', { id, revision, done: !done }, 'link')}
    </div>
    <small>${done ? 'Completed' : 'Updated'} by ${item.editor} · ${date(item.updatedAt)}</small>
    ${!done && fold('Edit reminder', editor(data, item))}
  </article>`
}

export async function reminders(page) {
  if (!app.state.staff) throw Error('Only the coordinating team can view reminders.')
  const data = page ?? await api('reminders')
  const active = data.items.filter((r) => !r.done)
  const due = active.filter((r) => r.followUp <= data.today)
  const later = active.filter((r) => r.followUp > data.today)
  const done = data.items.filter((r) => r.done)
  return html`
    <a href="#queue">← Coordination</a>
    ${heading('Team reminders', 'Only coordinators can see and edit these reminders. Follow-ups appear in My TMM on the selected date, Brussels time. No emails are sent.', 'Coordination')}
    ${fold('New reminder', editor(data), !active.length)}
    ${due.length > 0 && html`<h2>Needs attention</h2>${due.map((r) => entry(data, r))}`}
    ${later.length > 0 && html`<h2>Coming up</h2>${later.map((r) => entry(data, r))}`}
    ${!active.length && html`<p>No open reminders.</p>`}
    ${done.length > 0 && fold('Completed (' + done.length + ')', done.map((r) => entry(data, r)))}
  `
}
