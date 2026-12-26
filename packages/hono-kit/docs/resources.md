# Adding a resource

A resource is a directory under `src/routes/`.

The generator writes no resource. Create the directory the URL says, by hand: `src/routes/invoices/index.ts` is `/invoices`, `src/routes/invoices/[id]/index.ts` is `/invoices/:id`, a child resource nests (`src/routes/customers/[customerId]/invoices/index.ts`). A directory in parentheses only groups files for reading and is left out of the URL: `src/routes/(signed-in)/invoices/index.ts` is `/invoices`. It means nothing else; each endpoint still declares its own auth. `[...path]` (catch-all) takes the rest of the path, one segment or more, slashes included: `src/routes/files/[...path]/index.ts` is `/files/:path{.+}`, and `param` reads it as `path` (`a/b/c.png`). It must be the last segment, and it is tried after the static and `[id]` directories beside it. Two directories that end up at the same URL stop `hnk prepare` (a page in `src/pages/` too), including when they only differ in a param's name (`[id]` vs `[itemId]`, `[...path]` vs `[...rest]`). Each method is one export, `GET` / `POST` / `PUT` / `PATCH` / `DELETE`. A file with JSX is `index.tsx` instead; one directory has one of them. `pnpm hnk prepare` registers them in `src/routes.gen.ts`; never edit that file or register routes by hand. It is not committed (it is in `.gitignore`): `pnpm install`, `pnpm check` (its first step), and `wrangler dev` / `wrangler deploy` (the `build` in `wrangler.jsonc`; dev writes it again when a directory in its `watch_dir` changes) write it. Started through Vite, add `honoKit()` from `hono-kit/vite` to `plugins` and it does the same for `vite dev` and `vite build`. Otherwise keep `hnk prepare --watch` running. `param` lists every `:param` of the whole path, the parent's too (`{ customerId, id }`): the generated file is underlined when one is missing. One endpoint looks like this:

```ts
// src/routes/invoices/[id]/index.ts
export const GET = createHandler(
  {
    auth: requireAuth,
    param: z.object({ id: z.string() }),
    response: { 200: invoiceResponseSchema, 404: NotFound },
  },
  async (c, { param }) => {
    const invoice = await findInvoice(c.var.deps.db, param.id);
    if (invoice === null) return err(NotFound.code);
    return invoiceResponse(invoice);
  },
);
```

`createHandler(options, handler)` takes two arguments, not curried, so the declaration stays in the file. The options:

- `auth` (required): who may call it, a guard (`requireAuth`, `optionalAuth`, `allowAnonymous`, or the app's own). It runs first and sets `c.var.currentUser`. Several go in a list and run in the order written; one of them must set `currentUser`: `auth: [requireSameOrigin((env) => env.APP_URL), requireAuth]`
- `middleware`: other middleware, run after `auth`, in order. The failures of a `guard(...)` among them are declared automatically. Middleware for the whole app (logs, CORS) goes in `src/main.ts` with `app.use`
- `param` / `query` / `header` / `cookie` / `json`: the input, validated before the handler. The handler receives it as its second argument (`{ param }`); a failed one is `VALIDATION_ERROR` (400), and `json` needs `Content-Type: application/json`
- `response`: what it answers, by status: the success schema under 200, and the failures the handler may return in `err` under 4xx and 5xx, several under one status in a list (`409: [EventFull, EventCancelled]`). Those of the guards (`Unauthorized` for `requireAuth`) and `VALIDATION_ERROR` are added on their own. It makes the handler an API: the type stops a `Response`

`c` is typed with the app's Env (`c.var.deps`, `c.get("now")`), what the guards set (`c.var.currentUser`) and the input. What the handler returns becomes the response: a value is checked with the 200 schema and sent as 200 JSON, `err(code)` is sent as JSON with the status it is declared under. A `Result` from a function is returned as it is: `if (!result.ok) return result`. `mapOk(result, change)` turns the value of an ok into the response and leaves an err as it is. An `err` whose code is neither in `response` nor a guard's is a type error. When a guard has the same code under another status, what the handler returns has the handler's. `hc` and the OpenAPI document see the same success and failures, each code with its status. A handler without `response` is a page ([pages.md](pages.md)): it returns a `Response`, and its failures are shown on the app's error page.

What an API answers is fixed by its declaration, not by `Accept`. To send a file (an R2 object) or to send people elsewhere, write a handler without `response` and return a `Response` (`c.body(...)`, `c.redirect(...)`).

`createEndpoint` (`responses`, `reply`, a map of formats chosen by `Accept`, `file()`, `redirect()`) still works but is deprecated: write new endpoints with `createHandler`.

An update is `PUT` with the whole input, the same schema as the create (`invoiceInputSchema`); use `PATCH` only when a client must change some fields and leave the rest. A change of state is not an update: it is a verb directory under the thing with only `POST` (`src/routes/invoices/[id]/send/index.ts` for `POST /invoices/:id/send`), not a `PATCH` of the status and not a noun (`/sending`). An undo is another verb (`publish` / `unpublish`).

`index.ts` exports only handlers built with `createHandler` (`GET` / `POST` / `PUT` / `PATCH` / `DELETE`); anything else there — a helper, a re-export, a default export — is stopped by lint `route-exports-endpoints`.

What sits next to it is up to you. Starting a file that is not an endpoint with `_` makes it easy to tell apart (`_response.ts`, as in Void). `hnk prepare` reads only `index.ts` (or `index.tsx`), and skips directories that start with `_`.

- **Tests** go over HTTP next to the resource (`src/routes/<noun>/index.test.ts`): create, read, list, 400 on bad input, 404 for someone else's, 403 for a role that may not, 401 when signed out
- **OpenAPI**: `openapiDocument(app, info)` from `hono-kit/openapi` builds the document from the registered endpoints. Serve it from `src/main.ts` when you need one (`app.get("/openapi.json", …)`)
  - valibot: `openapiDocument(app, info, { toStandardJsonSchema, libraryOptions: { errorMode: "ignore" } })`, with `toStandardJsonSchema` from `@valibot/to-json-schema`. Declare endpoints with the schemas as they are: a wrapped one cannot go inside `v.object`. `errorMode: "ignore"` leaves out what JSON Schema cannot say (`v.trim()`, `v.transform()`) instead of throwing
  - `components: { schemas: { Book: bookSchema } }` in the same options lists schemas by name: types the client wants by name, or that no endpoint returns (what a WebSocket sends)
  - A number in the query arrives as a string. With zod, `z.coerce.number()` is a number in the document. With valibot, say it before the transform, or the document (and the client's type) has a string: `v.pipe(v.string(), v.regex(/^\d+$/), v.metadata({ type: "integer" }), v.transform(Number))`
  - To write it to a file (for a client in another package), do it in a test: on Workers a plain Node script cannot import `src/main.ts` when it reads `cloudflare:workers`. The same test then stops a document that no longer matches the code. `vitest run test/openapi.test.ts -u` writes the file again
    ```ts
    it("openapi.json matches the code", async () => {
      const document = openapiDocument(buildApp(), { title: "books", version: "1" });
      await expect(`${JSON.stringify(document, null, 2)}\n`).toMatchFileSnapshot("../openapi.json");
    });
    ```
