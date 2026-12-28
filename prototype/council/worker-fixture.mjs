// Disposable client for the offline crash test. No session or network access.
import { parentPort, workerData } from 'node:worker_threads';

parentPort.once('message', accepted => {
  parentPort.postMessage(accepted === true ? 'started' : 'blocked');
});
parentPort.postMessage(workerData);
