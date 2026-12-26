/**
 * createHandler の型: API は成功の値・err・Result だけ、ページは Response だけを返せる。err に入れられるのは response と guard の失敗だけ。
 * c は RegisteredEnv（deps、now）と auth の currentUser、入力で型が付く
 */
import {
  allowAnonymous,
  createApp,
  createHandler,
  err,
  Forbidden,
  getCurrentUser,
  guard,
  NotFound,
  ok,
  optionalAuth,
  registerEndpoint,
  requireAuth,
  requireSameOrigin,
  type CurrentUser,
  type HandlerOptions,
  type RegisteredEnv,
} from "hono-kit";
import type { Context } from "hono";
import { defineMiddleware } from "hono/handler";
import { z } from "zod";

const ticket = z.object({ id: z.string() });
const Late = { code: "LATE", message: "Late", details: z.object({ by: z.number() }) } as const;
const Full = { code: "FULL", message: "Full" } as const;
const app = createApp();

// API: 成功の値をそのままと、response にある失敗の err を返せる
export const api = createHandler(
  { auth: requireAuth, param: z.object({ id: z.string() }), response: { 200: ticket, 404: NotFound, 409: [Late, Full] } },
  async (c, { param }) => {
    param.id satisfies string;
    c.req.valid("param").id satisfies string;
    c.var.currentUser satisfies CurrentUser;
    c.var.deps.db satisfies object;
    c.get("now") satisfies Date;
    if (param.id === "a") return err(NotFound.code);
    if (param.id === "b") return err({ code: Late.code, details: { by: 3 } });
    // guard の失敗も返せる（requireAuth の UNAUTHORIZED）
    if (param.id === "c") return err("UNAUTHORIZED");
    if (param.id === "d") return err(Full.code);
    return { id: param.id };
  },
);
registerEndpoint(app, "GET", "/tickets/:id", api);

createHandler(
  { auth: requireAuth, response: { 200: ticket, 404: NotFound } },
  // @ts-expect-error response に無い code は返せない
  async () => err("CONFLICT"),
);

createHandler(
  { auth: allowAnonymous, json: z.object({ n: z.number() }), response: { 200: ticket } },
  // @ts-expect-error ValidationError は入力の検査が返すもので、handler は返せない
  async () => err("VALIDATION_ERROR"),
);

createHandler(
  { auth: requireAuth, response: { 200: ticket, 409: Late } },
  // @ts-expect-error details を宣言した失敗は、details と一緒に返す
  async () => err(Late.code),
);

createHandler(
  { auth: requireAuth, response: { 200: ticket } },
  // @ts-expect-error ok の中身は response の形
  async () => ok({ name: "x" }),
);

createHandler(
  { auth: requireAuth, response: { 200: ticket } },
  // @ts-expect-error 成功の値は response の形
  async () => ({ name: "x" }),
);

// 関数の Result は、成功も失敗もそのまま返せる
const found = async (id: string) => (id === "" ? err(NotFound.code) : ok({ id }));
createHandler({ auth: requireAuth, response: { 200: ticket, 404: NotFound } }, async () => found("a"));
createHandler({ auth: requireAuth, response: { 200: ticket, 404: NotFound } }, async () => {
  const result = await found("a");
  if (!result.ok) return result;
  return { id: result.value.id };
});
createHandler(
  { auth: requireAuth, response: { 200: ticket } },
  // @ts-expect-error 関数の失敗（NOT_FOUND）を response に書いていない
  async () => found("a"),
);

