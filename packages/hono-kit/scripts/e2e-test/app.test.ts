import { expect, it } from "vitest";
import { alice, request } from "./fixtures";

// Replaces the template's test: with src/pages/_not-found.tsx, a path no endpoint has is the 404 page,
// except under the top segments of src/routes
it("answers 404 for a path under src/routes that no endpoint has, as JSON like any other failure", async () => {
  const res = await request(alice, "GET", "/notes/x/nowhere");

  expect(res.status).toBe(404);
  expect(await res.json()).toEqual({ error: { code: "NOT_FOUND", message: "Not found" } });
});
