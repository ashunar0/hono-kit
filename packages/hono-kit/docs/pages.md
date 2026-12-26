# Adding a page

A page is a URL that answers HTML. Pages live under `src/pages/`, with the same rules as `src/routes/`: the directory is the URL (`src/pages/groups/[slug]/index.tsx` is `/groups/:slug`), `(name)` groups, `[...path]` takes the rest, and each method is one export of `index.tsx`. `hnk prepare` registers them in `src/routes.gen.ts` with the endpoints. A page and an endpoint at the same URL stop it. Pages are not in `AppType` nor in the OpenAPI document.

A page is a handler made with `createHandler` without `response`. It reads what it shows and returns a `Response`, usually `c.render(...)`:

```tsx
// src/pages/events/[id]/index.tsx
export const GET = createHandler(
  { auth: allowAnonymous, param: z.object({ id: z.string() }) },
  async (c, { param }) => {
    const event = await findPublishedEvent(c.var.deps.db, param.id);
    if (event === null) return c.notFound();
    return c.render(<Event event={event} />, { title: event.title });
  },
);
```

- `auth` is required on a page too: `requireAuth` for a page only the signed-in may open (the handler need not check for `null`), `optionalAuth` for one anyone may open that shows the signed-in a little more (`c.var.currentUser` is `CurrentUser | null`), `allowAnonymous` for one anyone may open that never looks at `currentUser`. When the layout shows who is signed in, its pages take `requireAuth` or `optionalAuth`: under `allowAnonymous`, `currentUser` is `null`
- The handler returns a `Response` and nothing else; a plain value or a `Result` is a type error. A failure the page answers itself (no such event) is a `Response` too: `c.notFound()` shows the 404 page
- A failure before the handler (a guard's 401, a failed input) or an unexpected error is shown on the app's error page, whatever the request accepts. Register the page once in `src/main.ts`, before `registerRoutes(app)`: `app.use("*", errorPage((failure) => failure.status === 401 ? { redirect: "/login" } : <ErrorPage {...failure} />))`. `failure` is `{ code, status, message }`. The function also receives `c`, with the failure's status already set: return `c.render(<ErrorPage {...failure} />, { title })` to draw the page inside the app's layout (the layouts registered by `routes.gen.ts` have run by then for a page). Without `errorPage`, the failure is sent as JSON
- To send people elsewhere or to send a file, return `c.redirect(...)` or `c.body(...)`

## Reads that make a page's props

A function that reads a page's data and makes its props (including one that puts together the reads of several domains) goes in a file whose name starts with `_`, in the nearest directory shared by the pages that use it. Used by one page, it sits next to that page (`src/pages/events/[id]/_read.ts`). When more pages use it and the shared directory moves up, move the file up with it.

- It is the same idea as `_read.ts` in `src/routes/`, which the endpoints of one resource share
- It does not go in a domain: putting reads together for a response is the entry point's work, not a domain's
- `hnk prepare` reads only `index`, `layout` and `_not-found` (`.ts` or `.tsx`) in `src/pages/`, so a `_` file is never registered as a page. The `_` shows it is not a URL

## Layouts

`layout.tsx` in a directory of `src/pages/` wraps every page from there down. It exports `Layout`, a component, and `hnk prepare` registers it with `app.use(<directory>/*, jsxRenderer(Layout))`, outer layouts first. Do not call `jsxRenderer` yourself.

- Hono's `jsxRenderer` writes `<!DOCTYPE html>`: do not write it in a layout
- A nested layout (`src/pages/manage/layout.tsx`) receives the outer one as `Layout` and draws itself inside it: `({ children, Layout }) => <Layout><nav />{children}</Layout>`
- A layout reads what it needs itself, with `c` as its second argument (`Context<PageEnv>`). Who is signed in is `c.var.currentUser` (`CurrentUser | null`), which the page's guard set: the layout does not read the session again. It is set on the 404 page and on the error page too (`null` there when the request stopped before the guard, as a signed-out 401 does). A page passes only what is its own (the title) as the second argument of `c.render`. Type that argument once with `declare module "hono" { interface ContextRenderer { ... } }`

## The 404 page

`src/pages/_not-found.tsx` (directly under `src/pages/`) exports `handler`, which draws the page for a URL no page has, as a page does: `export const handler = (c: Context<PageEnv>) => c.render(<NotFound />, { title: "Not found" })`. `hnk prepare` registers it with `app.notFound` and sets the status to 404 before it runs. It is `handler`, not `GET`: it answers every method.

No page's guard runs for such a URL, so `routes.gen.ts` sets `currentUser` before `handler` as `optionalAuth` does, and the layout reads it as on any page. In an app whose deps have no `sessionUser` (no sign-in), it is `null`. `handler` reads it as `c.var.currentUser` too.

A URL under the top directories of `src/routes/` (`/api` when the endpoints are in `src/routes/api/`) still gets the JSON 404, so a client of the API never gets a page.

## Links

`hnk prepare` writes `src/pages.gen.ts` next to `src/routes.gen.ts` (not committed either). It holds the URL of every page with `GET` and `href`, which fills its params in:

```ts
import { href } from "#/pages.gen";

href("/groups/:slug", { slug: "summer camp" }); // "/groups/summer%20camp"
href("/"); // a page with no params takes none
```

A URL with no page, or a missing param, is a type error. The query and the hash are written after it (`` `${href("/events/:id", { id })}?apply=1` ``). It imports nothing from the server, so code in the browser may import it too.
