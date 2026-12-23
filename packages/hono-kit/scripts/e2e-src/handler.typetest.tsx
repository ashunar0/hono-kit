/**
 * createHandler の型: API は Result だけ、ページは Response だけを返せる。err に入れられるのは failures と guard の失敗だけ。
 * c は RegisteredEnv（deps、now）と auth の currentUser、入力で型が付く
 */
import {
  allowAnonymous,
  createApp,
  createHandler,
  err,
  Forbidden,
  guard,
  NotFound,
  ok,
  optionalAuth,
  registerEndpoint,
  requireAuth,
  requireSameOrigin,
  type CurrentUser,
} from "hono-kit";
import { createMiddleware } from "hono/factory";
import { z } from "zod";

const ticket = z.object({ id: z.string() });
const Late = { code: "LATE", kind: "conflict", message: "Late", details: z.object({ by: z.number() }) } as const;
const app = createApp();

// API: ok と、failures にある err を返せる
export const api = createHandler(
  { auth: requireAuth, param: z.object({ id: z.string() }), response: ticket, failures: [NotFound, Late] },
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
    return ok({ id: param.id });
  },
);
registerEndpoint(app, "GET", "/tickets/:id", api);

createHandler(
  { auth: requireAuth, response: ticket, failures: [NotFound] },
  // @ts-expect-error failures に無い code は返せない
  async () => err("CONFLICT"),
);

createHandler(
  { auth: allowAnonymous, json: z.object({ n: z.number() }), response: ticket },
  // @ts-expect-error ValidationError は入力の検査が返すもので、handler は返せない
  async () => err("VALIDATION_ERROR"),
);

createHandler(
  { auth: requireAuth, response: ticket, failures: [Late] },
  // @ts-expect-error details を宣言した失敗は、details と一緒に返す
  async () => err(Late.code),
);

createHandler(
  { auth: requireAuth, response: ticket },
  // @ts-expect-error ok の中身は response の形
  async () => ok({ name: "x" }),
);

createHandler(
  { auth: requireAuth, response: ticket },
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

createHandler(
  // @ts-expect-error failures は response があるときだけ書ける
  { auth: allowAnonymous, failures: [NotFound] },
  async (c) => c.body(null),
);

// @ts-expect-error auth は必須
createHandler({}, async (c) => c.body(null));

const tracing = createMiddleware<{ Variables: { traceId: string } }>(async (_c, next) => next());
createHandler(
  // @ts-expect-error currentUser を決めない middleware は auth にならない
  { auth: tracing },
  async (c) => c.body(null),
);

// middleware の guard の失敗は、自動で宣言に足されて err に入れられる。middleware の Env も c に付く
const requireAdmin = guard(
  [Forbidden],
  createMiddleware<{ Variables: { role: "admin" } }>(async (c, next) => {
    c.set("role", "admin");
    await next();
  }),
);
export const admin = createHandler(
  { auth: requireAuth, middleware: [requireAdmin], response: ticket },
  async (c) => {
    c.var.role satisfies "admin";
    if (c.var.currentUser.id === "x") return err("FORBIDDEN");
    return ok({ id: "x" });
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
  { auth: [sameOrigin, requireAdmin, requireAuth], response: ticket },
  async (c) => {
    c.var.currentUser satisfies CurrentUser;
    c.var.role satisfies "admin";
    c.var.deps.db satisfies object;
    if (c.var.currentUser.id === "x") return err("FORBIDDEN");
    if (c.var.currentUser.id === "y") return err("UNAUTHORIZED");
    return ok({ id: "x" });
  },
);
registerEndpoint(app, "GET", "/listed", listed);
createHandler(
  { auth: [sameOrigin, requireAuth], response: ticket },
  // @ts-expect-error どの guard の失敗でもない
  async () => err("NOT_FOUND"),
);

createHandler(
  // @ts-expect-error どれも currentUser を決めない
  { auth: [sameOrigin, tracing] },
  async (c) => c.body(null),
);
// @ts-expect-error 空の配列は、誰が呼べるかを決めていない
createHandler({ auth: [] }, async (c) => c.body(null));
createHandler(
  // @ts-expect-error 型のない middleware が混ざると、c.var がすべて any になる
  { auth: [createMiddleware(async (_c, next) => next()), requireAuth] },
  async (c) => c.body(null),
);
