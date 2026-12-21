/**
 * /account: a page only the signed-in may open, in a layout that shows who is signed in
 */
import { createHandler, requireAuth } from "hono-kit";

export const GET = createHandler({ auth: requireAuth }, (c) => c.render(<h1>Account</h1>));
