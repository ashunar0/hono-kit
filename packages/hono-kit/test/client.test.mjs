/**
 * hono-kit/client の createClient。通信は hc のまま、param の値を URL エンコードし、返るものを { data, error } にする。
 * サーバーは素の Hono で、hono-kit と同じ形の失敗（{ error: { code, message, details? } }）を返す。型は e2e の client.typetest.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { Hono } from "hono";
import { createClient } from "../src/client.ts";

const failure = (code, details) => ({
  error: { code, message: `message of ${code}`, ...(details && { details }) },
});

const app = new Hono()
  .get("/events/:id", (c) =>
    c.json({ id: c.req.param("id"), tag: c.req.query("tag"), by: c.req.header("x-user") }),
  )
  .post("/events/:id/join", async (c) => {
    const { count } = await c.req.json();
    return count > 3 ? c.json(failure("EVENT_FULL", { left: 3 }), 409) : c.json({ count }, 201);
  })
  .delete("/events/:id", (c) => c.body(null, 204))
  .get("/null", (c) => c.json(null))
  .get("/problem", (c) => c.body('{"id":"x"}', 200, { "Content-Type": "application/vnd.api+json; charset=utf-8" }));

const viaApp = (input, init) => app.request(input, init);
const api = createClient("http://x", { fetch: viaApp, headers: { "x-user": "alice" } });

/** どのリクエストにもこの Response（か例外）を返すサーバー */
const answering = (answer) => createClient("http://x", { fetch: async () => answer() });

test("成功は data。引数と headers は hc のまま渡る", async () => {
  assert.deepEqual(await api.events[":id"].$get({ param: { id: "a" }, query: { tag: "t" } }), {
    data: { id: "a", tag: "t", by: "alice" },
    error: null,
  });
  const other = await api.events[":id"].$get({ param: { id: "a" } }, { headers: { "x-user": "bob" } });
  assert.equal(other.data.by, "bob");
  assert.deepEqual(await api.events[":id"].join.$post({ param: { id: "a" }, json: { count: 1 } }), {
    data: { count: 1 },
    error: null,
  });
  assert.deepEqual(await api.problem.$get(), { data: { id: "x" }, error: null });
});

test("本文の無い成功（204）と null の JSON は data が null", async () => {
  assert.deepEqual(await api.events[":id"].$delete({ param: { id: "a" } }), { data: null, error: null });
  assert.deepEqual(await api.null.$get(), { data: null, error: null });
});

test("宣言した失敗は error。status と details が付く", async () => {
  assert.deepEqual(await api.events[":id"].join.$post({ param: { id: "a" }, json: { count: 9 } }), {
    data: null,
    error: { code: "EVENT_FULL", message: "message of EVENT_FULL", details: { left: 3 }, status: 409 },
  });
});

test("リクエストを送らないもの（$url、$path、$ws）は、返るものが hc のまま", () => {
  const opened = [];
  const ws = createClient("http://x", { webSocket: (url) => (opened.push(url), "socket") });
  assert.equal(String(api.events[":id"].$url({ param: { id: "a" } })), "http://x/events/a");
  assert.equal(api.events[":id"].$path({ param: { id: "a" } }), "/events/a");
  assert.equal(ws.events.$ws(), "socket");
  assert.deepEqual(opened, ["ws://x/events"]);
});

// /materials/:id のほかに、値を間違って埋め込むと届いてしまうパスを並べる
const materials = new Hono()
  .get("/api/groups", (c) => c.json("groups"))
  .get("/api/materials", (c) => c.json("all"))
  .get("/api/materials/:id/meta", (c) => c.json("meta"))
  .get("/api/materials/:id", (c) => c.json(c.req.param()))
  .get("/api/pages/:n{[0-9]+}", (c) => c.json(c.req.param()))
  .get("/api/pages/:n{[0-9]+}/meta", (c) => c.json("meta"))
  .get("/api/files", (c) => c.json("all"))
  .get("/api/files/:path{.+}", (c) => c.json(c.req.param()))
  .get("/api/tags/:tag?", (c) => c.json(c.req.param()));

