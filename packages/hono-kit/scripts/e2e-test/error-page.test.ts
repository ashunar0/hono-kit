import { createApp, errorPage, type SessionUser } from "hono-kit";
import { expect, it } from "vitest";
import { makeDeps } from "#/main";
import { registerRoutes } from "#/routes.gen";
import { alice } from "./fixtures";
import { env } from "./bindings";

/** The template's app with an error page: signed out goes to /login, the rest is a page */
const appWithErrorPage = (user: SessionUser | null) => {
  const app = createApp({
    makeDeps: (...args: Parameters<typeof makeDeps>) => ({ ...makeDeps(...args), sessionUser: () => Promise.resolve(user) }),
  }).use(
    "*",
    errorPage((failure) =>
      failure.status === 401 ? { redirect: "/login" } : `<h1>${failure.status} ${failure.code}</h1>`,
    ),
  );
  registerRoutes(app);
  return app;
};

const html = { Accept: "text/html" };
const get = (user: SessionUser | null, path: string, headers: Record<string, string>) =>
  appWithErrorPage(user).request(path, { headers }, env);

it("shows the page for a declared failure", async () => {
  const res = await get(alice, "/pages/missing", html);

  expect(res.status).toBe(404);
  expect(res.headers.get("Content-Type")).toMatch(/^text\/html/);
  expect(await res.text()).toBe("<h1>404 NOT_FOUND</h1>");
});

it("shows the page for an unexpected error", async () => {
  const res = await get(alice, "/pages/boom", html);

  expect(res.status).toBe(500);
  expect(await res.text()).toBe("<h1>500 INTERNAL</h1>");
});

it("sends a signed-out visitor to /login", async () => {
  const res = await get(null, "/pages/missing", html);

  expect(res.status).toBe(303);
  expect(res.headers.get("Location")).toBe("/login");
});

it("still answers JSON to whoever asks for JSON", async () => {
  const res = await get(alice, "/pages/missing", { Accept: "application/json" });

  expect(res.status).toBe(404);
  expect(await res.json()).toEqual({ error: { code: "NOT_FOUND", message: "Not found" } });
});

it("answers JSON from an endpoint that returns no HTML, even to a browser", async () => {
  const res = await get(alice, "/notes/x", html);

  expect(res.headers.get("Content-Type")).toMatch(/^application\/json/);
});

it("shows the page for a failure of a page's auth, whatever the request accepts", async () => {
  const res = await get(null, "/members/bob", { Accept: "application/json" });

  expect(res.status).toBe(303);
  expect(res.headers.get("Location")).toBe("/login");
});

it("shows the page for a failed input of a page", async () => {
  const res = await get(alice, "/members/x", {});

  expect(res.status).toBe(400);
  expect(await res.text()).toBe("<h1>400 VALIDATION_ERROR</h1>");
});

it("shows the page for an unexpected error of a page", async () => {
  const res = await get(alice, "/members/boom", {});

  expect(res.status).toBe(500);
  expect(await res.text()).toBe("<h1>500 INTERNAL</h1>");
});

it("answers JSON from a createHandler API, even to a browser", async () => {
  const res = await get(alice, "/tickets/missing", html);

  expect(res.status).toBe(404);
  expect(res.headers.get("Content-Type")).toMatch(/^application\/json/);
});

it("answers with what the error page returns, at the failure's status", async () => {
  const app = createApp({
    makeDeps: (...args: Parameters<typeof makeDeps>) => ({ ...makeDeps(...args), sessionUser: () => Promise.resolve(alice) }),
  }).use(
    "*",
    // c.render(...) in an app: c already has the failure's status
    errorPage((failure, c) => c.html(`<main>${failure.code}</main>`)),
  );
  registerRoutes(app);
  const res = await app.request("/pages/missing", { headers: html }, env);

  expect(res.status).toBe(404);
  expect(await res.text()).toBe("<main>NOT_FOUND</main>");
});

it("draws the error page in the layout with currentUser null when the guard stopped the request", async () => {
  const app = createApp({
    makeDeps: (...args: Parameters<typeof makeDeps>) => ({ ...makeDeps(...args), sessionUser: () => Promise.resolve(null) }),
  }).use(
    "*",
    errorPage((failure, c) => c.render(`${failure.status} ${failure.code}`)),
  );
  registerRoutes(app);
  const res = await app.request("/account", { headers: html }, env);

  expect(res.status).toBe(401);
  expect(await res.text()).toBe(
    "<!DOCTYPE html><html><body><header>signed out</header>401 UNAUTHORIZED</body></html>",
  );
});
