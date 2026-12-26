import type { Context, Env, MiddlewareHandler, TypedResponse } from "hono";
import { defineMiddleware } from "hono/handler";
import { routePath } from "hono/route";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { JSONParsed } from "hono/utils/types";

import { type ContentMap, isContentMap, negotiate } from "./content.js";
import { errorPageFor } from "./error-page.js";
import {
  codeAndDetails,
  errorBody,
  fail,
  HnkError,
  httpErrorsOf,
  NotAcceptable,
  ValidationError,
  type DeclaredError,
  type FailureMap,
  type FailureMapMistakes,
  type HttpError,
  type HttpErrorsOf,
  type ReturnedError,
} from "./failure.js";
import { logUnhandled } from "./log.js";
import { type FileBody, type FileResponse, isFile } from "./file.js";
import {
  allowedLocation,
  isRedirect,
  REDIRECT,
  type RedirectResponse,
} from "./redirect.js";
import type {
  DepsContext,
  DepsVariables,
  RegisteredDeps,
  RegisteredEnv,
} from "./register.js";
import { isResult, type Err, type Ok, type Plain } from "./result.js";
import {
  type AnySchema,
  type RouteConfig,
  type RouteConfigToEnv,
  type RouteConfigToTypedResponse,
  type RouteHandler,
  type SchemaOfResponse,
} from "./route-types.js";
import {
  hnkSchema,
  issue,
  toJsonSchema,
  type InferOutput,
} from "./standard-schema.js";

/**
 * Where and how many `as never` / `as unknown as` are allowed is fixed and checked by test/source.test.mjs
 */

// ---- Dependencies ----

/** The request's waitUntil, for makeDeps */
const depsContextOf = (c: Context): DepsContext => {
  let ctx: DepsContext;
  try {
    ctx = c.executionCtx;
  } catch {
    // Hono throws when the request came without one: on Node, and app.request in a test
    return {
      waitUntil: (work) =>
        void work.catch((error) => logUnhandled({ waitUntil: c.req.path }, error)),
    };
  }
  return { waitUntil: (work) => ctx.waitUntil(work) };
};

/**
 * Middleware that builds deps per request and puts them in Hono's context: `app.use("*", provideDeps(makeDeps))`,
 * then `c.var.deps` in handlers and in the middleware after it.
 *
 * If deps were built once at startup, Workers would reject I/O across requests
 * for a connection-holding DB. So it takes how to build, not what was built.
 * It is optional: an app that imports what it uses needs no deps
 */
export const provideDeps = (
  makeDeps: (env: RegisteredEnv["Bindings"], ctx: DepsContext) => RegisteredDeps,
) =>
  defineMiddleware<{
    Bindings: RegisteredEnv["Bindings"];
    Variables: DepsVariables;
  }>(async (c, next) => {
    c.set("deps", makeDeps(c.env, depsContextOf(c)));
    await next();
  });

type MaybePromise<T> = T | Promise<T>;
// ---- responses declarations ----

/** A response with a description (shown in the OpenAPI document). Only failure responses use it; apps write schemas as is */
const described = <T extends AnySchema>(schema: T, description: string) => ({
  schema,
  description,
});

/**
 * The failure response body `{ error: { code, message } }`, one per declared failure.
 * A failure that declares details has `details` too, so the client knows their shape from the code
 */
type ErrorBody<E extends HttpError> = E extends {
  details: infer D extends AnySchema;
}
  ? { error: { code: E["code"]; message: string; details: InferOutput<D> } }
  : { error: { code: E["code"]; message: string } };

const errorObjectSchema = (
  codes: readonly string[],
  details?: Record<string, unknown>,
) => ({
  type: "object",
  properties: {
    code: { type: "string", enum: codes },
    message: { type: "string" },
    ...(details && { details }),
  },
  required: details ? ["code", "message", "details"] : ["code", "message"],
});