/** materials の client と、送った URL のパス */
const recording = () => {
  const paths = [];
  const { api } = createClient("http://x", {
    fetch: (input, init) => {
      const request = new Request(input, init);
      const { pathname, search, hash } = new URL(request.url);
      paths.push(pathname + search + hash);
      return materials.request(request);
    },
  });
  return { api, paths };
};

const PLAIN = ["a", "日本 語", "%", "%25", "a%2Fb", "%2e%2e", "a?x=1", "a#b", "a+b&c=d", "$&", ":id", "...", "a\\b", "é"];

test("param の値はエンコードされ、サーバーで元の文字列に戻る。$url、$path、$ws も同じパスになる", async () => {
  const { api, paths } = recording();
  const opened = [];
  const ws = createClient("http://x", { webSocket: (url) => void opened.push(url) });
  for (const id of [...PLAIN, "a/b", "../groups", "a/meta", "/"]) {
    const args = { param: { id } };
    const path = `/api/materials/${encodeURIComponent(id)}`;
    assert.deepEqual(await api.materials[":id"].$get(args), { data: { id }, error: null });
    assert.equal(paths.at(-1), path);
    assert.equal(api.materials[":id"].$path(args), path);
    assert.equal(api.materials[":id"].$url(args).href, `http://x${path}`);
    ws.api.materials[":id"].$ws(args);
    assert.equal(opened.at(-1), `ws://x${path}`);
    assert.deepEqual(args, { param: { id } });
  }
});

test("複数の区間にまたがる param（:path{.+}）は、/ を残して区間ごとにエンコードする", async () => {
  const { api, paths } = recording();
  const file = api.files[":path{.+}"];
  for (const path of [...PLAIN, "a/b/c.png", "日本 語/a%2Fb/x?y", "a//b", "a/"]) {
    assert.deepEqual(await file.$get({ param: { path } }), { data: { path }, error: null });
    assert.equal(paths.at(-1), `/api/files/${path.split("/").map(encodeURIComponent).join("/")}`);
    assert.equal(file.$path({ param: { path } }), paths.at(-1));
  }
});

test("正規表現の付いた param でも、/ に一致しないものは / をエンコードする", async () => {
  const { api, paths } = recording();
  assert.deepEqual((await api.pages[":n{[0-9]+}"].$get({ param: { n: "1" } })).data, { n: "1" });
  const { error } = await api.pages[":n{[0-9]+}"].$get({ param: { n: "1/meta" } });
  assert.equal(error.status, 404);
  assert.equal(paths.at(-1), "/api/pages/1%2Fmeta");
});

test("別の URL になる param の値は送らず INVALID_PARAM。$url、$path、$ws は例外にする", async () => {
  const { api, paths } = recording();
  const cases = [
    ...["", ".", "..", "\ud800", undefined, null].map((id) => [api.materials[":id"], { id }]),
    ...["", ".", "..", "../groups", "a/../../groups", "a/."].map((path) => [api.files[":path{.+}"], { path }]),
    ...["", ".."].map((tag) => [api.tags[":tag?"], { tag }]),
  ];
  for (const [endpoint, param] of cases) {
    const { data, error } = await endpoint.$get({ param });
    const label = JSON.stringify(param);
    assert.equal(data, null, label);
    assert.equal(error?.code, "INVALID_PARAM", label);
    assert.match(error.message, /"(id|path|tag)"/);
    assert.equal("status" in error, false);
    for (const method of ["$url", "$path", "$ws"]) assert.throws(() => endpoint[method]({ param }), TypeError, label);
  }
  assert.deepEqual(paths, []);
});

test("省略できる param（:tag?）の undefined は、その区間を省く", async () => {
  const { api, paths } = recording();
  assert.deepEqual((await api.tags[":tag?"].$get({ param: { tag: undefined } })).data, {});
  assert.deepEqual((await api.tags[":tag?"].$get({ param: { tag: "a/b" } })).data, { tag: "a/b" });
  assert.deepEqual(paths, ["/api/tags", "/api/tags/a%2Fb"]);
});

test("client や途中のパスを await しても、リクエストは送られない", async () => {
  let sent = 0;
  const client = createClient("http://x", { fetch: async () => (sent++, new Response()) });
  await client;
  await client.events;
  assert.equal(sent, 0);
});

