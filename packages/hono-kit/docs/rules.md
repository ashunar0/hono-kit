# Rules

The rules every file keeps. Lint stops most of them; the rest are here.

- **Time**: a handler takes `now` from `c.get("now")`; nothing reads the clock (`hnk/no-clock-outside-app-entry`). A thing's times (`createdAt`, `updatedAt`) come from `now` too; a DB default is only for columns the app does not show
- **currentUser**: the guard in the handler's `auth` (required, on pages too) reads the session and sets `c.var.currentUser`. The type checks it: a middleware whose Variables have no `currentUser` (one that only loads something and lets everyone through) cannot be `auth`, nor can an untyped one (`defineMiddleware(async (c, next) => ...)` with no type argument), nor a guard that lets through without returning it. `requireAuth` sets the signed-in `CurrentUser` and turns away the signed-out with 401, `optionalAuth` lets everyone through and sets the `CurrentUser` or `null`, `allowAnonymous` lets everyone through and sets `null` without reading the session; all come from `hono-kit`. Use `optionalAuth` where what is shown depends on whether someone is signed in (their own drafts, whether they liked it, the header of a page's layout), and `allowAnonymous` where `currentUser` is never looked at (a webhook, a public list). Reading the session is the app's one function in deps, `sessionUser(headers)` (`src/auth.ts`), returning what the auth provider gives (`{ id, ... }`) or null; tests swap it in `makeDeps`. A guard the app adds (`requireRole(...)` once its users have roles) gets the user with `getCurrentUser(c)`, as `requireAuth` does: it is the only way to make a `CurrentUser`, so a user made by hand (from a request body) cannot pass for the signed-in one. A handler reads `c.var.currentUser`, never `getCurrentUser` (that reads the session again). Until `sessionUser` reads its session (the template's returns `null`), every `requireAuth` endpoint answers 401 when called by hand (`pnpm dev`, curl); tests still sign in, since `appAs` swaps `sessionUser`. Other middleware goes in `middleware` and runs after `auth`
  - What a `CurrentUser` holds is what `sessionUser` returns (the template: id, name, email), with `id` as a `UserId`. The app's own data about a person (a profile, a member) is a table of its own, read where it is needed. A public endpoint that shows the signed-in a little more takes `auth: optionalAuth` and reads `c.var.currentUser` (`CurrentUser | null`); do not add another name (`viewer`)
  - **Permissions come in two kinds.** Decided by the role alone (only an admin adds a member): the guard, `auth: requireRole("admin")` (the template has no roles; return `role` from `sessionUser` and write the guard). Needs the row, or mixes in an "or" (an admin or the author): all of it in code, after the row is read, returning `err(Forbidden.code)`. Never put half of an "or" in the guard: it would turn away the other half. So `grep` of the guards lists who may call each endpoint
  - A guard is made with `guard(failures, check)`, the failures under their statuses as in a handler's `response`. Put in `auth` or `middleware`, they are declared for the handler (its `err`, `hc` and OpenAPI). `check` returns `err(code)` to turn away, or what goes in `c.var`, typed from what it returns; returning nothing lets through, so an `err(code)` without `return` would too (`hnk/no-unused-result` stops it). It takes the user with `getCurrentUser(c)` and returns `currentUser`:
    ```ts
    // src/auth.ts
    export const requireRole = (role: Role) =>
      guard({ 401: Unauthorized, 403: Forbidden }, async (c) => {
        const user = await getCurrentUser(c);
        if (user === null) return err(Unauthorized.code);
        if (user.role !== role) return err(Forbidden.code);
        return { currentUser: user };
      });
    ```
  - What several guards share is a plain function that takes `c` as `Context<RegisteredEnv>` (`Context` from `hono`, `RegisteredEnv` from `hono-kit`) and returns a `Result`. A guard returns it as it is, or looks at it first:
    ```ts
    // src/auth.ts
    const findCurrentMember = async (c: Context<RegisteredEnv>) => {
      const user = await getCurrentUser(c);
      if (user === null) return err(Unauthorized.code);
      const member = await findMember(c.var.deps.db, user.id);
      if (member === null) return err(NotFound.code);
      return ok({ currentUser: user, member });
    };
    export const requireMember = guard({ 401: Unauthorized, 404: NotFound }, findCurrentMember);
    export const requireOwner = guard({ 401: Unauthorized, 403: Forbidden, 404: NotFound }, async (c) => {
      const found = await findCurrentMember(c);
      if (found.ok && found.value.member.role !== "owner") return err(Forbidden.code);
      return found;
    });
    ```
  - `hnk/no-unused-result` sees only `err(...)` and `ok(...)` called right there. The result of a function that returns a `Result` can be dropped without an error (`await findCurrentMember(c);` alone), and a guard that does so lets the request through: always return it or look at its `ok`
  - Middleware with work to do after the handler (a log, a timer: `await next()`, then something) is not a guard: write it with `defineMiddleware` and put it in `middleware`