/** The failure response body. code is one of the declared failures, with the details it declares */
const errorSchema = <E extends DeclaredError>(errors: readonly E[]) => {
  const codes = errors.map((e) => e.code);
  return hnkSchema<ErrorBody<E>, ErrorBody<E>>(
    async (value) => {
      const error = (value as { error?: Record<string, unknown> } | null)
        ?.error;
      const declared = errors.find((e) => e.code === error?.code);
      if (typeof error?.message !== "string" || declared === undefined)
        return issue(`error.code must be one of ${codes.join(" / ")}`);
      if (declared.details) {
        const checked =
          await declared.details["~standard"].validate(error.details);
        if (checked.issues)
          return issue(`error.details of ${declared.code}: ${checked.issues[0]?.message}`);
      }

      return { value: value as ErrorBody<E> };
    },
    (io, options) => {
      const plain = errors.filter((e) => !e.details).map((e) => e.code);
      const withDetails = errors.filter((e) => e.details);
      // Without details it stays one object with an enum of codes; each failure with details is its own branch
      const objects = [
        ...(plain.length > 0 ? [errorObjectSchema(plain)] : []),
        ...withDetails.map((e) =>
          errorObjectSchema([e.code], toJsonSchema(e.details!, io, options)),
        ),
      ];
      return {
        type: "object",
        properties: {
          error: objects.length === 1 ? objects[0] : { oneOf: objects },
        },
        required: ["error"],
      };
    },
  );
};

/** Attaches the failures that may be returned with that status to the response declaration. Not shown in OpenAPI */
const DECLARED_ERRORS: unique symbol = Symbol("hnk.declaredErrors");

type ErrorResponse = ReturnType<typeof described> & {
  readonly [DECLARED_ERRORS]: readonly DeclaredError[];
};

/** Merges failures with the same status into one response. Codes become a union of literals; messages are kept per code */
const errorResponseOf = (given: readonly DeclaredError[]): ErrorResponse => {
  // A guard and the handler may both declare the same failure (Forbidden): it is listed once
  const errors = given.filter(
    (e, i) =>
      given.findIndex(
        (o) =>
          o.code === e.code &&
          o.message === e.message &&
          o.details === e.details,
      ) === i,
  );
  return {
    ...described(
      errorSchema(errors),
      errors.map((e) => e.message).join(" / "),
    ),
    [DECLARED_ERRORS]: errors,
  };
};

/** What errorResponses takes: failures by status, or one that carries its own (httpError) */
type GivenFailures = FailureMap | HttpError;
type ErrorsOfGiven<T> = T extends HttpError ? T : HttpErrorsOf<T>;

/**
 * The failure part of responses, for createEndpoint.
 * `responses: { 200: invoiceSchema, ...errorResponses({ 404: NotFound, 409: [Taken, Closed] }) }`
 * Several failures with the same status are merged into one response, so none is lost
 */
export const errorResponses = <const T extends readonly GivenFailures[]>(
  ...failures: T
) => {
  const byStatus = new Map<number, DeclaredError[]>();
  for (const e of failures.flatMap((given): readonly DeclaredError[] =>
    "status" in given ? [given] : httpErrorsOf(given),
  ))
    byStatus.set(e.status, [...(byStatus.get(e.status) ?? []), e]);

  return Object.fromEntries(
    [...byStatus].map(([status, group]) => [status, errorResponseOf(group)]),
  ) as unknown as ErrorResponses<ErrorsOfGiven<T[number]>>;
};

export type ErrorResponses<E extends HttpError> = {
  [S in E["status"]]: {
    description: string;
    schema: ReturnType<typeof errorSchema<Extract<E, { status: S }>>>;
  };
};

/** Merges two responses. Failure declarations with the same status are combined, not overwritten */
const mergeResponses = (
  a: Record<string, unknown>,
  b: Record<string, unknown>,
) => {
  const merged: Record<string, unknown> = { ...a, ...b };
  for (const status of Object.keys(a)) {
    const left = (a[status] as Partial<ErrorResponse>)[DECLARED_ERRORS];
    const right = (b[status] as Partial<ErrorResponse> | undefined)?.[
      DECLARED_ERRORS
    ];
    if (left && right) merged[status] = errorResponseOf([...left, ...right]);
  }
  return merged;
};

// ---- guards and automatic failure declarations ----

