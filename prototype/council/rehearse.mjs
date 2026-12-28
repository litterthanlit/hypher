// Fixed examples only. This entry point has no provider, sign-in or transport.
import { createCouncil } from './council.mjs';
import { agents, brief, proposals, challenges } from './example.mjs';
import { renderReport } from './report.mjs';

function rehearse(mode) {
  const participants = agents.map((agent, i) => ({ agent, session: 'practice-' + i }));
  const c = createCouncil({ project: 'guest-access', brief, participants }, () => 0);
  const card = c.preview();
  console.log('Practice only · ' + card.participants.map(p => p.agent).join(', '));
  console.log(card.brief.question);
  console.log(card.brief.context);
  console.log(card.brief.options.join(' · '));
  console.log(card.sharing);
  console.log(`${card.turns} turns · ${card.expires / 60000} minutes · no paid overage · use --stop to rehearse Stop\n`);
  c.approve(card); // Simulated consent to this example only.
  for (const [i, seat] of participants.entries()) {
    const turn = c.take(1, seat);
    if (!turn) break;
    c.reply(turn.ticket, proposals[i]);
  }
  if (mode === '--stop') c.stop();
  for (const [i, seat] of participants.entries()) {
    const turn = c.take(2, seat);
    if (!turn) break;
    // The sample has three distinct opening choices. Locate the proposal in
    // this session's packet without giving it any peer identities.
    const target = proposals['ABC'.indexOf(challenges[i].peer)];
    const { label: peer } = turn.prompt.proposals.find(p => p.choice === target.choice);
    const answer = mode === '--split' && i === 1
      ? { ...proposals[i], critique: 'A project boundary still needs search filtering.',
          reflection: 'I would keep one invite only if each client has a separate workspace.' }
      : challenges[i];
    c.reply(turn.ticket, { ...answer, peer });
  }
  const result = c.result();
  if (result?.status !== 'complete') {
    console.log(`Incomplete · ${result?.reason ?? 'missing answer'} · ${result?.turns} of ${card.turns} turns. No decision.`);
    if (mode !== '--stop' || result?.reason !== 'stop') process.exitCode = 1;
    return;
  }
  console.log(renderReport(result.summary));
  console.log('Read the short contributions with --details.');
  if (mode === '--details') {
    console.log('\nFirst proposals');
    for (const p of result.details.proposals) {
      console.log(`${p.agent} · ${p.choice} — ${p.reason}`);
      console.log(`  Assumption · ${p.assumption}\n  Risk · ${p.risk}\n  Check · ${p.check}`);
    }
    console.log('\nPeer challenges');
    for (const p of result.details.challenges) console.log(`${p.agent} challenged ${p.peer} — ${p.critique}`);
  }
}

const args = process.argv.slice(2);
if (args.length > 1 || ![undefined, '--details', '--split', '--stop'].includes(args[0])) {
  console.error('Use no arguments, --details, --split or --stop.');
  process.exitCode = 2;
} else {
  rehearse(args[0]);
}
