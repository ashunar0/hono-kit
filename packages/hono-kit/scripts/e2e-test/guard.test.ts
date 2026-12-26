import {
  allowAnonymous,
  createApp,
  createHandler,
  err,
  errorPage,
  fail,
  Forbidden,
  guard,
  httpError,
  ok,
  registerEndpoint,
  type CreatedHandler,
  type EndpointDeclaration,
} from "hono-kit";
import { openapiDocument } from "hono-kit/openapi";
import { defineMiddleware } from "hono/handler";
import { expect, it, vi } from "vitest";
import { z } from "zod";
import { env } from "./bindings";

const response = { 200: z.object({ id: z.string() }) };
const post = { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" };

const appOf = (handler: CreatedHandler<EndpointDeclaration>) => {
  const app = createApp();
  registerEndpoint(app, "POST", "/x", handler as never);
  return app;
};

it("sets what the guard returns in c.var, from its value or from a function's ok", async () => {
  const plain = guard({}, () => ({ name: "a" }));
  const result = guard({}, async () => ok({ other: "b" }));
  const nothing = guard({}, () => undefined);
  const app = appOf(
    createHandler({ auth: allowAnonymous, middleware: [plain, nothing, result], response }, (c) => ({
      id: `${c.var.currentUser} ${c.var.name} ${c.var.other}`,
    })),
  );

  expect(await (await app.request("/x", post, env)).json()).toEqual({ id: "null a b" });
});

it("answers the guard's err under its status, with its details", async () => {
  const Paused = { code: "PAUSED", message: "Paused", details: z.object({ until: z.number() }) } as const;
  const handler = vi.fn(() => ({ id: "x" }));
  const paused = guard({ 503: Paused }, () => err({ code: Paused.code, details: { until: 3 } }));
  const app = appOf(createHandler({ auth: [paused, allowAnonymous], response }, handler));
  const res = await app.request("/x", post, env);

  expect(res.status).toBe(503);
  expect(await res.json()).toEqual({ error: { code: "PAUSED", message: "Paused", details: { until: 3 } } });
  expect(handler).not.toHaveBeenCalled();
});

it("runs auth, middleware, the input's validation and the handler in this order", async () => {
  const ran: string[] = [];
  const step = (name: string) =>
    guard({}, () => {
      ran.push(name);
    });
  const around = defineMiddleware<{ Variables: {} }>(async (_c, next) => {
    ran.push("before");
    await next();
    ran.push("after");
  });
  const json = z.object({ n: z.number().optional() }).refine(() => ran.push("input") > 0);
  const app = appOf(
    createHandler(
      { auth: [step("auth"), allowAnonymous], middleware: [around, step("middleware")], json, response },
      () => {
        ran.push("handler");
        return { id: "x" };
      },
    ),
  );

  expect((await app.request("/x", post, env)).status).toBe(200);
  expect(ran).toEqual(["auth", "before", "middleware", "input", "handler", "after"]);
});

it("lists a failure the guard and the handler both declare once in the OpenAPI document", () => {
  const owner = guard({ 403: Forbidden }, () => undefined);
  const app = appOf(
    createHandler({ auth: [owner, allowAnonymous], response: { ...response, 403: Forbidden } }, () => ({ id: "x" })),
  );
  const doc = openapiDocument(app, { title: "e2e", version: "0" });

  expect(doc.paths["/x"]?.post).toMatchObject({
    responses: {
      "403": {
        description: Forbidden.message,
        content: {
          "application/json": {
            schema: { properties: { error: { properties: { code: { enum: ["FORBIDDEN"] } } } } },
          },
        },
      },
    },
  });
});

it("shows a page's error page for a guard's err", async () => {
  const app = createApp().use(
    "*",
    errorPage((failure) => `<h1>${failure.status} ${failure.code}</h1>`),
  );
  const shut = guard({ 403: Forbidden }, () => err(Forbidden.code));
  registerEndpoint(app, "GET", "/page", createHandler({ auth: [shut, allowAnonymous] }, (c) => c.body("in")));
  const res = await app.request("/page", {}, env);

  expect(res.status).toBe(403);
  expect(await res.text()).toBe("<h1>403 FORBIDDEN</h1>");
});

// The types stop these. What gets past them (an any) must not let the request through, or send something else
it("answers 500 when a guard returns what is not allowed, without running the handler", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const handler = vi.fn(() => ({ id: "x" }));
  for (const returned of [false, null, "x", new Response("no"), err("UNDECLARED")]) {
    const broken = guard({}, () => returned as never);
    const app = appOf(createHandler({ auth: [broken as never, allowAnonymous], response }, handler));
    expect((await app.request("/x", post, env)).status).toBe(500);
  }
  expect(handler).not.toHaveBeenCalled();
  log.mockRestore();
});

// A copy of a Result has lost its mark (a spread, structuredClone, the RPC of a Durable Object, JSON)
it.each([
  ["a spread err", () => ({ ...err(Forbidden.code) })],
  ["a structuredClone of an err", () => structuredClone(err(Forbidden.code))],
  ["an err through JSON", () => JSON.parse(JSON.stringify(err(Forbidden.code)))],
  ["an err with no error through JSON", () => JSON.parse(JSON.stringify(err(undefined)))],
  ["a spread ok", () => ({ ...ok({ name: "a" }) })],
  ["a structuredClone of an ok", () => structuredClone(ok({ name: "a" }))],
  ["an ok through JSON", () => JSON.parse(JSON.stringify(ok({ name: "a" })))],
  ["an err inside an ok", () => ok(err(Forbidden.code))],
  ["a failure without err()", () => Forbidden],
  ["an error that was not thrown", () => fail(httpError("NO", 403, "No"))],
  ["a list", () => [err(Forbidden.code)]],
])("answers 500 when a guard returns %s, without running the handler", async (_name, returned) => {
  const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const handler = vi.fn(() => ({ id: "x" }));
  const broken = guard({ 403: Forbidden }, () => returned() as never);
  const app = appOf(createHandler({ auth: [broken as never, allowAnonymous], response }, handler));

  expect((await app.request("/x", post, env)).status).toBe(500);
  expect(handler).not.toHaveBeenCalled();
  log.mockRestore();
});

it("answers 500 when an API's handler returns a Response or an undeclared err", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const flag = { 200: z.object({ ok: z.boolean() }) };
  for (const returned of [new Response("{}"), err("UNDECLARED")]) {
    const app = appOf(createHandler({ auth: allowAnonymous, response: flag }, () => returned as never));
    expect((await app.request("/x", post, env)).status).toBe(500);
  }
  log.mockRestore();
});
