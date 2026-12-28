// The controller validates each reply and orders both rounds by seat.
// Count only final choices. With a 2–1 split there is exactly one dissenting view.
export function summarize({ question, proposals, challenges }) {
  if (proposals.length !== 3 || challenges.length !== 3 ||
      new Set(proposals.map(p => p.agent)).size !== 3 ||
      proposals.some((p, index) => p.agent !== challenges[index].agent)) {
    throw new Error('incomplete or mismatched rounds');
  }

  const votes = challenges.map(({ agent, choice, reason }) => ({ agent, choice, reason }));
  const choices = votes.map(v => v.choice);
  const recommendation = choices.find((choice, i) => choices.indexOf(choice) !== i) ?? null;
  const unique = field => [...new Set(challenges.map(c => c[field]))];
  return {
    question, recommendation, decision: null,
    reasons: recommendation === null ? votes : votes.filter(v => v.choice === recommendation),
    dissent: recommendation === null ? [] : votes.filter(v => v.choice !== recommendation),
    assumptions: unique('assumption'),
    risks: unique('risk'),
    checks: unique('check'),
    views: challenges.map(({ agent, choice, reflection, peer, critique }, index) => ({
      agent, from: proposals[index].choice, to: choice, reflection,
      challenged: proposals.find(p => p.agent === peer).choice, critique,
    })),
  };
}

export function renderReport({ question, recommendation, reasons, dissent, risks, assumptions, checks, views }) {
  const split = recommendation === null;
  return [
    'Offline Council · simulated',
    question,
    '',
    split ? 'No consensus' : `Recommendation · ${recommendation} (${reasons.length} of 3)`,
    ...reasons.map(v => `  ${v.agent}${split ? ' · ' + v.choice : ''} — ${v.reason}`),
    ...dissent.flatMap(v => {
      const view = views.find(row => row.agent === v.agent);
      return [
        `Dissent · ${v.agent} favors ${v.choice} — ${v.reason}`,
        `  On ${view.challenged} — ${view.critique}`,
      ];
    }),
    '',
    'Risks · ' + risks.join(' '),
    'Assumptions · ' + assumptions.join(' '),
    'Suggested checks · ' + checks.join(' '),
    '',
    'After the challenge',
    ...views.map(v => `  ${v.agent} · ${v.from === v.to ? 'kept ' + v.to : v.from + ' → ' + v.to} — ${v.reflection}`),
    '',
    'You decide. No choice has been approved.',
  ].join('\n');
}
