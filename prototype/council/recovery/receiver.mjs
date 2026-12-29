// Forked in a private directory. Only complete HTTP requests on this Unix
// socket enter the count. No access to Council state or worker messages.
import { createServer } from 'node:http';
import { json } from 'node:stream/consumers';

const mode = process.argv[2];
if (!process.send || !['reply', 'drop', 'hold'].includes(mode)) throw new Error('Expected a receiver fixture');
const requests = [];
const held = [];

function reply(response) {
  response.writeHead(200, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify({ usageMicros: 42 }));
}

const server = createServer(async (req, res) => {
  if (req.method !== 'POST' || req.url !== '/') throw new Error('Unexpected receiver request');
  const request = await json(req);
  requests.push(request); // Preserve duplicates even when the response is lost.
  process.send({ type: 'received', request });
  if (mode === 'drop') res.destroy();
  else if (mode === 'hold') held.push(res);
  else reply(res);
});

process.on('message', ({ type }) => {
  if (type === 'snapshot') process.send({ type: 'snapshot', requests });
  if (type === 'release') held.splice(0).forEach(reply);
});
process.once('disconnect', () => {
  server.close();
  server.closeAllConnections();
});
server.listen('receiver.sock', () => process.send({ type: 'ready' }));
