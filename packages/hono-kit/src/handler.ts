/**
 * createHandler: one handler, for an API or a page. `export const GET = createHandler({ auth, ... }, async (c, input) => ...)`.
 * It fills what Hono's defineHandler leaves to the app: who may call (auth, required), the app's Env on c
 * (c.var.deps, c.get("now"), c.var.currentUser) and, for an API, the failures it may return.
 *
 * - With `response` (an API): the success schema under 200 and the failures under their statuses. The handler returns
 *   the success as it is: it is checked with the schema (keys it does not have are left out) and sent as 200 JSON.
 *   It returns a failure as err(code), sent as JSON with the status it is declared under. Only the failures declared
 *   there and those of the guards may be returned. A function's Result is returned as it is. hc and OpenAPI see both
 * - Without it (a page): the handler returns a Response (`c.render(...)`). A failure of auth, middleware or input is
 *   shown on the app's error page (errorPage)
 *
 * What to return is fixed by the declaration, not by Accept: no map of formats, no file(), no redirect(), no reply.
 * When something else is needed, a page returns a Response of its own
 */
import type { Context } from "hono";
import { defineHandler } from "hono/handler";
import { routePath } from "hono/route";
import type { H } from "hono/types";

import {
  checkSuccess,
  createRoute,
  errorResponses,
  findDeclaredFailure,
  returnableFailures,
  type BuiltRoute,
  type ErrorOf,
  type ErrorResponses,
  type GuardErrorsOf,
} from "./endpoint.js";
import { rememberPage } from "./error-page.js";
import {
  codeAndDetails,
  errorBody,
  markStarted,
  markValidating,
  type DeclaredError,
  type FailureMap,
  type FailureMapMistakes,
  type HttpErrorsOf,
  type ReturnedError,
} from "./failure.js";
import type { RegisteredEnv } from "./register.js";
import { isResult, type Err, type Ok, type Plain } from "./result.js";
import {
  requireJsonBody,
  ROUTE,
  type AsRoute,
  type AuthSetsCurrentUser,
} from "./router.js";
import type {
  AnySchema,
  RouteConfig,
  RouteConfigToEnv,
  RouteHandler,
} from "./route-types.js";
import type { InferInput, InferOutput } from "./standard-schema.js";

type MaybePromise<T> = T | Promise<T>;

/** What createHandler takes. The method and path are not written: they come from the file */
export type HandlerOptions = {
  /**
   * Who may call it: a guard (requireAuth, optionalAuth, allowAnonymous, ...). It runs first and sets currentUser.
   * Several run in the order written, and one of them sets currentUser: `[requireSameOrigin(...), requireAuth]`
   */
  auth: H | readonly H[];
  /** Other middleware, run after auth. The failures of a guard() among them are declared automatically */
  middleware?: readonly H[];
  param?: AnySchema;
  query?: AnySchema;
  header?: AnySchema;
  cookie?: AnySchema;
  /** The JSON body */
  json?: AnySchema;
  /**
   * What an API answers, by status: the success schema under 200, and the failures the handler may return in err
   * under 4xx and 5xx (`{ 200: eventSchema, 404: NotFound, 409: [EventFull, EventCancelled] }`).
   * Left out: a page, which returns a Response
   */
  response?: { readonly 200: AnySchema } & FailureMap;
  /** Until 0.21 the failures were a list here. One left behind is a type error that says so */
  failures?: "Remove failures: write each one under its status in response, e.g. response: { 200: schema, 404: NotFound }";
};

const INPUTS = ["param", "query", "header", "cookie", "json"] as const;
type InputPart = (typeof INPUTS)[number];

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

/** The failures written in response */
type OwnFailures<O> = O extends { response: infer R } ? HttpErrorsOf<R> : never;

/**
 * The options seen as a route declaration (as createEndpoint writes it), so that the types of hc, OpenAPI and
 * the automatic failures (guards, ValidationError) are shared with createEndpoint
 */
export type HandlerDeclaration<O extends HandlerOptions> = {
  auth: O["auth"];
  middleware: O extends { middleware: infer M extends readonly H[] }
    ? Mutable<M>
    : [];
  request: { [K in keyof O & InputPart]: O[K] };
  responses: O extends { response: { 200: infer S extends AnySchema } }
    ? { 200: S } & ErrorResponses<OwnFailures<O>>
    : {};
};

type Built<O extends HandlerOptions> = BuiltRoute<
  AsRoute<HandlerDeclaration<O>>
>;

/** c: the app's Env (deps, now), what auth and middleware set (currentUser), and the validated input */
export type HandlerContext<O extends HandlerOptions> = Parameters<
  RouteHandler<Built<O>, RouteConfigToEnv<Built<O>> & RegisteredEnv>
>[0];

/** The validated input, by the name it was declared with */
export type HandlerInput<O extends HandlerOptions> = {
  [K in keyof O & InputPart]: O[K] extends AnySchema
    ? InferOutput<O[K]>
    : never;
};

/**
 * The failures err may hold: those written in response and those of the guards (not ValidationError).
 * For a code both have, the handler's own, as returnableFailures finds it
 */
type ReturnableFailure<O extends HandlerOptions> =
  | OwnFailures<O>
  | Exclude<
      | GuardErrorsOf<O["auth"]>
      | GuardErrorsOf<O extends { middleware: infer M } ? M : never>,
      { code: OwnFailures<O>["code"] }
    >;

