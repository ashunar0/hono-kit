/**
 * /tickets/:id: an API made with createHandler. The handler returns the body as it is, a failure in err, or a function's Result
 */
import { createHandler, err, Forbidden, guard, NotFound, ok, requireAuth } from "hono-kit";
import { z } from "zod";
import { NotOpen, SoldOut } from "../_failures";

const ticketSchema = z.object({ id: z.string(), holder: z.string() });

export const GET = createHandler(
  { auth: requireAuth, param: z.object({ id: z.string() }), response: { 200: ticketSchema, 404: NotFound } },
  async (c, { param }) => {
    if (param.id === "missing") return err(NotFound.code);
    if (param.id === "boom") throw new Error("boom");
    // secret is not in the schema, so it is left out of the 200
    const ticket = { id: param.id, holder: c.var.currentUser.id, secret: "x" };
    return ticket;
  },
);

export const POST = createHandler(
  {
    auth: requireAuth,
    param: z.object({ id: z.string() }),
    json: z.object({ count: z.number().int().min(1) }),
    response: { 200: ticketSchema, 409: SoldOut, 422: NotOpen },
  },
  async (c, { param, json }) => {
    if (json.count > 3) return err({ code: SoldOut.code, details: { left: 3 } });
    if (param.id === "closed") return err(NotOpen.code);
    return { id: param.id, holder: c.var.currentUser.id };
  },
);

const close = async (id: string) => {
  if (id === "open") return err(NotOpen.code);
  return ok({ ok: false, id });
};

/** Only alice may close. Its 403 is under another status than the handler's own FORBIDDEN */
const requireAlice = guard({ 403: Forbidden }, (c) => {
  if (c.req.header("x-block") !== undefined) return err(Forbidden.code);
  return { closer: "alice" as const };
});

// The body has a key named ok: it is not taken for a Result
export const DELETE = createHandler(
  {
    auth: requireAuth,
    middleware: [requireAlice],
    param: z.object({ id: z.string() }),
    response: { 200: z.object({ ok: z.boolean(), id: z.string() }), 404: Forbidden, 422: NotOpen },
  },
  async (_c, { param }) => {
    if (param.id === "plain") return { ok: false, id: param.id };
    if (param.id === "hidden") return err(Forbidden.code);
    return close(param.id);
  },
);