// ok というキーを持つ成功の値。Result とは区別され、宣言にない err は、キーが重なっていても返せない
const flag = z.object({ ok: z.boolean() });
createHandler({ auth: requireAuth, response: { 200: flag } }, async () => ({ ok: false }));
createHandler(
  { auth: requireAuth, response: { 200: flag } },
  // @ts-expect-error NOT_FOUND を response に書いていない
  async () => err(NotFound.code),
);
createHandler(
  { auth: requireAuth, response: { 200: flag } },
  // @ts-expect-error Response も ok を持つが、返せない
  async (c) => c.json({ ok: true }),
);
// 何でも入るスキーマでも同じ
createHandler({ auth: requireAuth, response: { 200: z.unknown() } }, async () => ({ any: [1, "a"] }));
createHandler({ auth: requireAuth, response: { 200: z.any() } }, async () => "text");
createHandler(
  { auth: requireAuth, response: { 200: z.unknown() } },
  // @ts-expect-error NOT_FOUND を response に書いていない
  async () => err(NotFound.code),
);

// 番号: 200 は成功のスキーマ、ほかは 4xx と 5xx の失敗だけ
createHandler(
  // @ts-expect-error 201 に失敗は書けない
  { auth: requireAuth, response: { 200: ticket, 201: NotFound } },
  async () => ({ id: "x" }),
);
createHandler(
  // @ts-expect-error 303 も同じ
  { auth: requireAuth, response: { 200: ticket, 303: NotFound } },
  async () => ({ id: "x" }),
);
createHandler(
  // @ts-expect-error 200 はスキーマ
  { auth: requireAuth, response: { 200: NotFound } },
  async () => ({ id: "x" }),
);
createHandler(
  // @ts-expect-error 失敗の番号にスキーマは書けない
  { auth: requireAuth, response: { 200: ticket, 404: ticket } },
  async () => ({ id: "x" }),
);
createHandler(
  // @ts-expect-error 成功のない API はない
  { auth: requireAuth, response: { 404: NotFound } },
  async () => err(NotFound.code),
);
createHandler(
  // @ts-expect-error 1 つの宣言の中で、同じ code を 2 つの番号には書けない
  { auth: requireAuth, response: { 200: ticket, 404: NotFound, 409: [Full, NotFound] } },
  async () => ({ id: "x" }),
);
// kind（0.21 まで）が残った失敗は、宣言に書けない
const Old = { code: "OLD", kind: "conflict", message: "Old" } as const;
createHandler(
  // @ts-expect-error kind を消す
  { auth: requireAuth, response: { 200: ticket, 409: Old } },
  async () => ({ id: "x" }),
);
createHandler(
  // @ts-expect-error 配列の中でも同じ
  { auth: requireAuth, response: { 200: ticket, 409: [Full, Old] } },
  async () => ({ id: "x" }),
);
// @ts-expect-error guard の宣言でも同じ
guard({ 409: Old }, () => undefined);

// 0.21 までの failures が残っていたら、そこで止まる
createHandler(
  {
    auth: requireAuth,
    response: { 200: ticket },
    // @ts-expect-error failures を消して、response に番号と書く
    failures: [NotFound],
  },
  async () => ({ id: "x" }),
);
// ページでも同じ
createHandler(
  {
    auth: requireAuth,
    // @ts-expect-error failures を消す
    failures: [NotFound],
  },
  async (c) => c.body(null),
);

// response が間違っているとき、エラーは間違っている行だけに出る。auth にも、c と入力を使う handler の中にも出ない
createHandler(
  {
    auth: requireAuth,
    param: z.object({ id: z.string() }),
    // @ts-expect-error kind を消す
    response: { 200: ticket, 409: Old },
  },
  async (c, { param }) => {
    if (param.id === "") return err(Old.code);
    return { id: c.var.currentUser.id };
  },
);
createHandler(
  {
    auth: [requireSameOrigin(() => "https://example.com"), requireAuth],
    // @ts-expect-error 配列の中の kind を消す
    response: { 200: ticket, 409: [Full, Old] },
  },
  async (c) => ({ id: c.var.currentUser.id }),
);
createHandler(
  {
    auth: requireAuth,
    // @ts-expect-error 200 の下にスキーマを書く
    response: ticket,
    // @ts-expect-error failures を消す
    failures: [NotFound],
  },
  async (c) => {
    if (c.var.currentUser.id === "") return err(NotFound.code);
    return ok({ id: c.var.currentUser.id });
  },
);
createHandler(
  {
    auth: requireAuth,
    // @ts-expect-error 201 に失敗は書けない
    response: { 200: ticket, 201: NotFound },
  },
  async (c) => ({ id: c.var.currentUser.id }),
);
createHandler(
  {
    auth: requireAuth,
    // @ts-expect-error 同じ code を 2 つの番号には書けない
    response: { 200: ticket, 404: NotFound, 409: [Full, NotFound] },
  },
  async (c) => ({ id: c.var.currentUser.id }),
);
createHandler(
  {
    auth: requireAuth,
    // @ts-expect-error 失敗の番号にスキーマは書けない
    response: { 200: ticket, 404: ticket },
  },
  async (c) => ({ id: c.var.currentUser.id }),
);

