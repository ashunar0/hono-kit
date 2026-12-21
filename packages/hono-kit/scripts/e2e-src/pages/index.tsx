/**
 * /: a page anyone may open
 */
import { allowAnonymous, createHandler } from "hono-kit";

export const GET = createHandler({ auth: allowAnonymous }, (c) => c.render(<h1>Home</h1>));
