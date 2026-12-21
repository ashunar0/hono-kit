import type { Context } from "hono";
import type { CurrentUser, RegisteredEnv } from "hono-kit";

/**
 * The page for a URL no page has. The 404 status is set by routes.gen.ts, and currentUser too
 * (as optionalAuth does), so it reads who is signed in like any page
 */
export const handler = (c: Context<RegisteredEnv & { Variables: { currentUser: CurrentUser | null } }>) =>
  c.render(
    <>
      <h1>Page not found</h1>
      {c.var.currentUser && <p>Signed in as {c.var.currentUser.id}</p>}
    </>,
  );
