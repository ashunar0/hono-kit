import { expect, it } from "vitest";
import { buildApp, makeDeps } from "#/main";
import { alice, appAs } from "./fixtures";
import { env } from "./bindings";

const get = (path: string) => appAs(alice).request(path, {}, env);

it("draws a page in the layout of src/pages, with the doctype", async () => {
  const res = await get("/");

  expect(res.status).toBe(200);
  expect(await res.text()).toBe("<!DOCTYPE html><html><body><h1>Home</h1></body></html>");
});

it("draws a nested layout inside the outer one", async () => {
  const res = await get("/admin");

  expect(await res.text()).toBe("<!DOCTYPE html><html><body><nav>admin</nav><h1>Admin</h1></body></html>");
});

it("gives the page its input and the signed-in user", async () => {
  const res = await get("/members/bob");

  expect(await res.text()).toContain("<h1>bob seen by alice</h1>");
});

it("gives a layout the signed-in user from c.var.currentUser", async () => {
  expect(await (await get("/account")).text()).toBe(
    "<!DOCTYPE html><html><body><header>alice</header><h1>Account</h1></body></html>",
  );
});

it("gives an optionalAuth page the signed-in user, or null when signed out", async () => {
  expect(await (await get("/welcome")).text()).toContain("<h1>Welcome, alice</h1>");
  expect(await (await appAs(null).request("/welcome", {}, env)).text()).toContain("<h1>Welcome, guest</h1>");
});

it("answers a URL no page has with the 404 page, in the layout, with the signed-in user", async () => {
  const res = await get("/nowhere");

  expect(res.status).toBe(404);
  expect(await res.text()).toBe(
    "<!DOCTYPE html><html><body><h1>Page not found</h1><p>Signed in as alice</p></body></html>",
  );
});

it("sets currentUser to null on the 404 page when signed out", async () => {
  const res = await appAs(null).request("/nowhere", {}, env);

  expect(res.status).toBe(404);
  expect(await res.text()).toBe("<!DOCTYPE html><html><body><h1>Page not found</h1></body></html>");
});

it("answers the 404 page in an app whose deps have no sessionUser", async () => {
  const app = buildApp(
    (...args: Parameters<typeof makeDeps>) =>
      ({ ...makeDeps(...args), sessionUser: undefined }) as unknown as ReturnType<typeof makeDeps>,
  );
  const res = await app.request("/nowhere", {}, env);

  expect(res.status).toBe(404);
  expect(await res.text()).toBe("<!DOCTYPE html><html><body><h1>Page not found</h1></body></html>");
});

it("answers c.notFound() of a page with the 404 page", async () => {
  const res = await get("/members/missing");

  expect(res.status).toBe(404);
  expect(await res.text()).toContain("Page not found");
});

it("answers a URL under the top segments of src/routes with the JSON 404", async () => {
  const res = await get("/tickets/t1/nowhere");

  expect(res.status).toBe(404);
  expect(await res.json()).toEqual({ error: { code: "NOT_FOUND", message: "Not found" } });
});
