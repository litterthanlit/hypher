// Only the trusted host adapter holds these object references. Message text never selects a peer.
function bind(endpoint) {
  const { project, app, session } = endpoint;
  return () => endpoint.project === project && endpoint.app === app && endpoint.session === session;
}

export function createLoop({ project, implementer, reviewer, id, expires, now }) {
  const nonempty = (value) => typeof value === 'string' && value.trim().length > 0;
  const validEndpoint = (endpoint) =>
    endpoint !== null &&
    typeof endpoint === 'object' &&
    nonempty(endpoint.project) &&
    nonempty(endpoint.app) &&
    nonempty(endpoint.session);
  if (
    !nonempty(project) ||
    typeof id !== 'string' ||
    !/^[0-9a-f]{16}$/.test(id) ||
    !Number.isSafeInteger(expires) ||
    typeof now !== 'function' ||
    !validEndpoint(implementer) ||
    !validEndpoint(reviewer) ||
    implementer.project !== project ||
    reviewer.project !== project ||
    (implementer.app === reviewer.app && implementer.session === reviewer.session)
  ) {
    throw new TypeError('Invalid loop setup');
  }
  const firstTime = now();
  if (typeof firstTime !== 'number' || !Number.isFinite(firstTime))
    throw new TypeError('Invalid clock');
  const sameImplementer = bind(implementer);
  const sameReviewer = bind(reviewer);
  const prefix = 'ANSWER ' + id + ' ';
  let state = firstTime >= expires ? 'expired' : 'waiting for request';
  let answer;
  const terminal = () => state === 'complete' || state === 'expired' || state === 'disconnected';
  const checkExpiry = () => {
    if (!terminal()) {
      const time = now();
      if (typeof time !== 'number' || !Number.isFinite(time) || time >= expires) state = 'expired';
    }
  };
  return {
    get status() {
      checkExpiry();
      return state;
    },
    receive(source, line) {
      checkExpiry();
      if (terminal() || typeof line !== 'string') return null;
      if (!sameImplementer() || !sameReviewer()) return null;
      if (state === 'waiting for request' && source === implementer && line === `CHECK ${id}`) {
        state = 'waiting for reviewer';
        return { to: reviewer, line };
      }
      if (state === 'waiting for reviewer' && source === reviewer && line.startsWith(prefix)) {
        const code = line.slice(prefix.length);
        if (!/^[0-9a-f]{8}$/.test(code)) return null;
        answer = code;
        state = 'waiting for receipt';
        return { to: implementer, line };
      }
      if (
        state === 'waiting for receipt' &&
        source === implementer &&
        line === `ACK ${id} ${answer}`
      ) {
        state = 'complete';
      }
      return null;
    },
    disconnect() {
      checkExpiry();
      if (!terminal()) state = 'disconnected';
    },
  };
}