- **Failures**: expected ones (not found, no permission, an external service not answering) are returned as `Result` (`err(NotFound.code)`). Unexpected ones (the DB is down) are thrown
  - `ok`, `err`, `mapOk` and the type `Result` come from `hono-kit`, and also from `hono-kit/result`, which has nothing else and does not load Hono. Import from `hono-kit/result` in code that knows no HTTP: business rules, and what the browser or a script uses too
  - `Unauthorized`, `Forbidden` and `NotFound` are hono-kit standards. Make the others as `{ code, message } as const`. A failure does not know its status: each API and guard declares it under one (`response: { 200: invoiceSchema, 404: NotFound, 409: [NotDraft, Changed] }`), 4xx or 5xx. In one declaration a code has one status
  - A failure of an outside service (a payment, a mail that did not go out) is under 502, not 4xx: monitoring counts 5xx as the server's side
  - **Details**: when the client needs the numbers behind a failure to show it (the budget and what was spent, the stock left), add `details: z.object({ ... })` to it. That failure is then always returned as `{ code, details }`: the function that found it returns `err({ code: OverBudget.code, details: { budget, spent } })`, and the handler returns it as it is (`if (!result.ok) return result`). The response is `{ error: { code, message, details } }`, and the client's type knows the shape of `details` once it has checked the `code`. Do not make the client read the numbers again in another request: they may have changed, and it would repeat the rule.
  - 409: it clashes with the thing's current state (taken, already sent, out of stock, a newer version). 422: the request itself breaks a rule, whatever the state (past the deadline, outside opening hours). A rule of the clock is 422 even when waiting would let it pass: reading again does not change the answer
  - Name a code `<THING>_` + what happened (`INVOICE_NOT_SENDABLE`). A name the docs give is the API's contract: use it as is
  - Clients branch on the `code`, not on 403 / 409 / 422. When a business failure could be more than one of them, put it under 409 and move on
  - What you cannot see is `NOT_FOUND` (its existence is not revealed); what you can see but may not touch is `FORBIDDEN`
- **Input validation (400)**: hono-kit answers it before the handler, as `VALIDATION_ERROR` with every field that was wrong and all its reasons in `details`, by field name (`{ amount: ["Too small"], "items.0.name": ["Required"] }`, as in Laravel or Rails). A form shows `details.<field>` next to the field. A problem with the input as a whole (not JSON, not an object) is the `message`, with `details: {}`
- **Check order**: the guard (401 signed out → 403 a role that may not) → input validation 400 (schema) → NOT_FOUND → FORBIDDEN (a permission that needs the row) → 422 → 409. The guard's 403 does not depend on the ID, so it reveals nothing
- **IDs**: `as …Id` is written only in the file that declares that `…Id` (its maker, `invoiceId(value)`). Everywhere else calls the maker (`hnk/no-id-cast`). `UserId` and its maker `userId(value)` come from `hono-kit`
- **Unique constraints**: the table's `uniqueIndex` decides, never a check you wrote first (two requests can interleave). Wrap the `insert` / `update` in `try/catch`; `uniqueViolationOf(error)` from `hono-kit/sqlite` returns the column it hit (`"members.email"`) or null. An index over several columns gives them all, in the order of the index: `"channels.workspace_id, channels.name"`. Turn each column into its own `Failure` (409), and rethrow on null. So every column the docs call unique gets its own `uniqueIndex`
- **Edits that must not overwrite another's**: when two people (or two devices) may edit the same row, give the table `version: integer("version").notNull()` (1 on insert) and return it in the GET. The client sends back the `version` it read with the update, and the handler writes with `updateWithVersion(db, table, { id, version }, values)` from `hono-kit/sqlite`: it writes only while the version is still that one and counts it up. Like any drizzle query it runs when awaited: `const [row] = await updateWithVersion(...)`; no row back means someone changed it first. Read the row first and answer `NOT_FOUND`, so no row means a `Failure` of its own (`<THING>_CHANGED`, 409). Do not check the version yourself and then write: another request can come in between. `db.batch` and `db.transaction` do not stop that either
  - A row that may not exist yet (the stock of a new book): the client sends `version: 0`, and the handler creates it with `db.insert(table).values({ ...values, version: 1 }).onConflictDoNothing().returning()`. No row back is the same conflict as a lost update. Without `onConflictDoNothing`, two first edits at once fail the unique key: a 500, not the conflict
