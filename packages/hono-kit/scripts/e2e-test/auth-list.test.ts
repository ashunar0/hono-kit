import {
  allowAnonymous,
  createApp,
  createHandler,
  guard,
  NotFound,
  ok,
  registerEndpoint,
  requireAuth,
  requireSameOrigin,
} from "hono-kit";
import { openapiDocument } from "hono-kit/openapi";
import { createMiddleware } from "hono/factory";
import { expect, it, vi } from "vitest";
import { z } from "zod";
import { makeDeps } from "#/main";
import { env } from "./bindings";
import { alice } from "./fixtures";

const response = z.object({ id: z.string() });

/** An app with these endpoints, signed in as alice. sessionUser counts how often the session was read */
const appWith = (sessionUser = vi.fn(() => Promise.resolve(alice))) => {
  const app = createApp({
    makeDeps: (...args: unknown[]) => ({ ...makeDeps(...(args as Parameters<typeof makeDeps>)), sessionUser }),
  });
  const sameOrigin = requireSameOrigin(() => "https://books.example/app");
  registerEndpoint(
    app,
    "GET",
    "/live",
    createHandler({ auth: [sameOrigin, requireAuth], response }, (c) => ok({ id: c.var.currentUser.id })),
  );
  return { app, sessionUser };
};
const from = (Origin?: string) => ({ headers: new Headers(Origin === undefined ? {} : { Origin }) });

it("auth: a list lets through what every guard lets through, and the handler reads what they set", async () => {
  const { app } = appWith();
  const res = await app.request("/live", from("https://books.example"), env);

  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ id: "alice" });
});

it("requireSameOrigin: another site, a look-alike or no Origin is 403, before the session is read", async () => {
  const { app, sessionUser } = appWith();

  for (const origin of ["https://evil.example", "https://books.example.evil.example", "http://books.example", "null", "", undefined]) {
    const res = await app.request("/live", from(origin), env);
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: { code: "FORBIDDEN" } });
  }
  expect(sessionUser).not.toHaveBeenCalled();
});

it("auth: a list runs in the order written, and stops at the first that turns away", async () => {
  const ran: string[] = [];
  const step = (name: string, pass = true) =>
    guard(
      [NotFound],
      createMiddleware<{ Variables: {} }>(async (c, next) => {
        ran.push(name);
        if (!pass) return c.json({}, 404);
        await next();
      }),
    );
  const app = createApp();
  registerEndpoint(
    app,
    "GET",
    "/steps",
    createHandler(
      { auth: [step("a"), allowAnonymous, step("b", false), step("c")], middleware: [step("d")], response },
      () => ok({ id: "x" }),
    ),
  );

  expect((await app.request("/steps", {}, env)).status).toBe(404);
  expect(ran).toEqual(["a", "b"]);
});

it("auth: the failures of every guard in a list are in the OpenAPI document", () => {
  const doc = openapiDocument(appWith().app, { title: "e2e", version: "0" });
  const live = doc.paths["/live"]?.get as { responses: object } | undefined;

  expect(Object.keys(live?.responses ?? {}).sort()).toEqual(["200", "401", "403"]);
});