// スプレッドで足した失敗も、型から抜けない
const common = { 404: NotFound } as const;
createHandler({ auth: requireAuth, response: { ...common, 200: ticket, 409: Full } }, async () =>
  Math.random() > 0.5 ? err(NotFound.code) : err(Full.code),
);
const wrong = { 201: NotFound } as const;
createHandler(
  // @ts-expect-error スプレッドで足しても、201 に失敗は書けない
  { auth: requireAuth, response: { ...wrong, 200: ticket } },
  async () => ({ id: "x" }),
);
createHandler(
  // @ts-expect-error 0.21 までの書き方（スキーマをじかに書く）
  { auth: requireAuth, response: ticket },
  async () => ({ id: "x" }),
);

createHandler(
  { auth: requireAuth, response: { 200: ticket } },
  // @ts-expect-error response を書いた handler は Response を返せない
  async (c) => c.json({ id: "x" }),
);

// ページ: Response だけを返せる
export const page = createHandler({ auth: allowAnonymous, param: z.object({ id: z.string() }) }, async (c, { param }) => {
  c.var.currentUser satisfies null;
  if (param.id === "x") return c.notFound();
  return c.render(<p>{param.id}</p>);
});
registerEndpoint(app, "GET", "/pages/:id", page);

// optionalAuth: 誰でも通すが、ログイン中なら currentUser に入る。null を見ずに id は読めない
createHandler({ auth: optionalAuth }, async (c) => {
  c.var.currentUser satisfies CurrentUser | null;
  // @ts-expect-error 未ログインなら null
  c.var.currentUser.id;
  return c.render(<p>{c.var.currentUser?.id ?? "guest"}</p>);
});

// @ts-expect-error path の :slug が param に無い
registerEndpoint(app, "GET", "/pages/:slug", page);

// @ts-expect-error response を書かない handler は Result を返せない
createHandler({ auth: allowAnonymous }, async () => ok({ id: "x" }));
// @ts-expect-error 値をそのまま返すこともできない
createHandler({ auth: allowAnonymous }, async () => ({ id: "x" }));

// @ts-expect-error auth は必須
createHandler({}, async (c) => c.body(null));

const tracing = defineMiddleware<{ Variables: { traceId: string } }>(async (_c, next) => next());
createHandler(
  // @ts-expect-error currentUser を決めない middleware は auth にならない
  { auth: tracing },
  async (c) => c.body(null),
);

// middleware の guard の失敗は、自動で宣言に足されて err に入れられる。middleware の Env も c に付く
const requireAdmin = guard({ 403: Forbidden }, (c) => {
  if (c.req.header("x-role") !== "admin") return err(Forbidden.code);
  return { role: "admin" as const };
});
export const admin = createHandler(
  { auth: requireAuth, middleware: [requireAdmin], response: { 200: ticket } },
  async (c) => {
    c.var.role satisfies "admin";
    if (c.var.currentUser.id === "x") return err("FORBIDDEN");
    return { id: "x" };
  },
);

