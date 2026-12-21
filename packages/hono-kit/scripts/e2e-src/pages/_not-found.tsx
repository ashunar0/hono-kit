import type { Context } from "hono";
import type { RegisteredEnv } from "hono-kit";

/** The page for a URL no page has. The 404 status is set by routes.gen.ts */
export const handler = (c: Context<RegisteredEnv>) => c.render(<h1>Page not found</h1>);