const GUARD_ERRORS: unique symbol = Symbol("hnk.guardErrors");

/** Middleware made by guard(): it carries the failures it may return (F), and sets V in c.var */
export type Guard<F extends FailureMap, V extends object = {}> =
  MiddlewareHandler<{ Variables: V }> & {
    readonly [GUARD_ERRORS]: F;
  };

/** ok is not a name for c.var: an object with it is a copied Result (see assertGuardVars) */
type GuardVars = Plain<object> & { readonly ok?: never };

/** What a guard may return: what it sets in c.var, a declared failure, a function's Result, or nothing */
type GuardReturn<F extends FailureMap> =
  | GuardVars
  | void
  | undefined
  | Ok<GuardVars | void | undefined>
  | Err<ErrorOf<HttpErrorsOf<F>>>;

/**
 * Stops what a guard may not let through with. The types stop most of it, but not a copy of a Result, whose type keeps
 * the mark the copy has lost. Letting any of these through would open what the guard closes, so when in doubt it throws
 */
const assertGuardVars = (vars: unknown) => {
  if (vars === undefined) return;
  // Compared by depth, not with Object.prototype: structuredClone may answer an object of another realm
  const isPlainObject =
    typeof vars === "object" &&
    vars !== null &&
    (Object.getPrototypeOf(vars) === null ||
      Object.getPrototypeOf(Object.getPrototypeOf(vars)) === null);
  if (!isPlainObject)
    throw new Error(
      "A guard returns what it sets in c.var ({ currentUser }), err(code), or nothing",
    );
  if ("ok" in vars)
    throw new Error(
      "A guard returned a Result that has lost its mark (a spread, structuredClone, JSON or RPC copies it without). Make it again with ok() or err()",
    );
  if ("code" in vars && "message" in vars)
    throw new Error(
      "A guard returned a failure as it is. Return err(code) to turn the request away",
    );
};

/** What it lets through with: the failures left out, an ok opened */
type PassedOf<R> = R extends Err<unknown>
  ? never
  : R extends Ok<infer T>
    ? T
    : R;

type KeysOf<O> = O extends object ? keyof O : never;
type ValueAt<O, K> = O extends object ? (K extends keyof O ? O[K] : never) : never;
/** never when every way through sets K */
type NotSetting<O, K extends PropertyKey> = O extends {
  readonly [P in K]: unknown;
}
  ? never
  : "not set";

/** What c.var gets. A key that is not set every time it lets through is optional, so auth does not take it for currentUser */
type VarsOf<O> = {
  [K in KeysOf<O> as [NotSetting<O, K>] extends [never] ? K : never]: ValueAt<
    O,
    K
  >;
} & {
  [K in KeysOf<O> as [NotSetting<O, K>] extends [never]
    ? never
    : K]?: ValueAt<O, K>;
};

/**
 * Middleware that decides who gets through. Put it in auth (or middleware): the failures it may return are declared
 * for the handler, and what it returns is in c.var, typed from what is returned.
 * ```ts
 * export const requireAuth = guard({ 401: Unauthorized }, async (c) => {
 *   const user = await getCurrentUser(c);
 *   if (user === null) return err(Unauthorized.code);
 *   return { currentUser: user };
 * });
 * ```
 * c is the app's Env. To read what a guard before it set, annotate it: `(c: Context<RegisteredEnv & { Variables: { member: Member } }>) => ...`.
 * Returning nothing lets through and sets nothing. What has work to do after the handler (`await next()`) is plain middleware
 */
export const guard = <
  const F extends FailureMap,
  R extends GuardReturn<F>,
  E extends Env = RegisteredEnv,
>(
  failures: F & FailureMapMistakes<F>,
  check: (c: Context<E>) => MaybePromise<R>,
): Guard<F, VarsOf<PassedOf<R>>> => {
  const declared = httpErrorsOf(failures);
  const run: MiddlewareHandler = async (c, next) => {
    let vars: unknown = await check(c);
    if (isResult(vars)) {
      if (!vars.ok) {
        const { code, details } = codeAndDetails(vars.error as ReturnedError);
        const { status, message } = findDeclaredFailure(declared, code, c);
        throw new HnkError(code, status, message, details);
      }
      vars = vars.value;
    }
    assertGuardVars(vars);
    for (const [key, value] of Object.entries(vars ?? {})) c.set(key, value);
    await next();
  };
  return Object.assign(run, { [GUARD_ERRORS]: failures as F });
};

