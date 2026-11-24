/**
 * Whether the app collects an email at the Draw. It mirrors the service's own switch (`EMAIL_READY` in
 * `apps/service/src/env.ts`), which a test compares with this one, so the Terms can never describe an email the app does not
 * take. The service's file is not imported: the Terms text also runs in the browser.
 */
export const EMAIL_ON = false;