test("API の形でない応答は UNEXPECTED_RESPONSE。成功の番号でも data にしない", async () => {
  const json = { "Content-Type": "application/json" };
  const cases = [
    [502, "<h1>Bad Gateway</h1>", { "Content-Type": "text/html" }],
    [200, "<!doctype html>", { "Content-Type": "text/html" }],
    [200, "123", { "Content-Type": "text/plain" }],
    [200, "", json],
    [200, '{"id":', json],
    [500, "<h1>", json],
    [400, '{"message":"no error"}', json],
    [400, '{"error":"text"}', json],
    [400, '{"error":null}', json],
    [400, "null", json],
    [400, '{"error":{"code":1,"message":"m"}}', json],
    [500, null, {}],
  ];
  for (const [status, body, headers] of cases) {
    const { data, error } = await answering(() => new Response(body, { status, headers })).x.$get();
    assert.equal(data, null, body);
    assert.equal(error.code, "UNEXPECTED_RESPONSE", body);
    assert.equal(error.status, status, body);
  }
});

test("JSON でない応答は読まずに閉じる（終わらないストリームで待ち続けない）", async () => {
  let closed = false;
  const stream = new ReadableStream({ cancel: () => void (closed = true) });
  const { error } = await answering(
    () => new Response(stream, { headers: { "Content-Type": "text/event-stream" } }),
  ).x.$get();
  assert.equal(error.code, "UNEXPECTED_RESPONSE");
  assert.equal(closed, true);
});

test("通信の失敗は NETWORK_ERROR。status は無く、元の例外は cause", async () => {
  const thrown = new TypeError("Failed to fetch");
  const reply = await answering(() => {
    throw thrown;
  }).x.$get();
  assert.deepEqual(reply, {
    data: null,
    error: { code: "NETWORK_ERROR", message: "Failed to fetch", cause: thrown },
  });
  assert.equal("status" in reply.error, false);

  // 応答の途中で切れたときも、本文がおかしいのではなく通信の失敗
  const cut = new ReadableStream({ start: (controller) => controller.error(new TypeError("terminated")) });
  const { error } = await answering(
    () => new Response(cut, { headers: { "Content-Type": "application/json" } }),
  ).x.$get();
  assert.equal(error.code, "NETWORK_ERROR");
});

/** 本物の fetch と同じく、signal が中断されるまで終わらない */
const hanging = (_input, init) =>
  new Promise((_resolve, reject) => {
    const stop = () => reject(init.signal.reason);
    if (init.signal.aborted) stop();
    else init.signal.addEventListener("abort", stop);
  });

test("AbortSignal で止めると ABORTED。client と呼び出しのどちらに渡しても、理由が何でも同じ", async () => {
  for (const reason of [undefined, "left the page", new Error("mine")]) {
    const controller = new AbortController();
    const init = { signal: controller.signal };
    const replies = [
      createClient("http://x", { fetch: hanging }).x.$get(undefined, { init }),
      createClient("http://x", { fetch: hanging, init }).x.$get(),
    ];
    controller.abort(reason);
    for (const { data, error } of await Promise.all(replies)) {
      assert.equal(data, null);
      assert.equal(error.code, "ABORTED");
      assert.equal(error.cause, controller.signal.reason);
    }
  }
});

test("時間切れ（AbortSignal.timeout）は ABORTED ではなく NETWORK_ERROR", async () => {
  // AbortSignal.timeout のタイマーはプロセスを待たせないので、その間だけ待たせる
  const alive = setTimeout(() => {}, 5000);
  const { error } = await createClient("http://x", { fetch: hanging }).x.$get(undefined, {
    init: { signal: AbortSignal.timeout(5) },
  });
  clearTimeout(alive);
  assert.equal(error.code, "NETWORK_ERROR");
  assert.equal(error.cause.name, "TimeoutError");
});

test("ブラウザで使うので、実行時に import するのは hono/client だけ", () => {
  const source = fs.readFileSync(new URL("../src/client.ts", import.meta.url), "utf8");
  const imported = [...source.matchAll(/^import (?!type )[^;]*? from "([^"]+)"/gm)].map(([, from]) => from);
  assert.deepEqual(imported, ["hono/client"]);
});