export type GuardErrorsOf<M> = M extends readonly unknown[]
  ? GuardErrorsOf<M[number]>
  : M extends { readonly [GUARD_ERRORS]: infer F extends FailureMap }
    ? HttpErrorsOf<F>
    : never;

/** The failures of the guards in auth and middleware, in the order they run */
const guardErrorsOf = (config: RouteConfig): DeclaredError[] =>
  (
    [config.auth, config.middleware ?? []].flat() as {
      [GUARD_ERRORS]?: FailureMap;
    }[]
  ).flatMap((m) => httpErrorsOf(m[GUARD_ERRORS] ?? {}));

/** What err holds for one failure: its code, or its code with its details when it declares them */
export type ErrorOf<E extends HttpError> = E extends {
  details: infer D extends AnySchema;
}
  ? { readonly code: E["code"]; readonly details: InferOutput<D> }
  : E["code"];

const INPUT_PARTS = ["param", "query", "header", "cookie", "json"] as const;

/** Whether there is input validation. If so, ValidationError may be returned */
type HasInput<R> = R extends { request: infer Q }
  ? Extract<keyof Q, (typeof INPUT_PARTS)[number]> extends never
    ? false
    : true
  : false;

/** A map of formats (`{ "application/json": ..., "text/html": ... }`), as opposed to a schema, a failure, a file or a redirect */
type IsContentMap<E> = [E] extends [never]
  ? false // no 200 declared
  : E extends AnySchema
  ? false
  : E extends { schema: unknown }
    ? false
    : E extends FileResponse | RedirectResponse
      ? false
      : E extends object
        ? true
        : false;

type Success<R> = R extends { responses: { 200: infer E } } ? E : never;

/**
 * Failures added automatically: those of the guards, ValidationError when there is input,
 * and NotAcceptable when the success has several formats to choose from
 */
type AutoErrors<R> =
  | GuardErrorsOf<R extends { auth: infer A } ? A : never>
  | GuardErrorsOf<R extends { middleware: infer M } ? M : never>
  | (HasInput<R> extends true ? typeof ValidationError : never)
  | (IsContentMap<Success<R>> extends true ? typeof NotAcceptable : never);

/** Codes of the failures written by hand. The only ones reply.failure accepts */
declare const DECLARED_BY_HAND: unique symbol;

/** The failure bodies a response declares, or never when it is not a failure response */
type ErrorBodyOf<X> = X extends { schema: infer S extends AnySchema }
  ? InferOutput<S> extends { error: { code: string } }
    ? InferOutput<S>
    : never
  : never;

/**
 * One status declared in both: failure responses are combined (each code keeps its own details), as mergeResponses
 * does at runtime. An intersection here would mix the bodies, and a handler's code would be asked for details it has not
 */
type MergeResponse<X, Y> = [ErrorBodyOf<X>] extends [never]
  ? X
  : [ErrorBodyOf<Y>] extends [never]
    ? X
    : {
        description: string;
        schema: ReturnType<
          typeof hnkSchema<ErrorBodyOf<X> | ErrorBodyOf<Y>, ErrorBodyOf<X> | ErrorBodyOf<Y>>
        >;
      };

/** The type of mergeResponses: the handler's declarations (A) with the automatic ones (B) */
type MergeResponses<A, B> = {
  [K in keyof A | keyof B]: K extends keyof A
    ? K extends keyof B
      ? MergeResponse<A[K], B[K]>
      : A[K]
    : K extends keyof B
      ? B[K]
      : never;
};

type WithAutoErrors<R extends RouteConfig> = Omit<R, "responses"> & {
  responses: MergeResponses<R["responses"], ErrorResponses<AutoErrors<R>>>;
  readonly [DECLARED_BY_HAND]?: {
    [S in keyof R["responses"]]: CodeOf<R, S>;
  }[keyof R["responses"]];
};