- **Adding a row only while something holds** (the invitation is still valid, the room is not closed): put the condition in the insert itself, `INSERT ... SELECT ... WHERE`. Reading first and inserting after lets another request come in between. No row back means the condition did not hold. drizzle wants every column of the table in the select, in the table's order, and a fixed value as `sqlValue(column, value)` from `hono-kit/sqlite`:
  ```ts
  const [member] = await db
    .insert(membersTable)
    .select(
      db
        .select({
          id: sqlValue(membersTable.id, crypto.randomUUID()),
          roomId: invitationsTable.roomId,
          joinedAt: sqlValue(membersTable.joinedAt, now),
        })
        .from(invitationsTable)
        .where(and(eq(invitationsTable.token, token), gt(invitationsTable.expiresAt, now))),
    )
    .returning();
  ```
- **Returning**: an API (a handler with `response`) returns the success as it is (`return invoiceResponse(invoice)`), and a failure as `err(code)` (`err({ code, details })` for one that declares details). A function's `Result` is returned as it is too, ok or not. `ok()` is for the functions a handler calls, not for the handler. Neither takes a status: success is always 200, a failure has the one it is declared under in `response`. The success body is checked against `response` while it runs: a key the schema does not have is left out (a row passed as it is does not send its password hash), and a body that does not match is a 500, since the types missed a bug. Create and update return the thing as its GET shows it; delete returns `{ ok: true }`. A file (an R2 object, an upload) or a redirect is not an API's answer: write a handler without `response` and return `c.body(body, 200, { "Content-Type": ... })` or `c.redirect(location, 303)`. A `next` from the query is checked by the app before it redirects, so it cannot send people to another site
- **Lists**: a paged list uses these parts (whether a list is paged is up to the app): routes use `pageQuerySchema(filters)` / `pageResponseSchema(item)` / `pageResponse(page, map)` from `hono-kit`. The read takes a `PageQuery`, reads `limit + 1` rows and returns `toPage(...)` from `hono-kit/page`. The cursor compares with `lt` for a newest-first list and `gt` for an oldest-first one
- **Module scope**: keep no changing values there (`let`, a `Map`, an array you push to). One Worker (or one Node process) serves concurrent requests, so it would be shared across them (`hnk/no-module-scope-state`). A list or a table that no function changes is fine, also when a loop at module scope builds it. Lint sees only changes made in the same file, through the name itself: `cache[key] = value`, not `add(cache, value)`. A dummy in tests that collects what was sent takes its array from the test
  - UI components copied into the app (hisui, shadcn/ui) may keep such values for the browser, like which popup is open, or read the clock there, like a date picker that opens at this year, and lint stops them. Turn the two rules off for the directory they are copied to, in `.oxlintrc.json`:
    ```json
    "overrides": [
      {
        "files": ["src/components/ui/**"],
        "rules": {
          "hnk/no-module-scope-state": "off",
          "hnk/no-clock-outside-app-entry": "off"
        }
      }
    ]
    ```
    Never for all of `src/components/`: the app's own components are drawn on the server too, where a value at module scope is shared across requests and the time comes from `now`
- **Optional input**: `undefined` in input, `null` in the DB. Normalize with `?? null` before writing
- **Tests**: use the real local database (D1, or an in-memory SQLite on Node). HTTP via `request(user, method, path, body, at)` from `test/fixtures.ts`; pass `at` whenever the answer depends on the date. The database is shared by the tests in a file, so a test that reads a list uses its own user (`someone()`), not `alice`. Helpers that several tests share (a book with stock, a shipped order) go in `test/`, next to `fixtures.ts`, not in a resource's folder: other resources may not read it
  - To start every test from the same rows instead (a test that reads everyone's rows, or a count), add [hono-stack-test](https://github.com/ashunar0/hono-stack/tree/main/packages/test) with `pnpm add -D "github:ashunar0/hono-stack#<tag>&path:/packages/test"`. It puts the rows and the AUTOINCREMENT counters back to how the migrations left them. At the end of `test/apply-migrations.ts`, with `beforeEach` from `vitest`:
    - Workers: `const testDb = await d1TestDb(env.DB)` (from `@ashunar0/hono-stack-test/d1`), then `beforeEach(() => testDb.reset())`
    - Node: `const testDb = await sqliteTestDb(makeDeps().db.$client)` (from `@ashunar0/hono-stack-test/sqlite`), then the same `beforeEach`
    - Rows written in `beforeAll` are gone before the first test: write them in `beforeEach` or in the test. `it.concurrent` cannot be used, and a database with a virtual table (FTS5) is refused

## Do not

- Edit `node_modules/hono-kit`. If something is missing, tell the user
- Copy libs or helpers into the project
- Scatter failure codes as strings (take them from a `Failure` or a hono-kit standard)
