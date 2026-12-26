# cron, queues, mail, and replacing things in tests

## cron

- One cron is one file, `src/crons/<name>.ts` (the name is its place: `src/crons/billing/monthly.ts` is `billing/monthly`). It exports `cron`:
  ```ts
  import { createCron } from "hono-kit";

  export const cron = createCron({ schedule: "0 8 * * *" }, async ({ deps, now }) => {
    // now is the time the run was due, not when it ran
  });
  ```
- `schedule` is a cron expression in UTC, written as a string literal. Files starting with `_` and tests are not crons
- `hnk prepare` lists them as `crons` in `src/routes.gen.ts`. The templates already run that list:
  - Workers: `createWorker({ makeDeps, fetch: buildApp().fetch, crons })` in `src/main.ts`. Add each schedule to the Worker's config too: `"triggers": { "crons": [...] }` in `wrangler.jsonc`, or `triggers.scheduled({ schedule: "..." })` in `worker.triggers` of `cloudflare.config.ts`. `hnk prepare` stops when the two differ (one edited without the other would quietly never run). It does not edit the config
  - Node: `startCrons(crons, { makeDeps })` from `hono-kit-node` in `src/server.ts`, which returns the function that stops them on shutdown. A run still going when the next is due makes that one skip; a failure is logged and the timer goes on
- Tests: call `cron.run({ deps, now })`
- On Workers, `createWorker({ scheduled })` still takes a hand-written handler with what Workers passes (`{ deps, now, controller, env, ctx }`), and `runScheduled(job, { deps, now })` runs a job from anywhere else (a script run by an outside cron)

### How `cloudflare.config.ts` is compared

`hnk prepare` and `honoKit()` load it as Cloudflare's own tools do, with the `cf` installed in the app, so a config written as a function works too. It is always loaded with `mode: "production"`, whatever the mode of Vite: triggers that only another mode has are not compared. When it cannot be loaded (`cf` is not installed, Node is older than 22.18, the config throws), `hnk prepare` writes `src/routes.gen.ts` and warns that the triggers were NOT compared: fix what the warning says, or compare them by hand.

## jobs