/**
 * A route declaration with the automatic failure declarations added.
 * Failures a guard may return (Unauthorized for requireAuth) and ValidationError when there is input
 * need not be written in responses. Write only the failures the handler returns
 */
export const createRoute = <const R extends RouteConfig>(config: R) => {
  const auto: HttpError[] = guardErrorsOf(config);
  if (INPUT_PARTS.some((part) => config.request?.[part] !== undefined))
    auto.push(ValidationError);
  if (isContentMap(config.responses[200])) auto.push(NotAcceptable);

  return {
    ...config,
    responses: mergeResponses(errorResponses(...auto), config.responses),
  } as WithAutoErrors<R>;
};

// ---- reply ----

type JsonSchemaOf<R extends RouteConfig, S> = S extends keyof R["responses"]
  ? SchemaOfResponse<R["responses"][S]>
  : never;

type JsonBodyOf<R extends RouteConfig, S> = InferOutput<JsonSchemaOf<R, S>>;

type CodeOf<R extends RouteConfig, S> = CodeOfBody<JsonBodyOf<R, S>>;

/** Spread over the failure bodies of one status, so each body gives its own code */
type CodeOfBody<B> = B extends { error: { code: infer K } } ? K : never;

/** The details that failure declares, or undefined when it declares none */
type DetailsOf<R extends RouteConfig, K> =
  Extract<
    { [S in keyof R["responses"]]: JsonBodyOf<R, S> }[keyof R["responses"]],
    { error: { code: K } }
  > extends { error: { details: infer D } }
    ? D
    : undefined;

/** The code of what was passed to reply.failure */
type CodeIn<E> = E extends string ? E : E extends { code: infer K } ? K : never;

/** What reply.failure takes for that code: the code alone, or the code with its details */
type FailureArg<R extends RouteConfig, K> = [DetailsOf<R, K>] extends [
  undefined,
]
  ? K
  : { readonly code: K; readonly details: DetailsOf<R, K> };

/** The type of a route built by createRoute */
type Built<C extends RouteConfig> = ReturnType<typeof createRoute<C>>;

/**
 * Failure codes reply.failure accepts. Only those written by hand
 * (failures from guards or input validation are excluded, since the handler does not return them)
 */
type DeclaredFailure<R extends RouteConfig> = R extends {
  readonly [DECLARED_BY_HAND]?: infer K;
}
  ? Exclude<K, undefined>
  : { [S in keyof R["responses"]]: CodeOf<R, S> }[keyof R["responses"]];

/**
 * The message shown as the argument type when reply.failure is called on a route that declares no failures.
 * With `never` here, the reason for the red squiggle would be unreadable
 */
type NoFailureDeclared =
  "This route declares no failures. Add ...errorResponses({ 404: NotFound, ... }) to responses";

/** Returns the declared status for each failure code, keeping "NOT_FOUND means 404" in the type */
type FailureResponse<R extends RouteConfig, K> = {
  [S in keyof R["responses"] & ContentfulStatusCode]: K extends CodeOf<R, S>
    ? TypedResponse<
        JSONParsed<Extract<JsonBodyOf<R, S>, { error: { code: K } }>>,
        S,
        "json"
      >
    : never;
}[keyof R["responses"] & ContentfulStatusCode];

/**
 * A way of returning, typed from the route's responses.
 * With c.json, a mismatch is underlined at the top of the handler. reply takes the expected shape as its argument, so
 * the wrong value itself is underlined
 */
