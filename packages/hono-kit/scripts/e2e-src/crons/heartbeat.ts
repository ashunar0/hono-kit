import { createCron } from "hono-kit";

/** Written to by the e2e tests; a real cron writes to the database through deps */
// oxlint-disable-next-line hnk/no-module-scope-state -- the e2e tests read it, and no request does
export const beats: string[] = [];

export const cron = createCron({ schedule: "0 8 * * *" }, async ({ deps, now }) => {
  if (deps.db === undefined) throw new Error("no deps");
  beats.push(now.toISOString());
});
