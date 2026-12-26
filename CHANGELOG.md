# Changelog

What changed in each version of hono-kit, and how to rewrite an app for what breaks. Versions before 0.6.0 are not listed.

## 0.24.0

### Breaking for apps that change an array or an object at module scope

- Lint `hnk/no-module-scope-state` also stops a `const` array or object literal at module scope that a function in the same file changes: `list.push(x)`, `cache[key] = x`, `delete cache[key]`, `Object.assign(cache, ...)`. It is shared across concurrent requests, like the `let` and the `new Map()` the rule already stopped. Make it inside the function, or take it as an argument. A list that is only read, and a table built while the module loads, are fine

### Added

- The docs say how to turn `hnk/no-module-scope-state` and `hnk/no-clock-outside-app-entry` off for UI components copied into the app (`src/components/ui/**`), and why not for all of `src/components/` ([docs/rules.md](https://github.com/ashunar0/hono-kit/blob/main/packages/hono-kit/docs/rules.md))

## 0.23.0

### Breaking for apps with a `cloudflare.config.ts` that differs from `src/crons` or `src/jobs`

- `hnk prepare` and `honoKit()` compare `src/crons` and `src/jobs` with `worker.triggers` of `cloudflare.config.ts` too, not only with `wrangler.jsonc`. When they differ, `hnk prepare` (so `pnpm install`, where it is the `postinstall`) and `vite build` stop. Each of these was a cron or a job that never runs, or a failing job dropped without a log. Do what the message says:
  - a cron of `src/crons` is not in the config: add `triggers.scheduled({ schedule: "..." })`
  - a `triggers.scheduled` has no cron in `src/crons`: remove it, or add the cron
  - `src/jobs` has jobs, but no `triggers.queue` has `maxRetries` of 3 or more: write it on the queue that runs them

  The config is loaded with the `cf` installed in the app, always with `mode: "production"`. When it cannot be loaded, `src/routes.gen.ts` is still written, with a warning that the triggers were not compared

## 0.22.1

### Fixed

- `createClient` encodes the values of `param`, in `$url`, `$path` and `$ws` too. Hono's `hc` puts them in the URL as they are, so `$delete({ param: { id: "../groups" } })` reached another API. The handler now reads the same string back, and the slashes of a `[...path]` param stay. **Remove your own `encodeURIComponent` from the values given to `createClient`**: they would be encoded twice. `hc` itself still needs it
- An empty value, `.` and `..` would be the URL of another API even when encoded, so they are not sent: `error.code` is `INVALID_PARAM`, a new member of `CommonError`. `$url`, `$path` and `$ws` throw a `TypeError`. `undefined` for an optional param (`:id?`) still leaves the segment out

### Added

- Types in `hono-kit/client` for code that does not know the API: `DataReply<T>`, a reply by its data (`onSave: (body: string) => Promise<DataReply<Post>>`), and `ReplyError`, any error of a reply

## 0.22.0

### Breaking

- **The status of a failure is written where it is returned, not in the failure.** `kind` and the table from kinds to statuses are gone (`FailureKind` and `AnyFailure` too), and so is the `failures` option of `createHandler`. `response` holds everything the API answers, by status. A status other than 200 takes failures only, and must be 4xx or 5xx; a code under two statuses in one declaration is a type error

  ```ts
  // before
  const EventFull = { code: "EVENT_FULL", kind: "conflict", message: "Full" } as const;
  createHandler({ auth, response: eventSchema, failures: [NotFound, EventFull] }, ...);
  // after
  const EventFull = { code: "EVENT_FULL", message: "Full" } as const;
  createHandler({ auth, response: { 200: eventSchema, 404: NotFound, 409: EventFull } }, ...);
  ```

  The statuses the kinds had: `unauthenticated` 401, `forbidden` 403, `notFound` 404, `conflict` 409, `unprocessable` 422, `upstream` 502. Remove every `kind` and every `failures`: one left behind is a type error that says what to write instead
- **`guard` takes failures by status and a function that returns**, instead of a list and a middleware. What it returns is in `c.var`, and its type comes from there; `err(code)` turns away; nothing lets through. An undeclared failure is now a type error. The type `Guard<M, E>` is now `Guard<F, V>` (the failures, the variables)

  ```ts
  // before
  guard([Unauthorized], defineMiddleware<{ Variables: { currentUser: CurrentUser } & DepsVariables }>(async (c, next) => {
    const user = await getCurrentUser(c);
    if (user === null) throw fail(Unauthorized);
    c.set("currentUser", user);
    await next();
  }));
  // after
  guard({ 401: Unauthorized }, async (c) => {
    const user = await getCurrentUser(c);
    if (user === null) return err(Unauthorized.code);
    return { currentUser: user };
  });
  ```

  A function several guards share returns a `Result` instead of throwing, and the guard returns it as it is. What works after `await next()` too stays plain middleware
- **`Result` is made with `ok()` and `err()` only.** Their return values carry a mark, so that a body such as `{ ok: false }` is not taken for a failure. An object written by hand (`{ ok: true, value }`) no longer type-checks as a `Result`: use `ok(value)`. Narrowing with `result.ok` and `toEqual({ ok: true, value })` in tests work as before. A copy (`{ ...result }`, `structuredClone`, JSON, the RPC of a Durable Object) loses the mark: make it again with `ok()` or `err()`. A guard that returns such a copy answers 500 and lets nothing through, so a guard cannot set a variable named `ok`, nor `code` and `message` together (a failure returned without `err()`)
- `fail()` takes only a failure with its own status: `throw fail(httpError("RATE_LIMITED", 429, "Too many requests"))`. `fail(Forbidden)` is a type error. It is for plain middleware; a guard and a handler return `err(code)`
- `errorResponses`, for the deprecated `createEndpoint`, takes failures by status: `...errorResponses(NotFound, Taken)` becomes `...errorResponses({ 404: NotFound, 409: Taken })`. An `httpError(...)` is still passed as it is. The rest of `createEndpoint` does not change

### Added

- `createClient<AppType>(url, options)` in `hono-kit/client`: Hono's `hc`, answering `{ data, error }` instead of a `Response`. `error.code` tells the declared failures apart, with the `status` and `details` of each. A response that is not the API's, a lost connection and an abort are errors with codes of their own, not exceptions ([docs/client.md](https://github.com/ashunar0/hono-kit/blob/main/packages/hono-kit/docs/client.md))
- Lint `hnk/no-unused-result` stops an `err(...)` or `ok(...)` whose value is not used (`if (...) err(Forbidden.code);`): a guard that forgets `return` lets the request through. It is in `lint/recommended.json`, so an existing app gets it by updating

### Changed

- The handler of an API returns the success as it is: `return eventResponse(event)` instead of `return ok(eventResponse(event))`. `ok(...)` still works, and so does returning a function's `Result`
- When a guard and the handler have the same code under different statuses, each answers with its own. `hc` and the OpenAPI document show both
- A guard's failure may have `details`
- A failure that a guard and the handler both declare is listed once in the OpenAPI document, not twice

## 0.21.0

### Added

- `createHandler(options, handler)`, the successor of `createEndpoint`, for an API and for a page alike. Its options are `auth` (required), `middleware`, `param` / `query` / `header` / `cookie` / `json`, `response` and `failures`; the handler receives `(c, input)`, with `c` typed by the app's Env, the guards and the input
  - With `response` (an API), the handler returns a `Result` and nothing else: `ok(body)` is checked with `response` and sent as 200 JSON, `err(code)` as JSON with the status of the failure's kind. Only the codes of `failures` and of the guards may be returned. `hc` and the OpenAPI document see both
  - Without it (a page), the handler returns a `Response` and nothing else. A failure of its guard, its input or an unexpected error is shown on the app's error page (`errorPage`), whatever the request accepts
  - It has no map of formats, `file()`, `redirect()` nor `reply`. A file or a redirect is a handler without `response` that returns `c.body(...)` or `c.redirect(...)`
- Pages under `src/pages/`: `hnk prepare` registers the `GET` / `POST` / ... of each `index.tsx` with the same rules as `src/routes/`, each `layout.tsx` (its `Layout`, outer ones first) with `jsxRenderer`, and the `handler` of `src/pages/_not-found.tsx` as the 404 page (after setting the status to 404). A URL under the top directories of `src/routes/` still gets the JSON 404. A page and an endpoint at the same URL stop `hnk prepare`. Pages are not in `AppType`
- `src/pages.gen.ts`, written by `hnk prepare` when there is `src/pages/`: `href("/groups/:slug", { slug })` builds a page's URL, and a URL with no page or a missing param is a type error. It imports nothing from the server, so the browser may import it
- `RegisteredEnv` is exported, to type `c` in a layout or in `_not-found.tsx`
- `optionalAuth`, a guard that lets everyone through and sets `currentUser` to the signed-in `CurrentUser` or `null`, for a page or an endpoint that shows the signed-in a little more. It replaces the guard the app wrote itself with `getCurrentUser(c)`. `allowAnonymous` stays for what never looks at `currentUser`
- Before the 404 page of `src/pages/_not-found.tsx`, `routes.gen.ts` sets `currentUser` as `optionalAuth` does (`null` in an app whose deps have no `sessionUser`), so a layout reads who is signed in from `c.var.currentUser` on the 404 page too. Before the error page, a `currentUser` no guard set (a signed-out 401, a failed input) is set to `null`
- `PageEnv`, `RegisteredEnv` with `currentUser: CurrentUser | null`: type `c` in a layout or in `_not-found.tsx` as `Context<PageEnv>`
- The function given to `errorPage` receives `c` too, with the failure's status already set, and may return a `Response`: `c.render(<ErrorPage />, { title })` draws the error page inside the app's layout
- `openapiDocument` takes `toStandardJsonSchema`, for a library whose schemas cannot produce JSON Schema themselves. With valibot, pass the one of `@valibot/to-json-schema` and declare endpoints with the schemas as they are, instead of wrapping each one. It reaches the schemas inside `pageQuerySchema` and `pageResponseSchema` too
- `openapiDocument` takes `components: { schemas }`, to list schemas by name in the document
- `makeDeps` receives a second argument, `ctx` (`DepsContext`), with `waitUntil`: a part of deps can send something after the response. It is passed for HTTP, crons and queues alike. On Node, and with `app.request` in a test, the work simply runs, and a failure is logged
- `auth` takes a list of guards, run in the order written: `auth: [requireSameOrigin((env) => env.APP_URL), requireAuth]`. One of them must set `currentUser`, and the failures of each are declared for the handler
- `requireSameOrigin(site)`, a guard that turns away (403) a request whose `Origin` is not that of the app's site. For a WebSocket, which CORS does not cover
- `mapOk(result, change)`: turns the value of an ok into the response and leaves an err as it is, instead of `result.ok ? ok(change(result.value)) : result`
- `sqlValue(column, value)` in `hono-kit/sqlite`: a fixed value in the SELECT of an `INSERT ... SELECT`, converted as the column does. It replaces the `value` helper the docs told the app to write

### Changed

- **Breaking for apps that already have a `src/pages/` of their own**: `hnk prepare` now registers what is in it as pages, and stops when an `index.tsx` exports no `GET` / `POST` / ..., or when `_not-found.tsx` exports no `handler`. To keep it as plain components, rename the directory (`src/views/`, for example) and its imports. Endpoints written with `createEndpoint` need no change
- **Breaking for apps that gave `makeDeps` a second argument of their own**, as the docs showed with `overrides`: the second argument is now `ctx`. Move `overrides` to the third (`makeDeps(env, ctx, overrides)`), and in tests write `buildApp((env, ctx) => makeDeps(env, ctx, { ... }))`. A `makeDeps(env)` needs no change
- A failed input is turned into `VALIDATION_ERROR` in `onError`. Hono's `defineHandler` hands what a middleware throws to `onError` where it is thrown, so the wrapper that caught it around the endpoint (`around`, `asValidationError`) is gone. Answers do not change
- Guards and middleware are written with `defineMiddleware` from `hono/handler`, in hono-kit, its docs and its type errors. It is the same function as `createMiddleware` from `hono/factory`, which Hono v5 deprecates and removes in its next major version. In an app, change the import and the name; nothing else changes
- `err(...)` keeps a code as its literal (`err(NotFound.code)` is an err of `"NOT_FOUND"`, not of `string`)
- Lint `route-exports-endpoints` takes `createHandler` too, and checks `src/pages/**/index.tsx` as well. `route-replies-through-reply` no longer looks at files that use only `createHandler`

### Deprecated

- `createEndpoint`, with `reply`, maps of formats, `file()` and `redirect()`. To rewrite an endpoint: move `request`'s parts up into the options, write the 200's schema as `response` and the failures of `errorResponses(...)` as `failures: [...]`, take the input from the second argument, and return `ok(body)` for `reply.success(body)` and `err(code)` (or the failed `Result`) for `reply.failure(code)`

### Changed (template)

- `appAs` in `test/fixtures.ts` (workers) passes on every argument of `makeDeps`, so adding `ctx` to it does not break the tests
- Lint reads types from the start (`oxlint-tsgolint`, and `options.typeAware` in `.oxlintrc.json`), with two rules as errors: `typescript/no-floating-promises` stops a forgotten `await`, on a drizzle query too (`checkThenables`), and `typescript/no-deprecated` stops a deprecated API such as `createMiddleware`. The rules are in the app's `.oxlintrc.json`, not in `lint/recommended.json`, so updating hono-kit does not change the lint of an existing app. To add them there, run `pnpm add -D oxlint-tsgolint` and copy `options` and the two rules from the [template](https://github.com/ashunar0/hono-kit/blob/main/packages/hono-kit/templates/workers/.oxlintrc.json). Without `typeAware` they check nothing and report no error. `no-deprecated` also stops every `createEndpoint`, so add it once those are rewritten to `createHandler`
- `src/pages.gen.ts` is in `.gitignore`, and `wrangler dev` writes again when `src/pages` changes. In an existing app, add `src/pages.gen.ts` to `.gitignore` and `"src/pages"` to `watch_dir` in `build` of `wrangler.jsonc`

## 0.20.0

### Added

- Jobs as files: `src/jobs/<name>.ts` exports `job = defineJob({ name, schema, run })`, and `hnk prepare` lists them as `jobs` in `src/routes.gen.ts`, to pass to a queue's consumer. It stops when a file has no `job`, when two jobs have the same `name`, and when `wrangler.jsonc` has no consumer with `max_retries` of 3 or more. hono-kit has no queue of its own; `docs/inbound-outbound.md` shows how to add one on Workers and on Node. An app that already has other files in `src/jobs` must move them, or start their names with `_`
- `JobContext` (`{ deps, now }`), what a job receives

### Fixed (template)

- On Workers, a cron added while `wrangler dev` runs is listed without a restart. In an existing app, set `"watch_dir": ["src/routes", "src/crons", "src/jobs"]` in `build` of `wrangler.jsonc`

## 0.19.0

### Breaking

- **hono-kit runs on Hono v5, and no longer on v4.** To rewrite an app: in `package.json`, set `hono` to `^5.0.0`, and on Node `@hono/node-server` to `^2.1.11` and `hono-kit-node` to `^0.19.0` with `hono-kit`. Hono v5 needs Node 22.12 or later. How endpoints are written and what they answer do not change
- What Hono v5 itself changes can still reach an app (its [Migration Guide](https://github.com/honojs/hono/blob/main/docs/MIGRATION.md)). For example, a thrown value that is not an `Error` now goes to `onError` (a 500 as JSON, logged) instead of failing outside the app, and cookies signed under v4 no longer verify

### Changed

- Endpoints use `defineHandler` from `hono/handler`, and the copy in hono-kit (`src/define-handler.ts`) is gone

### Changed (template)

- New apps start on Hono v5, and the Node template on `@hono/node-server` 2

## 0.18.1

### Fixed

- When a guard and the handler both have a failure with the same status (a guard's `409` and the handler's own `409`), `reply.failure` in the handler no longer loses its type. The route's failures are now merged per status, as they already were at run time

## 0.18.0

### Changed

- `reply.success(body)` checks the body against the 200's schema (or the JSON schema of its formats) while it runs, and sends what the schema gives back. A key the schema does not have is left out, so a row passed as it is no longer sends its other columns. A body that does not match is a 500. The types already caught a wrong shape, but not a key too many or a value that only claims its type (`as`). Hono's `defineHandler` (v5) checks its `response` the same way
- Endpoints run on Hono v5's `defineHandler`: it validates the input and runs `auth` and the route's middleware before the handler. Until v5 is released, a copy of it lives in hono-kit (`src/define-handler.ts`). Answers do not change: a failed input is the same `VALIDATION_ERROR` with its fields

## 0.17.1

### Changed

- The template's `pnpm check` no longer prints a warning from the type-aware lint about its own script (`scripts/check.mjs`)
- The docs say how to create a row that may not exist yet with `version: 0` (`insert … onConflictDoNothing().returning()`, so two first edits at once are a conflict, not a 500), and that helpers several tests share go in `test/`

## 0.17.0

### Added

- A Node template: `pnpm create hnk my-app --template node` (Node + SQLite with libSQL, served with `@hono/node-server`). The database is opened once at startup, `makeDeps()` takes nothing, `src/server.ts` starts the server and stops it on SIGTERM, and tests run on an in-memory database. `--template workers` is the template there was until now
- Crons as files: `src/crons/<name>.ts` exports `cron = createCron({ schedule: "0 8 * * *" }, async ({ deps, now }) => { ... })`. `hnk prepare` lists them as `crons` in `src/routes.gen.ts`, and stops when they differ from `triggers.crons` in `wrangler.jsonc` (it does not edit it). Workers runs them with `createWorker({ makeDeps, fetch, crons })`; Node with `startCrons(crons, { makeDeps })` from the new package `hono-kit-node`. Tests call `cron.run({ deps, now })`. `createWorker({ scheduled })` still works
- `hono-kit-node`, a package of its own (as Hono keeps `@hono/node-server` apart), so the cron library it needs (croner) stays out of Workers apps. Schedules are read in UTC, as on Workers

### Changed

- `hnk init` (`pnpm create hnk`) asks which template when `--template` is not given. Where it cannot ask (CI, an AI's shell: no terminal), it stops and creates nothing, instead of making the Workers app. Pass `--template workers` to keep what it made before
- `updateWithVersion` names the row by the table's primary key, whatever its name: `{ bookId, version }` for a table keyed by the book. `{ id, version }` works as before. A column that is not the primary key, or a key over several columns, does not type-check
- Inside `db.batch`, the rows of `updateWithVersion` have the table's type, as when it is awaited (they were `{ [x: string]: unknown }[]`)
- `makeDeps` may take no argument (Node): the bindings are then `object`
- The docs show how to write a guard of your own (`requireRole`) with `guard(failures, middleware)`, and say how cron and tests go on Node

## 0.16.0

### Changed

- The template imports from outside your own resource with `#/` instead of `#src/` (`"imports": { "#/*": "./src/*.ts" }` in `package.json`), as `@/` reads in Next.js. Every tool reads it with no other setting. An app made before keeps working with `#src/`; to switch, change that line and replace `#src/` with `#/` in `src/` and `test/`

### Added

- `updateWithVersion(db, table, { id, version }, values)` in `hono-kit/sqlite`, for optimistic locking: an update that writes the row only while its `version` column is still the one the client read, and counts it up. It returns the query not yet run, as drizzle does (`const [row] = await updateWithVersion(...)`, or inside `db.batch`); no row back means someone changed it first. `drizzle-orm` becomes an optional peer dependency, used by `hono-kit/sqlite` only

## 0.15.0

### Changed

- `createWorker` passes on what Workers gives, next to `deps` and `now`: `scheduled` gets `{ deps, now, controller, env, ctx }` and `queue` gets `{ deps, now, body, message, batch, env, ctx }` (types `WorkerCronContext`, `WorkerQueueContext` from `hono-kit/worker`). Several crons can be told apart by `controller.cron` and several queues by `batch.queue`, and a job can use `ctx.waitUntil` or `message.attempts`. A job that takes `CronContext` / `QueueContext` still fits, so nothing needs rewriting

- When `reply.failure` is passed details of the wrong shape, the error says what is wrong with them (`Type 'string' is not assignable to type 'number'`, under that field alone) instead of `not assignable to type 'never'` (under every field). Passing the code alone for a failure that declares details names the `{ code, details }` it takes. Only messages change: what is accepted is the same

## 0.14.0

### Changed

- A 400 (`VALIDATION_ERROR`) names every field that was wrong, with all its reasons, in `details`: `{ error: { code: "VALIDATION_ERROR", message: "Invalid request", details: { amount: ["Too small: ..."], "items.0.name": ["..."] } } }`. Before, `message` was the first reason alone and no field was named. `message` is now `Invalid request`, unless the input as a whole is wrong (not JSON, not an object), when it says why and `details` is `{}`. In the client's type, `details` is `Record<string, string[]>`
- A path no endpoint has is answered like any other failure, `404 { error: { code: "NOT_FOUND", message: "Not found" } }`, instead of Hono's plain-text `404 Not Found` (`createApp` sets `notFound`)

## 0.13.0

### Breaking

- The app's entry is `src/main.ts`, and what every app wrote the same is in hono-kit. `src/index.ts`, `src/deps.ts`, `src/env.ts` and `src/middleware/auth.ts` go away. To rewrite an app:
  - Make `src/main.ts`: `export const makeDeps = (env: Env) => ({ db, sessionUser, ... })` (what `deps.ts` built), `export const buildApp = (deps = makeDeps, clock?: () => Date) => { const app = createApp({ makeDeps: deps, clock }); /* your middleware and routes */ registerRoutes(app); return app; }` and `export default createWorker({ makeDeps, fetch: buildApp().fetch })`. Point `main` in `wrangler.jsonc` at it
  - `createApp({ makeDeps, clock })` sets `now`, provides deps and answers failures with `onError`; drop those three from your app. `createApp()` with nothing passed still sets `now` and `onError`
  - Delete `src/env.ts` and the `declare module "hono-kit" { interface Register { ... } }` blocks: `hnk prepare` writes `Register` into `src/routes.gen.ts` from the `makeDeps` that `src/main.ts` exports (and stops when there is none). Bindings are what `makeDeps` takes
  - Import `requireAuth`, `allowAnonymous`, `CurrentUser`, `UserId` and `userId` from `hono-kit`, and delete `src/middleware/auth.ts`. `sessionUser` returns the user as the auth provider gives it (`{ id, name, email }`), not a `CurrentUser`: `requireAuth` brands it. A guard you write yourself gets the user with `getCurrentUser(c)` (new), the only way to make a `CurrentUser`. Tests sign in with plain users (`SessionUser`) and no `authenticatedUser`
  - The template serves no `/openapi.json`. Add `app.get("/openapi.json", (c) => c.json(openapiDocument(app, info)))` in `buildApp` if you serve one
  - `ApiApp` is not re-exported: import `AppType` from `src/routes.gen.ts` for `hc`

## 0.12.0

### Added

- A failure can carry the numbers behind it. Declare `details: z.object({ ... })` on it, and return it as `reply.failure({ code, details })` (or pass on the `err({ code, details })` a function returned). The response is `{ error: { code, message, details } }`; in the client's type, `details` has the declared shape once the `code` is checked, and the OpenAPI document shows each failure with details as its own branch. Failures without details are returned as before

## 0.11.1

### Fixed (template)

- A new app failed `pnpm check` at `format:check`: the template's `src/middleware/auth.ts` was not formatted. An app made with 0.11.0 runs `pnpm exec prettier --write src/middleware/auth.ts`

## 0.11.0

### Breaking

- deps are in Hono's context: a handler reads `c.var.deps` instead of taking a third argument, and a middleware after `provideDeps` reads it too, so an auth middleware that needs the database no longer builds its own. Rewrite `async (c, reply, { db }) => {` as `async (c, reply) => {` followed by `const { db } = c.var.deps;`. A middleware types it with `createMiddleware<{ Variables: DepsVariables }>` (`DepsVariables` from `hono-kit`). deps are now built for every request that passes `provideDeps`, not only when a handler reads them. Without `provideDeps`, `c.var.deps` is undefined
- The guard in `auth` must set `currentUser` (was `actor`), and handlers read `c.var.currentUser`. One name: the guard reads the session itself, so nothing else sets it. Rewrite `c.get("actor")` as `c.var.currentUser`, and in your guards `{ actor: Account }` / `c.set("actor", …)` as `{ currentUser: … }` / `c.set("currentUser", …)`

### Changed (template)

- No `withAccount`: reading the session is `sessionUser(headers)` in deps, and `requireAuth` calls it, turns away null with 401 and sets `currentUser`. `buildApp(makeDeps, clock)` lost its `authenticate` argument; tests sign in by swapping `sessionUser` in their `makeDeps` (`appAs` does). `Account` / `AccountId` / `accountId` / `authenticatedAccount` are `CurrentUser` / `UserId` / `userId` / `authenticatedUser`, and a `CurrentUser` holds what the auth provider gives with the session (id, name, email). `test/fixtures.ts` adds `someone()`, a new user per test, since the tests in a file share D1. These live in your app; renaming is optional, but its guards must set `currentUser`

### Docs

- A CSV or a page made from the data is a format listed under 200, not `file()`; `file()` is for a file returned as it is
- Until `sessionUser` reads the session, endpoints behind `requireAuth` answer 401 when called by hand; tests still sign in

## 0.10.0

### Added

- An endpoint can be `index.tsx`, for JSX. `hnk prepare` reads it, lint checks it, and the template's `tsconfig.json` sets `"jsx": "react-jsx"` and `"jsxImportSource": "hono/jsx"`. An existing app adds those two lines and, if it lists files itself, `.tsx` in `.oxlintrc.json`. A directory with both `index.ts` and `index.tsx` stops `hnk prepare`
- Formats chosen by `Accept`: under 200, list media types instead of one schema (`{ "application/json": schema, "text/html": (data: T) => <Page />, "text/markdown": (data: T) => "..." }`). The handler still calls `reply.success(data)` once. With no `Accept` or `*/*` the first one is sent; a client that accepts none gets `406 NOT_ACCEPTABLE` before the handler runs (added to `responses` automatically, like `400`); the response carries `Vary: Accept`. A renderer that does not take what the JSON schema returns is a type error. `hc` sees the JSON one, or a string when there is none; the OpenAPI document lists them all
- An error page for HTML: `app.use("*", errorPage((failure) => ...))` in `src/index.ts` shows the app's one page (or a redirect, `{ redirect: "/login" }`) when a client that asked for HTML gets a failure from an endpoint that returns HTML: `reply.failure`, 401 / 400 / 406 before the handler, and 500. Everyone else still gets the JSON failure. Apps without it do not change
- Files: declare `200: file()` in `responses` and return `reply.success({ body, contentType })`. The file is sent as it is with that `Content-Type` (`application/octet-stream` when left out). `hc` gives the body no type, and the OpenAPI document lists it as binary
- Redirects: declare `303: redirect()` in `responses` and return `reply.redirect(location)`. Always 303 (`redirect()` under another status is a type error). The location must be a path of this app, or on an origin the declaration names (`redirect({ origins: ["https://accounts.google.com"] })`); anything else, `//evil.com` included, throws (500). `hc` sees 303 with no body, and the OpenAPI document a `Location` header
- `hono-kit/vite`: for an app started through Vite, `plugins: [honoKit()]` writes `src/routes.gen.ts` before `vite dev` and `vite build`, and again while dev runs when `src/routes` changes. A broken `src/routes` stops the build

### Breaking

- `reply(200, body)` is `reply.success(body)`. Success is always 200, so it takes no status, like `reply.failure(code)`. Rewrite with `perl -pi -e 's/reply\(200, /reply.success(/g' $(git ls-files 'src/**/*.ts')`
- `hnk gen` is `hnk prepare`, as in Void (where `gen` makes a file to start from). Rename it in `package.json` and `scripts/`
- `src/routes.gen.ts` is no longer committed, as Void's `.void/`; `--check` and `--if-missing` are gone. Add `src/routes.gen.ts` to `.gitignore` and run `git rm --cached src/routes.gen.ts`; make `postinstall` `hnk prepare`, and drop the `--check` from `scripts/check.mjs`
- `scripts/dev.mjs` is gone: Wrangler runs `hnk prepare` itself, before `wrangler dev` and `wrangler deploy` and again while dev runs, so a deploy no longer ships a stale `src/routes.gen.ts`. Add `"build": { "command": "pnpm hnk prepare", "watch_dir": "src/routes" }` to `wrangler.jsonc`, make `dev` `wrangler dev`, and delete `scripts/dev.mjs`

## 0.9.0

hono-kit keeps only the HTTP entry and how to write it; the architecture (domains, services, queries, System) is gone. 0.8.0 is the last version with it.

### Breaking

- Four lint rules are gone: `layer-imports`, `no-foreign-table-reads`, `route-writes-once`, `route-no-domain-failures`. Remove them from `.oxlintrc.json`, or oxlint stops on the unknown rule
- `no-id-cast` now allows `as …Id` only in the file that declares that `…Id` (before: only in a model). An app that declares its ID types in its models passes as is
- `hono-kit/system`, `hono-kit/testing`, `allowSystem` and the `System` type are gone. A webhook checked by its signature uses `auth: allowAnonymous` and checks in the handler
- cron and queue get no actor: `CronContext` is `{ deps, now }`, `QueueContext` is `{ deps, now, body }`
- `hnk gen` no longer writes `makeQueries`. Remove `...makeQueries(db)` from `src/deps.ts`
- `hnk g domain` is gone

### Added

- `hono-kit/lint/recommended.json`: the lint settings of hono-kit's rules (every `hnk/*` rule on `src/**/*.ts`, `import/no-cycle`, `typescript/no-explicit-any`). It ships with the installed version, so a rule added later turns on without editing the app. To use it, replace `.oxlintrc.json` with `{ "extends": ["./node_modules/hono-kit/lint/recommended.json"], "rules": {} }` and keep only your own rules in `rules`. Apps that keep listing rules by hand still work

### Changed

- deps are optional: `provideDeps` and `createWorker`'s `makeDeps` can be left out. Reading deps without them throws an error that says which is missing

### Changed (template)

- A new app has no `src/domains/`. `Account` is in `src/middleware/auth.ts`, tables are in `src/db/schema.ts`, deps return `{ db }`, and `src/db/index.ts` has only `wireDb`. The `vi.mock` ban is gone. Existing apps keep their own files

### Removed

- `examples/invoices` (kept in the 0.8.0 tag)

### Fixed

- A JSON body that cannot be parsed (`{not json`) answered `400 { code: "INTERNAL" }`, a code no endpoint declares. It is now `400 VALIDATION_ERROR` like any other bad input, with Hono's message (`Malformed JSON in request body`). Nothing to change in apps

## 0.8.0

### Breaking

- `createEndpoint` takes the guard in a required `auth` key: `middleware: [requireAuth]` becomes `auth: requireAuth`. Leaving it out is a type error, so a public endpoint writes `auth: allowAnonymous`. `middleware` stays for other middleware and runs after `auth`. Rewrite with `perl -pi -e 's/middleware: \[(\w+(?:\([^)]*\))?)\]( as const)?/auth: $1/' src/routes/**/index.ts`
- The template's `User` is renamed `Account`, because it is not the user record of the auth provider: only who is signed in (an ID, and a role if the rules need one). `src/domains/users/` → `src/domains/accounts/`, `User` → `Account`, `UserId` → `AccountId`, `userId()` → `accountId()`, `authenticatedUser` → `authenticatedAccount`, `withUser` → `withAccount`, `kind: "user"` → `kind: "account"`, the context variable `c.get("user")` → `c.get("account")`. These live in your app, so renaming is optional; the docs use the new names
- The lint `route-declares-auth` is gone (the type does its work). Remove `"hnk/route-declares-auth"` from `.oxlintrc.json`. Guards no longer need names starting with `require` / `allow`
- The middleware in `auth` must set `actor` in its type: `withAccount` (it only sets `account`) or an untyped `createMiddleware(async (c, next) => ...)` is a type error there. `allowAnonymous` now sets `actor: null`; rewrite it in `src/middleware/auth.ts`: `export const allowAnonymous = createMiddleware<{ Variables: { actor: null } }>(async (c, next) => { c.set("actor", null); await next(); });`

### Removed

- The lint `route-lists-are-paged`. Whether a list is paged is up to the app; a paged list still uses `pageQuerySchema` / `pageResponseSchema` / `pageResponse`. Remove `"hnk/route-lists-are-paged"` from `.oxlintrc.json` and the `oxlint-disable-next-line hnk/route-lists-are-paged` lines, or oxlint stops on the unknown rule

### Added

- The lint `hnk/route-no-domain-failures`: a handler does not return a failure from a domain's model itself (`reply.failure(ProfileRequired.code)`, `throw fail(ProfileRequired)`). The rule is the domain's, so its service decides it and the handler returns `result.error`; otherwise the rule does not hold from another entry point. Add `"hnk/route-no-domain-failures": "error"` to `.oxlintrc.json`. A failure only that entry has stays in `_errors.ts`
- Catch-all routes: `src/routes/files/[...path]/index.ts` is `/files/:path{.+}`, one segment or more with slashes. Declare `path` in `request.param`. It must be the last segment, and is registered after the static and `[id]` routes beside it
- `hnk gen --if-missing`: writes `src/routes.gen.ts` only if it does not exist yet; otherwise does nothing. Cannot be combined with `--watch` or `--check`

### Changed (template)

- A new app's `Account` holds only its ID: `orgId`, `role`, `requireRole` and the `admin` / `carol` fixtures are gone, since an app without organizations or roles had to delete them by hand. Add them when your rules need them (examples/invoices has both). Existing apps keep their own files; nothing to change

### Fixed (template)

- `postinstall` ran plain `hnk gen`, which rewrites `src/routes.gen.ts` on every `pnpm install`. On CI (`pnpm install` then `pnpm check`), this silently refreshed a stale committed `routes.gen.ts` before `hnk gen --check` ran, so `--check` always passed even on a stale commit. Change `package.json`: `"postinstall": "hnk gen --if-missing"`

### Fixed

- `hnk gen` stops when two directories end up at the same URL but differ only in a param's name (`[id]` vs `[itemId]`, or `[...path]` vs `[...rest]`), instead of registering both and silently losing the second

## 0.7.0

### Breaking

- `src/routes/**/index.ts` may export only `GET` / `POST` / `PUT` / `PATCH` / `DELETE`, each `createEndpoint(...)` (lint `route-exports-endpoints`). Move a helper exported from there to a file that starts with `_` (`_response.ts`), or stop exporting it. A plain array is no longer an `Endpoint` and fails to type-check in `routes.gen.ts`
- `route-writes-once` finds more writes: a write inside a loop or a `map` / `forEach` callback, deps taken apart in the body (`const { books } = deps`), and `get…` / `list…` joined with `Or` / `And` (`getOrCreate`). Write all of it in one service call; rename a read that writes to `ensure…`
- `hnk gen` stops on a path segment it cannot read (`[...name]`, `[id`), instead of registering it as written

### Added

- Route groups: a directory in parentheses (`src/routes/(signed-in)/invoices/`) groups files and is left out of the URL. Two directories at the same URL stop `hnk gen`
- `hnk gen --check` compares without writing. The template's `pnpm check` uses it when `CI` is set, so a stale `routes.gen.ts` that was committed fails
- `hnk g domain --singular <name>`, asked for when the singular cannot be guessed (`data`, `status`)
- `hnk g domain` writes the `…Within(db)` window in `repo.d1.ts`
- `lint`: `createEndpoint` imported under another name (`import { createEndpoint as ep }`) is checked like `createEndpoint`

### Fixed (template)

Copy these into an app made with 0.6.0:

- `package.json`: `"postinstall": "hnk gen"`, so types pass right after install (no `routes.gen.ts` before)
- `package.json`: `"dev": "node scripts/dev.mjs"`, and `scripts/dev.mjs`, which runs `wrangler dev` with `hnk gen --watch`
- `scripts/check.mjs`: the `routes.gen.ts` step is `["pnpm", "hnk", "gen", ...(process.env.CI ? ["--check"] : [])]`
- `.oxlintrc.json`: `"hnk/route-exports-endpoints": "error"`

## 0.6.0

### Breaking

- Routes are directories. A directory under `src/routes/` is the path (`[id]` is `:id`), and each method is an export: `export const GET = createEndpoint({ request, responses, middleware }, handler)`. `createRouter().endpoint(...)` and `.route(...)` mounts are gone
- `pnpm hnk gen` writes `src/routes.gen.ts`: `registerRoutes(app)`, `makeQueries(db)` and `AppType`. In `src/index.ts` call `registerRoutes(app)` after the middleware and export `AppType` for `hc`; in `src/deps.ts` return `...makeQueries(db)`. Commit `routes.gen.ts`
- `createRouter` is `createApp`. It only makes the root of the app
- Files next to `index.ts` start with `_`: `response.ts` → `_response.ts`, `queries.d1.ts` → `_queries.ts`, `errors.ts` → `_errors.ts`. A queries file exports `…Queries(db)` (`invoicesQueries`), which deps receive under that name
- Imports from outside your own domain or resource go through `#src/*` (`"imports": { "#src/*": "./src/*.ts" }` in `package.json`); `import { … } from "#src/db/index"` for a directory
- New lint `route-writes-once`: an HTTP handler of a user's request writes through one call to one service (reads are named `get…` / `list…`). Add `"hnk/route-writes-once": "error"` to `.oxlintrc.json`

### Changed

- Rule: a state transition is a verb directory with `POST` only (`src/routes/invoices/[id]/send/index.ts`), not `PATCH { status }`
- The rules ship with the package (`node_modules/hono-kit/docs/`). The template's `AGENTS.md` only lists the commands and says to read `docs/index.md`
- Every lint message ends with the docs page to read (`More: node_modules/hono-kit/docs/<page>`)
- `oxc-parser` is a dependency, used by `hnk gen` only. What goes into the app is still `hono` only