type Reply<R extends RouteConfig> = {
  /**
   * Success. It is always 200 (lint route-responds-200), so only the body is passed.
   * On a route that declares `200: file()`, the body is the file and its type: `{ body, contentType }`
   */
  success(
    body: DeclaresFile<R> extends true
      ? FileBody
      : IsContentMap<R["responses"][200]> extends true
        ? NoInfer<DataOfFormats<R["responses"][200]>>
        : NoInfer<JsonBodyOf<R, 200>>,
  ): DeclaresFile<R> extends true
    ? TypedResponse<unknown, 200, "body">
    : [JsonSchemaOf<R, 200>] extends [never]
      ? TypedResponse<string, 200, "text">
      : TypedResponse<JSONParsed<JsonBodyOf<R, 200>>, 200, "json">;
  /**
   * An expected failure. Passing an undeclared code underlines the argument with "these are the declared ones".
   * A failure that declares details takes them too: `{ code, details }` (what a function returned in err)
   * The return type is then never, so the same cause is not underlined again at the top of the handler
   */
  failure<
    const E extends
      | string
      | { readonly code: string; readonly details: unknown },
  >(
    // E is the whole argument, so it is inferred from a variable too (a Result's error). The rest only checks it:
    // NoInfer keeps TS from inferring E from the expected shape (it would turn an object into its code).
    // When E does not fit, it is compared with the expected shape alone, so a wrong detail is underlined
    // where it is, as "string is not assignable to number" (E & the shape would turn it into never).
    // & string makes error messages show the contents ("NOT_FOUND", ...) instead of the type name
    error: [CodeIn<E>] extends [DeclaredFailure<R>]
      ? E extends FailureArg<R, CodeIn<E>>
        ? E
        : NoInfer<FailureArg<R, CodeIn<E>>>
      : [DeclaredFailure<R>] extends [never]
        ? NoFailureDeclared
        : DeclaredFailure<R> & string,
  ): [CodeIn<E>] extends [DeclaredFailure<R>]
    ? FailureResponse<R, CodeIn<E>>
    : never;
  /**
   * Sends people elsewhere, always with 303. Only on a route that declares `303: redirect()`.
   * The location must be a path of this app, or on an origin the declaration names; anything else throws (500)
   */
  redirect(
    location: DeclaresRedirect<R> extends true ? string : NoRedirectDeclared,
  ): DeclaresRedirect<R> extends true
    ? TypedResponse<undefined, 303, "redirect">
    : never;
};

/** The data a map of formats is made from: the JSON schema's output, or else what its renderers take */
type DataOfFormats<M> = M extends {
  "application/json": infer S extends AnySchema;
}
  ? InferOutput<S>
  : { [K in keyof M]: M[K] extends (data: infer T) => unknown ? T : never }[keyof M];

type DeclaresFile<R extends RouteConfig> = 200 extends keyof R["responses"]
  ? R["responses"][200] extends FileResponse
    ? true
    : false
  : false;

type DeclaresRedirect<R extends RouteConfig> = 303 extends keyof R["responses"]
  ? R["responses"][303] extends RedirectResponse
    ? true
    : false
  : false;

/** The argument type of reply.redirect on a route that declares no redirect, so the red squiggle says why */
type NoRedirectDeclared =
  "This route declares no redirect. Add 303: redirect() to responses";

/** Sends the data in the chosen format: JSON as it is, the others through their renderer */
const sendFormat = async (
  c: Context,
  formats: ContentMap,
  format: string,
  body: unknown,
) => {
  const entry = formats[format as keyof ContentMap];
  if (typeof entry !== "function") return c.json(body as never, 200);
  const rendered = await entry(body);
  if (format === "text/html") return c.html(rendered, 200);
  return c.body(String(rendered), 200, {
    "Content-Type": `${format}; charset=UTF-8`,
  });
};

/** The schema the success body is checked with: the 200's schema, or the JSON schema of its formats. None for a file */
const successSchema = (entry: unknown): AnySchema | undefined => {
  if (isContentMap(entry)) {
    const json = entry["application/json"];
    return typeof json === "function" ? undefined : json;
  }
  if (typeof entry !== "object" || entry === null || isFile(entry)) return undefined;
  if ("~standard" in entry) return entry as AnySchema;
  const schema = (entry as { schema?: unknown }).schema;
  return typeof schema === "object" && schema !== null && "~standard" in schema
    ? (schema as AnySchema)
    : undefined;
};

/**
 * Checks the success body against the declaration while it runs, and returns what the schema gives back: a key the
 * schema does not have (a password hash on a row passed as it is) is left out. The type sees neither a key too many
 * nor a value that only claims its type (`as`), so a body that does not match is a bug in this app: 500
 */