/**
 * What the handler returns: for an API (with response), the success as it is, a declared failure in err, or a
 * function's Result; for a page, a Response
 */
export type HandlerReturn<O extends HandlerOptions> = O extends {
  response: { 200: infer S extends AnySchema };
}
  ?
      | Plain<InferInput<S>>
      | Ok<InferInput<S>>
      | Err<ErrorOf<ReturnableFailure<O>>>
  : Response;

/** A failure under a status that is not one's, or a code under two: underlined there */
type ResponseMistakes<O> = O extends { response: infer R }
  ? { readonly response: FailureMapMistakes<R, 200> }
  : unknown;

/**
 * What the handler receives. When a part of the options does not fit HandlerOptions (a kind left in a failure), TS
 * takes O as HandlerOptions itself, and what auth and the input give is lost. any there, so that only the wrong part
 * is underlined, not what the handler does with c
 */
type Received<O, T> = HandlerOptions extends O ? any : T;

declare const HANDLER_DECLARATION: unique symbol;

/**
 * A handler made by createHandler. The declaration rides along in the type, for routes.gen.ts.
 * The brand is required, not just carried: a handler written by hand (no auth) must not type-check where one is
 * expected. Only createHandler may produce one
 */
export type CreatedHandler<D> = H & { readonly [HANDLER_DECLARATION]: D };

/** The declaration of a handler made by createHandler, or never */
export type DeclarationOfHandler<T> =
  T extends CreatedHandler<infer D> ? D : never;

/** Hono's defineHandler, typed for the parts of it used here: the options, then the handlers in order */
type Define = (
  options: Partial<Record<InputPart, AnySchema>>,
) => (...handlers: [...H[], (c: Context, input: unknown) => unknown]) => H;

/** Turns what an API's handler returned into its Response */
const respond = async (
  c: Context,
  success: AnySchema,
  failures: readonly DeclaredError[],
  returned: unknown,
) => {
  let body = returned;
  if (isResult(returned)) {
    if (!returned.ok) {
      const { code, details } = codeAndDetails(returned.error as ReturnedError);
      const { status, message } = findDeclaredFailure(failures, code, c);
      return c.json(errorBody(code, message, details), status);
    }
    body = returned.value;
  }
  // The types stop it. If one gets here (an any), its ok and status must not be checked as if they were the body
  if (body instanceof Response)
    throw new Error(
      `${c.req.method} ${routePath(c)} declares response, so its handler returns the body, not a Response`,
    );
  return c.json((await checkSuccess(success, body, c)) as object, 200);
};

/**
 * One handler, for an API or a page. Two arguments, not curried: the declaration (auth above all) cannot be kept
 * in a variable and shared away from the file.
 * ```ts
 * export const POST = createHandler(
 *   { auth: requireAuth, param: z.object({ id: z.string() }), response: { 200: eventSchema, 404: NotFound } },
 *   async (c, { param }) => {
 *     const result = await cancelEvent(c.var.deps.db, param.id);
 *     if (!result.ok) return result;
 *     return eventResponse(result.value);
 *   },
 * );
 * ```
 */
export const createHandler = <
  const O extends HandlerOptions,
  // auth on its own, so that it is still checked as written when another part of the options is wrong (see Received)
  const A extends HandlerOptions["auth"],
>(
  options: O & { auth: A } & AuthSetsCurrentUser<{ auth: A }> &
    ResponseMistakes<O>,
  handler: (
    c: Received<O, HandlerContext<O>>,
    input: Received<O, HandlerInput<O>>,
  ) => MaybePromise<HandlerReturn<O>>,
): CreatedHandler<HandlerDeclaration<O>> => {
  const { auth, middleware = [], response } = options as HandlerOptions;
  const { 200: success, ...declared } = response ?? {};
  const inputs: Partial<Record<InputPart, AnySchema>> = {};
  for (const part of INPUTS) {
    const schema = (options as HandlerOptions)[part];
    if (schema !== undefined) inputs[part] = schema;
  }
  const config: RouteConfig = {
    method: "get",
    path: "",
    auth,
    middleware: [...middleware],
    request: inputs,
    responses: success ? { ...errorResponses(declared), 200: success } : {},
  };
  const route = createRoute(config);
  const failures = returnableFailures(config);
  const run = handler as (c: Context, input: unknown) => MaybePromise<unknown>;

  // A page is marked first, so that a failure of auth or of the input is shown on the error page.
  // auth and middleware run, then the input is validated (Hono's defineHandler), then the handler.
  // What they throw goes to onError where it is thrown (Hono's composeHandlers)
  const composed = (defineHandler as unknown as Define)(inputs)(
    ...(success ? [] : [rememberPage]),
    ...[auth].flat(),
    ...middleware,
    ...(inputs.json ? [requireJsonBody] : []),
    // Only an API is in the OpenAPI document. A page answers HTML, which it does not describe
    success
      ? Object.assign(markValidating(), { [ROUTE]: route })
      : markValidating(),
    async (c: Context, input: unknown) => {
      markStarted(c);
      const returned = await run(c, input);
      if (success === undefined) return returned;
      return respond(c, success, failures, returned);
    },
  );

  return composed as CreatedHandler<HandlerDeclaration<O>>;
};
