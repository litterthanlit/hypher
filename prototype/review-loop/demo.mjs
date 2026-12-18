import { createLoop } from './loop.mjs';

// Simulated host-bound endpoints; no messages leave this process.
const project = 'simulated-project';
const implementer = { project, app: 'editor', session: 'active', name: 'Alex' };
const idle = { project, app: 'editor', session: 'idle', name: 'Alex' };
const reviewer = { project, app: 'reviewer', session: 'independent', name: 'Reviewer' };
const id = '0123456789abcdef';
const loop = createLoop({ project, implementer, reviewer, id, expires: 2000, now: () => 1000 });

console.log('Simulated offline review');
console.log('Idle same-name session ignored:', loop.receive(idle, `CHECK ${id}`) === null);
const wake = loop.receive(implementer, `CHECK ${id}`);
console.log('Reviewer wakes once:', wake?.to === reviewer, wake?.line);
const reply = loop.receive(reviewer, `ANSWER ${id} abcdef12`);
console.log('Answer goes to active implementer:', reply?.to === implementer, reply?.line);
loop.receive(implementer, `ACK ${id} abcdef12`);
console.log('Receipt:', loop.status);
loop.disconnect();
console.log('After disconnect:', loop.status);
