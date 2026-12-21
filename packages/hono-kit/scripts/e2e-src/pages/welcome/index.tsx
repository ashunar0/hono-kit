/**
 * /welcome: a page anyone may open that greets a signed-in user by name
 */
import { createHandler, optionalAuth } from "hono-kit";

export const GET = createHandler({ auth: optionalAuth }, (c) =>
  c.render(<h1>Welcome, {c.var.currentUser?.id ?? "guest"}</h1>),
);
