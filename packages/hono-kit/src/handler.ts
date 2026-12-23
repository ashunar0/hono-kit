/**
 * createHandler: one handler, for an API or a page. `export const GET = createHandler({ auth, ... }, async (c, input) => ...)`.
 * It fills what Hono's defineHandler leaves to the app: who may call (auth, required), the app's Env on c
 * (c.var.deps, c.get("now"), c.var.currentUser) and, for an API, the failures it may return.
 *
 * - With `response` (an API): the handler returns a Result. ok is checked with response (keys it does not have are
 *   left out) and sent as 200 JSON; err is sent as JSON with the status of its kind. Only the failures in `failures`
 *   and those of the guards may be returned in err. hc and OpenAPI see both
 * - Without it (a page): the handler returns a Response (`c.render(...)`). A failure of auth, middleware or input is
 *   shown on the app's error page (errorPage)
 *
 * What to return is fixed by the declaration, not by Accept: no map of formats, no file(), no redirect(), no reply.
 * When something else is needed, a page returns a Response of its own
 */
import type { Context } from "hono";
import { defineHandler } from "hono/handler";
import type { H } from "hono/types";

import {
  checkSuccess,
  createRoute,
  errorResponses,
  findDeclaredFailure,
  type BuiltRoute,
  type ErrorResponses,
  type GuardErrorsOf,
} from "./endpoint.js";
import { rememberPage } from "./error-page.js";
import {
  errorBody,
  markStarted,
  markValidating,
  type AnyFailure,
  type HttpError,
  type ToHttpError,
} from "./failure.js";
import type { RegisteredEnv } from "./register.js";
import type { Result } from "./result.js";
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
  /** The success, sent as 200 JSON. Written: an API that returns a Result. Left out: a page that returns a Response */
  response?: AnySchema;
  /** The failures the handler may return in err. Only with response */
  failures?: readonly AnyFailure[];
};

const INPUTS = ["param", "query", "header", "cookie", "json"] as const;
type InputPart = (typeof INPUTS)[number];

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

type FailuresOf<O> = O extends {
  failures: infer F extends readonly AnyFailure[];
}
  ? F[number]
  : never;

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
  responses: O extends { response: infer S extends AnySchema }
    ? { 200: S } & ErrorResponses<ToHttpError<FailuresOf<O>>>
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

/** The failures err may hold: those written in failures and those of the guards (not ValidationError) */
type ReturnableFailure<O extends HandlerOptions> =
  | ToHttpError<FailuresOf<O>>
  | GuardErrorsOf<O["auth"]>
  | GuardErrorsOf<O extends { middleware: infer M } ? M : never>;

/** What err holds for one failure: its code, or its code with its details when it declares them */
type ErrorOf<E extends HttpError> = E extends {
  details: infer D extends AnySchema;
}
  ? { readonly code: E["code"]; readonly details: InferOutput<D> }
  : E["code"];

/** What the handler returns: a Result for an API (with response), a Response for a page */
export type HandlerReturn<O extends HandlerOptions> = O extends {
  response: infer S extends AnySchema;
}
  ? Result<InferInput<S>, ErrorOf<ReturnableFailure<O>>>
  : Response;

/** failures has no use without response: a page answers its failures with Responses of its own */
type FailuresNeedResponse<O> = O extends { failures: unknown }
  ? O extends { response: unknown }
    ? unknown
    : {
        readonly failures: "failures are for an API: write response (the success schema) too, and return a Result";
      }
  : unknown;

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

/** Turns an API's Result into its Response */
const respond = async (
  c: Context,
  route: RouteConfig,
  response: AnySchema,
  result: Result<unknown, string | { code: string; details: unknown }>,
) => {
  if (result.ok)
    return c.json(
      (await checkSuccess(response, result.value, c)) as object,
      200,
    );
  const { code, details } =
    typeof result.error === "string"
      ? { code: result.error, details: undefined }
      : result.error;
  const declared = findDeclaredFailure(route, code, c);
  return c.json(errorBody(code, declared.message, details), declared.status);
};

/**
 * One handler, for an API or a page. Two arguments, not curried: the declaration (auth above all) cannot be kept
 * in a variable and shared away from the file.
 * ```ts
 * export const POST = createHandler(
 *   { auth: requireAuth, param: z.object({ id: z.string() }), response: eventSchema, failures: [NotFound] },
 *   async (c, { param }) => {
 *     const result = await cancelEvent(c.var.deps.db, param.id);
 *     if (!result.ok) return result;
 *     return ok(eventResponse(result.value));
 *   },
 * );
 * ```
 */
export const createHandler = <const O extends HandlerOptions>(
  options: O & AuthSetsCurrentUser<O> & FailuresNeedResponse<O>,
  handler: (
    c: HandlerContext<O>,
    input: HandlerInput<O>,
  ) => MaybePromise<HandlerReturn<O>>,
): CreatedHandler<HandlerDeclaration<O>> => {
  const {
    auth,
    middleware = [],
    response,
    failures = [],
  } = options as HandlerOptions;
  const inputs: Partial<Record<InputPart, AnySchema>> = {};
  for (const part of INPUTS) {
    const schema = (options as HandlerOptions)[part];
    if (schema !== undefined) inputs[part] = schema;
  }
  const route = createRoute({
    method: "get",
    path: "",
    auth,
    middleware: [...middleware],
    request: inputs,
    responses: response
      ? { ...errorResponses(...failures), 200: response }
      : {},
  });
  const run = handler as (c: Context, input: unknown) => MaybePromise<unknown>;

  // A page is marked first, so that a failure of auth or of the input is shown on the error page.
  // auth and middleware run, then the input is validated (Hono's defineHandler), then the handler.
  // What they throw goes to onError where it is thrown (Hono's composeHandlers)
  const composed = (defineHandler as unknown as Define)(inputs)(
    ...(response ? [] : [rememberPage]),
    ...[auth].flat(),
    ...middleware,
    ...(inputs.json ? [requireJsonBody] : []),
    // Only an API is in the OpenAPI document. A page answers HTML, which it does not describe
    response
      ? Object.assign(markValidating(), { [ROUTE]: route })
      : markValidating(),
    async (c: Context, input: unknown) => {
      markStarted(c);
      const returned = await run(c, input);
      if (response === undefined) return returned;
      return respond(c, route, response, returned as Result<unknown, string>);
    },
  );

  return composed as CreatedHandler<HandlerDeclaration<O>>;
};
