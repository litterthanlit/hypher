// Disposable client for the offline crash test. No session or network access.
import { randomUUID } from 'node:crypto';
import { parentPort, workerData } from 'node:worker_threads';

const attemptId = randomUUID();
parentPort.once('message', accepted => {
  parentPort.postMessage(accepted?.attemptId === attemptId ? 'started' : 'blocked');
});
parentPort.postMessage({ ...workerData, attemptId });
