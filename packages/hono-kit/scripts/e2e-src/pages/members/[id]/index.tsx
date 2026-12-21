/**
 * /members/:id: a page that needs sign-in. "missing" is a URL with no member, "boom" an unexpected error
 */
import { createHandler, requireAuth } from "hono-kit";
import { z } from "zod";

export const GET = createHandler(
  { auth: requireAuth, param: z.object({ id: z.string().min(2) }), query: z.object({ tab: z.enum(["a", "b"]).optional() }) },
  async (c, { param }) => {
    if (param.id === "missing") return c.notFound();
    if (param.id === "boom") throw new Error("boom");
    return c.render(
      <h1>
        {param.id} seen by {c.var.currentUser.id}
      </h1>,
    );
  },
);
