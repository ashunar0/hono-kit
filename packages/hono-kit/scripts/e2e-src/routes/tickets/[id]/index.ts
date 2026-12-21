/**
 * /tickets/:id: an API made with createHandler. The handler returns a Result
 */
import { createHandler, err, NotFound, ok, requireAuth } from "hono-kit";
import { z } from "zod";
import { NotOpen, SoldOut } from "../_failures";

const ticketSchema = z.object({ id: z.string(), holder: z.string() });

export const GET = createHandler(
  { auth: requireAuth, param: z.object({ id: z.string() }), response: ticketSchema, failures: [NotFound] },
  async (c, { param }) => {
    if (param.id === "missing") return err(NotFound.code);
    if (param.id === "boom") throw new Error("boom");
    // secret is not in the schema, so it is left out of the 200
    return ok({ id: param.id, holder: c.var.currentUser.id, secret: "x" });
  },
);

export const POST = createHandler(
  {
    auth: requireAuth,
    param: z.object({ id: z.string() }),
    json: z.object({ count: z.number().int().min(1) }),
    response: ticketSchema,
    failures: [SoldOut, NotOpen],
  },
  async (c, { param, json }) => {
    if (json.count > 3) return err({ code: SoldOut.code, details: { left: 3 } });
    if (param.id === "closed") return err(NotOpen.code);
    return ok({ id: param.id, holder: c.var.currentUser.id });
  },
);
