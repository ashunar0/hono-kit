import { createHandler as handler, ok, requireAuth } from "hono-kit";

// createHandler (even under another name) is an endpoint. No diagnostics
export const GET = handler({ auth: requireAuth, response: schema }, async () => ok({ id: "x" }));