Work done after the response, from a queue, and tried again when it fails (a notice to Slack, a mail). hono-kit has no queue of its own: the app adds one, [hono-stack-queue](https://github.com/ashunar0/hono-stack/tree/main/packages/queue), with `pnpm add "github:ashunar0/hono-stack#<tag>&path:/packages/queue"`.

- One job is one file in `src/jobs/`. It exports `job`:
  ```ts
  import { defineJob } from "@ashunar0/hono-stack-queue";
  import type { JobContext } from "hono-kit";

  export const job = defineJob({
    name: "notify-signup",
    schema: z.object({ userId: z.string() }),
    run: async ({ userId }, { deps, now }: JobContext) => {
      // now is when the job was sent, not when it ran. Throw when it fails
    },
  });
  ```
- `hnk prepare` lists them as `jobs` in `src/routes.gen.ts`, and stops when two have the same `name`. Files starting with `_` and tests are not jobs
- Put the queue in deps, and send from a handler: `await c.var.deps.queue.send(job, { userId })`
- Workers: in `src/main.ts`, `queue: cloudflareQueue(env.JOBS)` in `makeDeps`, and the consumer next to `createWorker`:
  ```ts
  export default {
    ...createWorker({ makeDeps, fetch: buildApp().fetch, crons }),
    queue: cloudflareConsumer(jobs, (env: Env, ctx, { now }) => ({ deps: makeDeps(env, ctx), now })),
  };
  ```
  Add the queue to `wrangler.jsonc` and `env.d.ts`: `"queues": { "producers": [{ "binding": "JOBS", "queue": "<name>" }], "consumers": [{ "queue": "<name>", "max_retries": 3 }] }`. In `cloudflare.config.ts`, the consumer is `triggers.queue({ name: "<name>", maxRetries: 3 })`. `hnk prepare` stops when no consumer has `max_retries` (`maxRetries`) of 3 or more. `build.watch_dir` in `wrangler.jsonc` needs `src/jobs` in it, or a job added while `wrangler dev` runs is not listed
- Node: in `src/main.ts`, `export const jobQueue = sqliteQueue(process.env.JOBS_DB ?? "jobs.db")`, passed to `makeDeps` as `queue`. In `src/server.ts`, `const stopJobs = jobQueue.start(jobs, ({ now }) => ({ deps: makeDeps(), now }))`, and `await stopJobs()` on shutdown. Set `JOBS_DB` to `:memory:` in `vitest.config.ts`
- Type it as `Queue` in deps (`queue: cloudflareQueue(env.JOBS) as Queue`), so a test can pass `memoryQueue()` instead and read `queue.sent`. Test the work itself with `job.run(body, { deps, now })`
- A job may run twice (queues deliver at least once). When that would do harm, check in `run` whether it is done

## After the response, without a queue

`makeDeps(env, ctx)` receives `ctx.waitUntil` (`DepsContext` from `hono-kit`), for work the client should not wait for and nobody misses when it is lost (a live update to open pages). Work that must happen goes in `src/jobs` above: `waitUntil` does not try again.

```ts
export const makeDeps = (env: Env, ctx: DepsContext) => ({
  db: wireDb(env.DB),
  sessionUser,
  realtime: makeRealtime(env.ROOMS, ctx.waitUntil),
});
```

- Give the function to what sends, and let it decide (`publish` calls `waitUntil(send(...))` and returns nothing), so handlers do not see it
- It works the same in crons and queues. Without a Worker's context (Node, `app.request` in a test) the work simply runs, and a failure is logged. A test that looks at its result passes a `waitUntil` that collects the promises, and awaits them

## queue

For a queue whose messages the app does not write itself. For the app's own work after a response, use `src/jobs` above.

- Taking messages off: a job passed as `createWorker({ queue })`. It receives `{ deps, now, body }`, and on Workers the `message` (`attempts`, `id`), its `batch`, `env` and `ctx` too (with several queues, tell them apart by `batch.queue`); `now` is when the message was put on the queue. Return a `Result`: ok acks, err retries
- Return err only for a failure that may go away when tried again. A failure that will not go away ends with ok, and leaves a record that the message was given up

## WebSocket (Workers)

The connections live in a Durable Object, one per room (a workspace, a document). hono-kit has nothing for it, and needs nothing:

- **Connecting** is an endpoint without `response`, which returns the Durable Object's 101 as it is. Guards work as usual (a failure is sent before the upgrade), and it is not in the OpenAPI document:
  ```ts
  export const GET = createHandler(
    {
      auth: [requireSameOrigin((env) => env.APP_URL), requireRoomMember],
      param: z.object({ roomId: z.string() }),
    },
    (c) => {
      if (c.req.header("Upgrade")?.toLowerCase() !== "websocket") return c.body(null, 426);
      return c.var.deps.realtime.connect(c.var.member);
    },
  );
  ```
- **Check `Origin` first**, with `requireSameOrigin` in front of the guard that reads the session. CORS does not cover WebSocket, so a page of another site can connect with the user's cookies. Give it the URL people open (`APP_URL`), which differs from the request's own behind a proxy
- **Sending** is an outside service like a mailer: put it in deps (`realtime: makeRealtime(env.ROOMS)`), call it after the write has succeeded, and log a failure instead of failing the request. Tests pass one that collects what was sent
- Connect with a request of your own (`stub.fetch("https://rooms/", { headers })`), not the browser's: its cookies and any header it made up do not reach the Durable Object
- In the Durable Object, use `ctx.acceptWebSocket(server, [memberId])` and find the connections with `ctx.getWebSockets(memberId)`, never a field: fields are lost when it hibernates

## mailer / gateway

- A failure of an outside service is declared under 502 (`response: { 200: ..., 502: PaymentFailed }`)
- When a dummy "collects what was sent", **it cannot keep an array at module scope** (`no-module-scope-state`). Take the outbox as an argument, like `dummy(outbox: Mail[])`

## Failures only an entry point has

A failure that belongs to the entry point, not to a thing (a webhook signature that does not match), is written next to it and declared like any other (`response: { 200: ..., 401: BadSignature }`). Plain middleware has no declaration: it throws `fail(httpError(code, status, message))`.

## Replacing external services in tests

`buildApp` takes `makeDeps` as an argument. For parts you want to replace, give it a third argument, `overrides`: production passes nothing (a dummy or the real thing), tests pass a stand-in.

```ts
export const makeDeps = (
  env: Env,
  ctx: DepsContext,
  overrides: { invitationMailer?: Mailer } = {},
) => {
  /* ... */
};

// test
const outbox: Mail[] = [];
const app = buildApp((env, ctx) =>
  makeDeps(env, ctx, { invitationMailer: dummy(outbox) }),
);
```

## Making IDs in tests

`import { randomUUID } from "node:crypto"` fails typecheck. Use the global `crypto.randomUUID()`.
