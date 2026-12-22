// Rolling 24-hour SMTP attempts. Leave 30% for essential account messages.
export const dailyMailLimit = 300
export const optionalMailLimit = (cap) => Math.floor((cap * 7) / 10)
