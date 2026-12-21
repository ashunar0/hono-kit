// expect: hnk(route-exports-endpoints) | Only GET / POST / PUT / PATCH / DELETE may be exported here
import { allowAnonymous, createHandler } from "hono-kit";

// A page returns a Response of its own (c.redirect, c.body): no reply here
export const GET = createHandler({ auth: allowAnonymous }, async (c) => c.redirect("/"));
export const POST = createHandler({ auth: allowAnonymous }, async (c) => c.body(null));
export const helper = 1;
