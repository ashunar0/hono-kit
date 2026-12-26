import { createHandler as handler, requireAuth } from "hono-kit";

// createHandler (even under another name) is an endpoint. No diagnostics
export const GET = handler({ auth: requireAuth, response: { 200: schema } }, async () => ({ id: "x" }));