// 宣言していない入力は読めない
createHandler({ auth: allowAnonymous }, async (c, input) => {
  // @ts-expect-error json を宣言していない
  void input.json;
  return c.body(null);
});

// 手で書いた handler は登録できない（auth の宣言が無い）
// @ts-expect-error createHandler で作ったものだけ
registerEndpoint(app, "GET", "/raw", async (c: { body: (b: null) => Response }) => c.body(null));

// auth の配列: 書いた順に動く。どれか 1 つが currentUser を決めればよく、それぞれの Env と失敗が合わさる
const sameOrigin = requireSameOrigin(() => "https://example.com");
export const listed = createHandler(
  { auth: [sameOrigin, requireAdmin, requireAuth], response: { 200: ticket } },
  async (c) => {
    c.var.currentUser satisfies CurrentUser;
    c.var.role satisfies "admin";
    c.var.deps.db satisfies object;
    if (c.var.currentUser.id === "x") return err("FORBIDDEN");
    if (c.var.currentUser.id === "y") return err("UNAUTHORIZED");
    return { id: "x" };
  },
);
registerEndpoint(app, "GET", "/listed", listed);
createHandler(
  { auth: [sameOrigin, requireAuth], response: { 200: ticket } },
  // @ts-expect-error どの guard の失敗でもない
  async () => err("NOT_FOUND"),
);

createHandler(
  // @ts-expect-error どれも currentUser を決めない
  { auth: [sameOrigin, tracing] },
  async (c) => c.body(null),
);
// auth が間違っていれば、auth の行にエラーが出る。response も間違っていれば、両方に出る
createHandler(
  {
    // @ts-expect-error currentUser を決めない
    auth: tracing,
    response: { 200: ticket },
  },
  async () => ({ id: "x" }),
);
createHandler(
  {
    // @ts-expect-error 型のない middleware
    auth: defineMiddleware(async (_c, next) => next()),
    response: { 200: ticket },
  },
  async () => ({ id: "x" }),
);
createHandler(
  {
    // @ts-expect-error currentUser を決めない
    auth: tracing,
    // @ts-expect-error kind を消す
    response: { 200: ticket, 409: Old },
  },
  async () => ({ id: "x" }),
);
// 型を HandlerOptions に広げた変数では、auth が何を決めるかわからない
const widened: HandlerOptions = { auth: tracing };
// @ts-expect-error auth の Env が any になる
createHandler(widened, async (c) => c.body(null));

// @ts-expect-error 空の配列は、誰が呼べるかを決めていない
createHandler({ auth: [] }, async (c) => c.body(null));
createHandler(
  // @ts-expect-error 型のない middleware が混ざると、c.var がすべて any になる
  { auth: [defineMiddleware(async (_c, next) => next()), requireAuth] },
  async (c) => c.body(null),
);

// guard: c.var に入る値の型は、戻り値から決まる
const user = guard({ 401: NotFound }, async (c) => {
  c.var.deps.db satisfies object;
  c.get("now") satisfies Date;
  c.req.param("id") satisfies string | undefined;
  const currentUser = await getCurrentUser(c);
  if (currentUser === null) return err(NotFound.code);
  return { currentUser, level: 3 };
});
createHandler({ auth: user, response: { 200: ticket } }, async (c) => {
  c.var.currentUser satisfies CurrentUser;
  c.var.level satisfies number;
  // @ts-expect-error guard が返していない
  void c.var.nope;
  return err(NotFound.code);
});

// 宣言にない失敗は返せない
// @ts-expect-error CONFLICT を宣言していない
guard({ 401: NotFound }, async () => err("CONFLICT"));
// 値も返す guard でも同じ
// @ts-expect-error CONFLICT を宣言していない
guard({ 401: NotFound }, async (c) => {
  if (c.req.path === "/") return err("CONFLICT");
  return { level: 1 };
});
// details を宣言した失敗は、details と一緒に返す
guard({ 409: Late }, () => err({ code: Late.code, details: { by: 1 } }));
// @ts-expect-error details がない
guard({ 409: Late }, () => err(Late.code));