export const checkSuccess = async (schema: AnySchema, body: unknown, c: Context) => {
  const checked = await schema["~standard"].validate(body);
  if (checked.issues) {
    const first = checked.issues[0];
    const at = first?.path?.map((p) => (typeof p === "object" ? p.key : p)).join(".");
    throw new Error(
      `The 200 of ${c.req.method} ${routePath(c)} does not match its responses: ${first?.message}${at ? ` (at ${at})` : ""}`,
    );
  }
  return checked.value;
};

/**
 * The failures a handler may return: its own, then those of its guards in the order they run.
 * When both have a code under different statuses, what the handler returns has the handler's
 */
export const returnableFailures = (config: RouteConfig): DeclaredError[] => [
  ...Object.values(config.responses).flatMap(
    (response) => (response as Partial<ErrorResponse>)[DECLARED_ERRORS] ?? [],
  ),
  ...guardErrorsOf(config),
];

/** Finds the failure for that code among them, which knows its status and message */
export const findDeclaredFailure = (
  failures: readonly DeclaredError[],
  code: string,
  c: Context,
) => {
  const declared = failures.find((e) => e.code === code);
  if (declared) return { status: declared.status, message: declared.message };
  throw new Error(
    `${code} is not declared in the responses of ${c.req.method} ${routePath(c)}`,
  );
};

/** The declaration type after adding automatic failures, used for hc response types and the like */
export type BuiltRoute<C extends RouteConfig> = Built<C>;

/**
 * The handler type. Receive (c) and return (reply) are fixed by argument position; deps are in `c.var.deps`
 */
export type EndpointFn<C extends RouteConfig> = (
  c: Parameters<
    RouteHandler<Built<C>, RouteConfigToEnv<Built<C>> & RegisteredEnv>
  >[0],
  reply: Reply<Built<C>>,
) => MaybePromise<RouteConfigToTypedResponse<Built<C>>>;

/**
 * Pairs a declaration with a handler. Used by createEndpoint
 */
export const buildEndpoint = <const C extends RouteConfig>(
  config: C,
  fn: EndpointFn<C>,
) => {
  const route = createRoute(config);
  const failures = returnableFailures(config);
  const handler: RouteHandler<
    Built<C>,
    RouteConfigToEnv<Built<C>> & RegisteredEnv
  > = (c: Context) => {
    // A map of formats is chosen from before the handler runs, so a POST does not write and then answer 406
    const success = route.responses[200];
    const formats = isContentMap(success) ? Object.keys(success) : [];
    const format = negotiate(c.req.header("Accept"), formats);
    if (formats.length > 0 && format === undefined) throw fail(NotAcceptable);
    // Caches must keep one copy per Accept, or someone asking for HTML gets the JSON cached before
    if (formats.length > 1) c.header("Vary", "Accept", { append: true });

    const schema = successSchema(success);
    const reply = {
      success: async (given: unknown) => {
        const body = schema ? await checkSuccess(schema, given, c) : given;
        if (isContentMap(success) && format !== undefined)
          return sendFormat(c, success, format, body);
        if (!isFile(success)) return c.json(body as never, 200);
        const sent = body as FileBody;
        return c.body(sent.body, 200, {
          "Content-Type": sent.contentType ?? "application/octet-stream",
        });
      },
      redirect: (location: string) => {
        const declared = route.responses[303];
        if (!isRedirect(declared))
          throw new Error(
            `${c.req.method} ${routePath(c)} declares no redirect. Add 303: redirect() to responses`,
          );
        return c.redirect(
          allowedLocation(location, declared[REDIRECT].origins),
          303,
        );
      },
      failure: async (error: ReturnedError) => {
        const { code, details } = codeAndDetails(error);
        const declared = findDeclaredFailure(failures, code, c);
        const page = await errorPageFor(c, { code, ...declared });
        return (
          page ??
          c.json(errorBody(code, declared.message, details), declared.status)
        );
      },
    } as unknown as Reply<Built<C>>;

    // R is not fixed here, so TS cannot match it up and we re-type it. Callers are guarded by the type of fn
    return fn(c as never, reply) as never;
  };

  return [route, handler] as const;
};
