import { createClient } from "hono-kit/client";
import { expect, it } from "vitest";
import type { AppType } from "#/routes.gen";
import { env } from "./bindings";
import { alice, appAs } from "./fixtures";

const clientOf = (user: typeof alice | null) =>
  createClient<AppType>("http://localhost", {
    fetch: (input: string | URL | Request, init?: RequestInit) => appAs(user).request(input, init, env),
  });

it("gives the success as data", async () => {
  const api = clientOf(alice);
  const created = await api.notes.$post();
  if (created.error) throw new Error(created.error.message);

  const { data, error } = await api.notes[":id"].$get({ param: { id: created.data.id } });
  expect(error).toBeNull();
  expect(data?.id).toBe(created.data.id);
});

it("gives the failures of hono-kit as error, with their status", async () => {
  const missing = await clientOf(alice).notes[":id"].$get({ param: { id: "nowhere" } });
  expect(missing).toEqual({
    data: null,
    error: { code: "NOT_FOUND", message: "Not found", status: 404 },
  });

  const signedOut = await clientOf(null).notes[":id"].$get({ param: { id: "nowhere" } });
  expect(signedOut.error).toMatchObject({ code: "UNAUTHORIZED", status: 401 });
});