// 番号の決まりは response と同じ。guard に成功のスキーマはないので、200 も書けない
// @ts-expect-error 201 に失敗は書けない
guard({ 201: NotFound }, () => undefined);
// @ts-expect-error 200 に失敗は書けない
guard({ 200: NotFound }, () => undefined);
// @ts-expect-error 同じ code を 2 つの番号には書けない
guard({ 403: Forbidden, 404: Forbidden }, () => undefined);

// Response や、object でない値は返せない（通過したことになってしまう）
// @ts-expect-error Response
guard({}, (c) => c.redirect("/login"));
// @ts-expect-error ok という名前は使えない（コピーした Result と区別できない）
guard({}, () => ({ ok: true }));
// @ts-expect-error false
guard({}, () => false);
const oldStyle = defineMiddleware<{ Variables: { role: string } }>(async (_c, next) => next());
// @ts-expect-error 0.21 までの書き方（失敗の配列と middleware）
guard([Forbidden], oldStyle);

// 関数の Result は、guard でもそのまま返せる。成功の中身が c.var に入る
const member = async (id: string) => (id === "" ? err(NotFound.code) : ok({ currentUser: null, member: { id } }));
createHandler({ auth: guard({ 404: NotFound }, () => member("a")), response: { 200: ticket } }, async (c) => {
  c.var.currentUser satisfies null;
  return { id: c.var.member.id };
});

// 何も返さない guard は、通すかどうかだけを決める。currentUser を設定しないので、それだけでは auth にならない
const closed = guard({ 403: Forbidden }, (c) => {
  if (c.req.query("closed") !== undefined) return err(Forbidden.code);
});
createHandler({ auth: [closed, requireAuth] }, async (c) => c.body(c.var.currentUser.id));
createHandler(
  // @ts-expect-error currentUser を設定しない
  { auth: closed },
  async (c) => c.body(null),
);
// 通すのに currentUser を設定しないことがある guard も、auth にならない
const sometimes = guard({}, async (c) => {
  const currentUser = await getCurrentUser(c);
  if (currentUser !== null) return { currentUser };
});
createHandler(
  // @ts-expect-error 設定しないことがある
  { auth: sometimes },
  async (c) => c.body(null),
);
createHandler({ auth: requireAuth, middleware: [guard({}, (c) => (c.req.path === "/" ? { tag: "a" } : undefined))] }, (c) => {
  c.var.tag satisfies string | undefined;
  // @ts-expect-error 設定しないことがある
  c.var.tag satisfies string;
  return c.body(null);
});
createHandler(
  // @ts-expect-error 戻り値が any なら、何を設定するかわからない
  { auth: guard({}, () => JSON.parse("{}")) },
  async (c) => c.body(null),
);

// 前の guard が設定した値は、c に型を書いて読む
const needsMember = guard({ 403: Forbidden }, (c: Context<RegisteredEnv & { Variables: { member: { id: string } } }>) => {
  if (c.var.member.id === "") return err(Forbidden.code);
});
createHandler({ auth: requireAuth, middleware: [needsMember] }, async (c) => c.body(null));

// handler と guard の両方にある code は、handler の宣言の形で返す
const LateHere = { code: "LATE", message: "Late" } as const;
const lateGuard = guard({ 409: Late }, () => undefined);
createHandler({ auth: [lateGuard, requireAuth], response: { 200: ticket, 422: LateHere } }, async () => err(LateHere.code));

// next() の後にも処理がある middleware は、普通の middleware のまま書ける
const timing = defineMiddleware<{ Variables: { started: number } }>(async (c, next) => {
  c.set("started", 1);
  await next();
  c.header("x-time", "1");
});
createHandler({ auth: requireAuth, middleware: [timing], response: { 200: ticket } }, async (c) => ({
  id: String(c.var.started satisfies number),
}));
