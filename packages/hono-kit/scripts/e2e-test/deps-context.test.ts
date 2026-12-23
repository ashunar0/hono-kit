import { createApp, type DepsContext } from "hono-kit";
import { expect, it, vi } from "vitest";
import { makeDeps } from "#/main";
import { env } from "./bindings";

/** makeDeps takes the bindings on Workers and nothing on Node */
const deps = () => (makeDeps as (bindings: typeof env) => ReturnType<typeof makeDeps>)(env);

/** An app whose deps start this work, as a part that sends after the response does */
const appThatStarts = (work: () => Promise<unknown>) =>
  createApp({
    makeDeps: (_env, { waitUntil }: DepsContext) => {
      waitUntil(work());
      return deps();
    },
  }).get("/", (c) => c.text("answered"));

it("makeDeps: waitUntil hands the work to the context of the request, even taken out of ctx", async () => {
  const kept: Promise<unknown>[] = [];
  // Like Workers' own, it must be called on its object
  class Context {
    #kept = kept;
    props = {};
    waitUntil(work: Promise<unknown>) {
      this.#kept.push(work);
    }
    passThroughOnException() {}
  }

  const app = appThatStarts(() => Promise.resolve("sent"));
  const res = await app.fetch(new Request("http://localhost/"), env, new Context());

  expect(await res.text()).toBe("answered");
  expect(await Promise.all(kept)).toEqual(["sent"]);
});

it("makeDeps: without a context the work runs, and a failure is logged instead of stopping the process", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  let sent = false;

  await appThatStarts(async () => (sent = true)).request("/", {}, env);
  const res = await appThatStarts(() => Promise.reject(new Error("not sent"))).request("/", {}, env);

  expect(sent).toBe(true);
  expect(res.status).toBe(200);
  await vi.waitFor(() => expect(log).toHaveBeenCalledOnce());
  expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toMatchObject({ kind: "unhandled", waitUntil: "/" });
  log.mockRestore();
});
