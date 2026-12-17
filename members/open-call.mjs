// Stable targets for member requests. A dated session gets its own activity ID.
export const activities = [
  {
    id: 'a75d1ce7-406a-4796-bd5e-fd7a8e1c4670',
    slug: 'reading-club',
    stage: 'recruiting',
    name: 'Reading Club',
    prompt: 'What does a paper’s main finding actually tell us about its theory?',
    description:
      'Read one paper together. Trace a claim from the theory to the model and the measure, then decide which assumption deserves a closer look.',
    example:
      'Choose a paper that interprets a fitted parameter as a psychological process. Ask everyone to bring one alternative interpretation and a way to test it.',
    lead: 'Select the first paper and guide the group through its central argument.',
    co: 'Prepare two discussion questions and collect suggestions for the next paper.',
    format: 'One paper · 60 minutes',
  },
  {
    id: '2eb704b8-cc9d-44da-94aa-e84d1a29c035',
    slug: 'work-in-progress',
    stage: 'recruiting',
    name: 'Work-in-Progress Sessions',
    prompt: 'Which decision in your study could still change?',
    description:
      'Bring an unfinished design, analysis or manuscript. Tell the group where you are stuck and leave with concrete options for your next revision.',
    example:
      'A presenter has ten minutes to explain a study and a choice between two analyses. Discuss what each would establish, then let the presenter sum up what they will try.',
    lead: 'Find a presenter and agree on a focused question and sharing limits.',
    co: 'Invite a discussant, keep time and return feedback privately to the presenter.',
    format: 'One presenter · 45 minutes',
  },
  {
    id: 'e16ce2a7-6017-469f-b210-7a69d60a809d',
    slug: 'conceptual-discussion',
    stage: 'recruiting',
    name: 'Conceptual Discussion Series',
    prompt: 'When does an accurate prediction count as an explanation?',
    description:
      'Start with one question. Compare positions across fields and identify an observation that might change someone’s mind.',
    example:
      'Take two models with equally accurate predictions but different accounts of the process. Ask what evidence, beyond prediction, would favor one explanation.',
    lead: 'Frame the question and moderate the exchange between competing views.',
    co: 'Bring a counterexample and summarize where participants still disagree.',
    format: 'One question · 60 minutes',
  },
  {
    id: '8c0d275c-51d9-498c-acd1-9f0d6d51fb34',
    slug: 'modeling-challenge',
    stage: 'recruiting',
    name: 'Modeling Challenge',
    prompt: 'Where would two models of the same data make different predictions?',
    description:
      'Model the same phenomenon independently. Record predictions before comparing results and design a test that could distinguish the models.',
    example:
      'Fit exponential and power functions to a shared set of simulated recall scores. Predict recall at a longer delay before revealing the held-out observations. Which delay would be most informative next?',
    lead: 'Prepare the common dataset, define the prediction task and host the comparison.',
    co: 'Check the example code and combine the submitted predictions in one figure.',
    format: 'One modeling round · Two weeks',
  },
  {
    id: 'dd728362-7e3f-454a-a8a6-dff2fcafa25c',
    slug: 'measurement-challenge',
    stage: 'recruiting',
    name: 'Measurement Challenge',
    prompt: 'Two people each forget five words. Have they forgotten equally much?',
    description:
      'One person recalls 20 words immediately and 15 the next day. Another goes from 10 to 5. Both lose five words, but the proportional losses are 25% and 50%.',
    example:
      'Each group chooses a measure of forgetting, states what it assumes about initial learning and names the evidence that would justify its interpretation. Compare the conclusions for the same two people.',
    lead: 'Define the construct and prepare a common example for everyone to score.',
    co: 'Compare the scoring rules side by side and lead a discussion of their assumptions.',
    format: 'One scoring exercise · 60 minutes',
  },
]

export const roles = { lead: 'Lead', co: 'Co-lead', either: 'Either role' }
export const teams = {
  solo: 'I can organize independently',
  together: 'I already have a team',
  connect: 'I would like help finding a co-organizer',
}
export const volunteerKind = 'activity volunteer'
export const interestKind = 'activity interest'
export const callFor = (request) =>
  [volunteerKind, interestKind].includes(request.kind) && activities.find((a) => a.id === request.target)
