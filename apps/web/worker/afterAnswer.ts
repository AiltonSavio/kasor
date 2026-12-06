/**
 * Runs `job` once the current request's answer has been handed back, and keeps the request alive until it ends.
 * `waitUntil(job())` would start the job at once, inside the request that is still answering.
 */
export const afterAnswer = (waitUntil: (work: Promise<unknown>) => void) => (job: () => Promise<unknown>) =>
  waitUntil(new Promise((handedBack) => setTimeout(handedBack, 0)).then(job));
