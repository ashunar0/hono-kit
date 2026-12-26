import { Hono } from "hono";
import { hc } from "hono/client";
import { createClient, type DataReply } from "hono-kit/client";
import type { AppType } from "./routes.gen";

// hono-kit と同じ形の失敗を返す、素の Hono のアプリ。hono-kit の handler の書き方には寄らない
const app = new Hono()
  .get("/events/:id", (c) => {
    if (c.req.query("missing")) {
      return c.json({ error: { code: "NOT_FOUND" as const, message: "Not found" } }, 404);
    }
    return c.json({ id: "x", seats: 3 }, 200);
  })
  .post("/events/:id/join", (c) => {
    if (c.req.query("full")) {
      return c.json({ error: { code: "EVENT_FULL" as const, message: "Full", details: { left: 0 } } }, 409);
    }
    if (c.req.query("cancelled")) {
      return c.json({ error: { code: "EVENT_CANCELLED" as const, message: "Cancelled" } }, 409);
    }
    return c.json({ ticket: "t" }, 201);
  })
  .delete("/events/:id", (c) => c.body(null, 204))
  .get("/no-status", (c) => c.json({ name: "x" }))
  .get("/text", (c) => c.text("hello", 200))
  .get("/plain", () => new Response("{}"));

type App = typeof app;
const api = createClient<App>("/");

/** 2 つの型が同じか（any も見分ける） */
type Same<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

export async function join() {
  const { data, error } = await api.events[":id"].join.$post({ param: { id: "x" } });

  // @ts-expect-error error を確かめるまで、data は null かもしれない
  void data.ticket;

  if (error) {
    true satisfies Same<
      typeof error.code,
      | "EVENT_FULL"
      | "EVENT_CANCELLED"
      | "INTERNAL"
      | "UNEXPECTED_RESPONSE"
      | "NETWORK_ERROR"
      | "ABORTED"
      | "INVALID_PARAM"
    >;
    error.message satisfies string;
    if (error.code === "EVENT_FULL") {
      true satisfies Same<typeof error.status, 409>;
      true satisfies Same<typeof error.details, { left: number }>;
    }
    if (error.code === "EVENT_CANCELLED") {
      true satisfies Same<typeof error.status, 409>;
      // @ts-expect-error details を宣言していない失敗には details が無い
      void error.details;
    }
    if (error.code === "UNEXPECTED_RESPONSE") {
      true satisfies Same<typeof error.status, number>;
    }
    if (error.code === "NETWORK_ERROR" || error.code === "ABORTED") {
      true satisfies Same<typeof error.status, undefined>;
      true satisfies Same<typeof error.cause, unknown>;
    }
    // @ts-expect-error この API が宣言していない code とは比べられない
    if (error.code === "NOT_FOUND") return;
    return;
  }
  true satisfies Same<typeof data, { ticket: string }>;
}

export async function successes() {
  const removed = await api.events[":id"].$delete({ param: { id: "x" } });
  if (!removed.error) true satisfies Same<typeof removed.data, null>;

  const noStatus = await api["no-status"].$get();
  if (!noStatus.error) true satisfies Same<typeof noStatus.data, { name: string }>;

  // JSON でない成功は data にならない。hc を直接使う
  const text = await api.text.$get();
  if (!text.error) true satisfies Same<typeof text.data, never>;

  // 応答を宣言していない handler（Response をそのまま返す）は、中身がわからない
  const plain = await api.plain.$get();
  if (!plain.error) true satisfies Same<typeof plain.data, unknown>;
}

// API を知らないコンポーネントには、値の型だけを書いた関数として渡せる
export async function asDataReply() {
  const onJoin: (id: string) => Promise<DataReply<{ ticket: string }>> = (id) =>
    api.events[":id"].join.$post({ param: { id } });

  const { data, error } = await onJoin("x");
  if (error) {
    true satisfies Same<typeof error.status, number | undefined>;
    true satisfies Same<typeof error.details, unknown>;
    return;
  }
  true satisfies Same<typeof data, { ticket: string }>;

  const join = () => api.events[":id"].join.$post({ param: { id: "x" } });
  // @ts-expect-error API が返す値の型が違う
  join satisfies () => Promise<DataReply<{ seat: number }>>;
}

export function sameAsHc() {
  const raw = hc<App>("/");
  true satisfies Same<
    Parameters<(typeof api.events)[":id"]["$get"]>,
    Parameters<(typeof raw.events)[":id"]["$get"]>
  >;
  true satisfies Same<(typeof api.events)[":id"]["$url"], (typeof raw.events)[":id"]["$url"]>;
  api.events[":id"].$path({ param: { id: "x" } }) satisfies "/events/x";

  // @ts-expect-error param が要る
  void api.events[":id"].$get();
  // @ts-expect-error 無いパス
  void api.nowhere;
}

// hnk prepare が書く AppType でも同じ
export async function withAppType() {
  const { data, error } = await createClient<AppType>("/").notes[":id"].$get({ param: { id: "x" } });

  if (error) {
    if (error.code === "NOT_FOUND") true satisfies Same<typeof error.status, 404>;
    if (error.code === "UNAUTHORIZED") true satisfies Same<typeof error.status, 401>;
    if (error.code === "VALIDATION_ERROR") error.details satisfies Record<string, string[]>;
    return;
  }
  data.createdAt satisfies number;
}
