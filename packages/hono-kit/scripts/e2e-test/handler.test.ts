import { openapiDocument } from "hono-kit/openapi";
import { expect, it } from "vitest";
import { buildApp } from "#/main";
import { env } from "./bindings";
import { alice, appAs, request } from "./fixtures";

it("sends what the handler returns as 200 JSON, without the keys the response schema does not have", async () => {
  const res = await request(alice, "GET", "/tickets/t1");

  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ id: "t1", holder: "alice" });
});

it("sends err with the status it is declared under", async () => {
  const res = await request(alice, "GET", "/tickets/missing");

  expect(res.status).toBe(404);
  expect(await res.json()).toEqual({ error: { code: "NOT_FOUND", message: "Not found" } });
});

it("sends err with its details", async () => {
  const res = await request(alice, "POST", "/tickets/t1", { count: 5 });

  expect(res.status).toBe(409);
  expect(await res.json()).toEqual({
    error: { code: "SOLD_OUT", message: "Sold out", details: { left: 3 } },
  });
});

it("answers 422 for a failure declared under 422", async () => {
  const res = await request(alice, "POST", "/tickets/closed", { count: 1 });

  expect(res.status).toBe(422);
});

it("sends a body with a key named ok as it is, not as a Result", async () => {
  const res = await request(alice, "DELETE", "/tickets/plain");

  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ ok: false, id: "plain" });
});

it("sends the value of a function's ok, and the failure of its err", async () => {
  const closed = await request(alice, "DELETE", "/tickets/t1");
  const open = await request(alice, "DELETE", "/tickets/open");

  expect(closed.status).toBe(200);
  expect(await closed.json()).toEqual({ ok: false, id: "t1" });
  expect(open.status).toBe(422);
});

it("answers a code the guard has under another status with the status of whoever returned it", async () => {
  const handler = await request(alice, "DELETE", "/tickets/hidden");
  const guard = await appAs(alice).request("/tickets/t1", { method: "DELETE", headers: { "x-block": "1" } }, env);

  expect(handler.status).toBe(404);
  expect(guard.status).toBe(403);
  expect(await guard.json()).toEqual(await handler.json());
});

it("answers a failed input with ValidationError, its fields named", async () => {
  const res = await request(alice, "POST", "/tickets/t1", { count: 0 });

  expect(res.status).toBe(400);
  expect(await res.json()).toEqual({
    error: { code: "VALIDATION_ERROR", message: "Invalid request", details: { count: [expect.any(String)] } },
  });
});

it("answers a signed-out request with 401 as JSON", async () => {
  const res = await request(null, "GET", "/tickets/t1");

  expect(res.status).toBe(401);
  expect(await res.json()).toEqual({ error: { code: "UNAUTHORIZED", message: "Authentication required" } });
});

it("answers an unexpected error with 500 as JSON", async () => {
  const res = await request(alice, "GET", "/tickets/boom");

  expect(res.status).toBe(500);
  expect(await res.json()).toEqual({ error: { code: "INTERNAL", message: "Internal Server Error" } });
});

it("puts an API in the OpenAPI document with its failures, and leaves pages out", () => {
  const doc = openapiDocument(buildApp(), { title: "e2e", version: "0" }) as {
    paths: Record<string, Record<string, { responses: Record<string, unknown> }>>;
  };

  expect(Object.keys(doc.paths["/tickets/{id}"]?.get?.responses ?? {}).sort()).toEqual(["200", "400", "401", "404"]);
  expect(Object.keys(doc.paths["/tickets/{id}"]?.post?.responses ?? {}).sort()).toEqual(["200", "400", "401", "409", "422"]);
  expect(Object.keys(doc.paths["/tickets/{id}"]?.delete?.responses ?? {}).sort()).toEqual([
    "200",
    "400",
    "401",
    "403",
    "404",
    "422",
  ]);
  expect(doc.paths["/members/{id}"]).toBeUndefined();
  expect(doc.paths["/"]).toBeUndefined();
});
