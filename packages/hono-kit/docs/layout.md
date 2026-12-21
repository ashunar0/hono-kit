# Where things go

hono-kit fixes only the places below. How the rest of `src/` is split (domains, services, repositories, ...) is up to the app.

| File                                  | Role                                                                                                     |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `src/main.ts`                         | The app's entry, like `main` in Go: `makeDeps` (exported; `c.var.deps` in handlers and middleware, `{ deps }` in jobs), `buildApp`, and on Workers `createWorker` |
| `src/server.ts` (Node)                | Starts the server (`serve`), the timers for jobs, and the shutdown. Apart from `main.ts` so tests import the app without starting it |
| `src/auth.ts`                         | `sessionUser(headers)`: who is signed in, read with the app's auth provider                              |
| `src/db/index.ts`, `src/db/schema.ts` | The database driver, and the tables                                                                      |
| `src/routes/`                         | The endpoints. The directory is the URL ([resources.md](resources.md))                                   |
| `src/pages/`                          | The pages, their `layout.tsx`, `_not-found.tsx`, and the `_` files that read their props. The directory is the URL ([pages.md](pages.md)) |
| `src/crons/`                          | The scheduled jobs, one file each ([inbound-outbound.md](inbound-outbound.md))                           |
| `src/jobs/`                           | The jobs run from a queue, one file each ([inbound-outbound.md](inbound-outbound.md))                    |
| `src/routes.gen.ts`, `src/pages.gen.ts` | Written by `hnk prepare`. Never edit them; not committed                                               |

`src/main.ts` holds only what the app chose: what goes in deps, its own routes (an auth provider's `/api/auth/*`) and its own middleware. `createApp({ makeDeps, clock })` puts `now` and deps on every request and answers failures; `registerRoutes(app)` comes last, since Hono runs what was registered first. A page the app opens only while developing (a mock) stays out of `src/pages/` and is registered by hand in `src/main.ts`. The guards (`requireAuth`, `optionalAuth`, `allowAnonymous`), `CurrentUser` and `UserId` come from `hono-kit`, and so do the types of deps and bindings (`hnk prepare` reads them from `makeDeps`).

## Imports

Inside your own resource (`src/routes/<noun>/` and everything under it), import with a relative path (`../_response`). Anything outside it goes through `#/` (`#/db/index`), the subpath import in `package.json` (`"#/*": "./src/*.ts"`). `src/components/` holds JSX, so `#/components/*` points to `.tsx` (`#/components/layout`); a plain `.ts` helper goes elsewhere, such as `src/lib/`. A directory is imported by its `index`. So an import shows whether it is your own or someone else's.
