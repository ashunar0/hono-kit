/**
 * /admin: a page in a nested layout
 */
import { allowAnonymous, createHandler } from "hono-kit";

export const GET = createHandler({ auth: allowAnonymous }, (c) => c.render(<h1>Admin</h1>));
