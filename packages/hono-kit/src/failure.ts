import type { Context, ErrorHandler, MiddlewareHandler } from "hono";
import { HTTPException } from "hono/http-exception";
import { routePath } from "hono/route";
import type {
  ClientErrorStatusCode,
  ContentfulStatusCode,
  ServerErrorStatusCode,
} from "hono/utils/http-status";
import { errorPageFor } from "./error-page.js";
import type { Failure } from "./failures.js";
import { logUnhandled } from "./log.js";
import {
  hnkSchema,
  issue,
  type StandardIssue,
  type StandardSchema,
} from "./standard-schema.js";

/** One failure returned over HTTP. Has a code, a status and a default message */
export type HttpError<
  K extends string = string,
  S extends ContentfulStatusCode = ContentfulStatusCode,
> = {
  readonly code: K;
  readonly status: S;
  readonly message: string;
};

/** A failure as the route keeps it: with the shape of its details, when it declares them */
export type DeclaredError = HttpError & {
  readonly details?: StandardSchema<any, any>;
};

/** The statuses a failure may have: 4xx and 5xx */
export type FailureStatus = ClientErrorStatusCode | ServerErrorStatusCode;

/** Failures by status, as an API or a guard declares them: `{ 404: NotFound, 409: [EventFull, EventCancelled] }` */
export type FailureMap = {
  readonly [S in FailureStatus]?: Failure | readonly Failure[];
};

type OneOf<T> = T extends readonly unknown[] ? T[number] : T;

type ToHttpError<F, S extends FailureStatus> =
  F extends Failure<infer K>
    ? HttpError<K, S> &
        (F extends { details: infer D extends StandardSchema<any, any> }
          ? { readonly details: D }
          : unknown)
    : never;

/** A key as a number: a key that came through a spread (`{ ...common, 404: NotFound }`) is "404" in the type */
type StatusOfKey<K> = K extends `${infer N extends number}` ? N : K;
type StatusesOf<M> = StatusOfKey<keyof M> & FailureStatus;
type FailureAt<M, S extends PropertyKey> = M extends {
  readonly [P in S]?: infer F;
}
  ? OneOf<F>
  : never;

/** Every failure of a FailureMap, each with the status it is under */
export type HttpErrorsOf<M> = {
  [S in StatusesOf<M>]: ToHttpError<FailureAt<M, S>, S>;
}[StatusesOf<M>];

export const httpErrorsOf = (failures: FailureMap): DeclaredError[] =>
  Object.entries(failures).flatMap(([status, given]) =>
    [given ?? []].flat().map(({ code, message, details }: Failure) => ({
      ...httpError(code, Number(status) as FailureStatus, message),
      ...(details && { details }),
    })),
  );

/** The literal codes under that status */
type CodeAt<M, S> = S extends FailureStatus
  ? FailureAt<M, S> extends infer F
    ? F extends { code: infer K extends string }
      ? string extends K
        ? never
        : K
      : never
    : never
  : never;

/** The statuses that share a code with another one */
type RepeatedStatus<M> = {
  [S in StatusesOf<M>]: [
    Extract<CodeAt<M, S>, CodeAt<M, Exclude<StatusesOf<M>, S>>>,
  ] extends [never]
    ? never
    : S;
}[StatusesOf<M>];

/**
 * What is wrong in a declaration, by status, to underline it with the reason ({} when nothing is).
 * Success: the status of the success schema, when the declaration has one
 */
export type FailureMapMistakes<M, Success = never> = {
  readonly [S in Exclude<
    StatusOfKey<keyof M>,
    Success | FailureStatus
  >]: "A failure is under 4xx or 5xx, and the success under 200";
} & {
  readonly [S in RepeatedStatus<M>]: "This code is under another status too. In one declaration, a code has one status";
};

/** A failure with its status, for what has no declaration to say it: `throw fail(httpError("RATE_LIMITED", 429, "Too many requests"))` */
export const httpError = <
  const K extends string,
  const S extends ContentfulStatusCode,
>(
  code: K,
  status: S,
  message: string,
): HttpError<K, S> => ({ code, status, message });

/** When the client accepts none of the formats a route declares. Added automatically to such routes */
export const NotAcceptable = httpError(
  "NOT_ACCEPTABLE",
  406,
  "None of the accepted formats can be returned",
);

/** What was wrong with each field, by its name: `{ amount: ["Too small"], "items.0.name": ["Required"] }` (as in Laravel or Rails) */
export type FieldErrors = Record<string, string[]>;

const fieldErrorsSchema = hnkSchema<FieldErrors, FieldErrors>(
  (value) =>
    typeof value === "object" &&
    value !== null &&
    Object.values(value).every(
      (messages) =>
        Array.isArray(messages) &&
        messages.every((m) => typeof m === "string"),
    )
      ? { value: value as FieldErrors }
      : issue("details must map each field to its messages"),
  () => ({
    type: "object",
    additionalProperties: { type: "array", items: { type: "string" } },
  }),
);

/**
 * When input validation fails. Used by createEndpoint.
 * details names each field that was wrong, with every reason; a problem with the input as a whole
 * (not JSON, not an object) is the message, with no fields
 */
export const ValidationError: HttpError<"VALIDATION_ERROR", 400> & {
  readonly details: typeof fieldErrorsSchema;
} = {
  ...httpError("VALIDATION_ERROR", 400, "Invalid request"),
  details: fieldErrorsSchema,
};

/** The field a problem belongs to, its path joined with "." (`items.0.name`). "" for the input as a whole */
const fieldOf = (path: StandardIssue["path"] = []) =>
  path
    .map((segment) =>
      String(typeof segment === "object" ? segment.key : segment),
    )
    .join(".");

/** A failure hono-kit raised itself (as opposed to one Hono or the app threw) */
export class HnkError extends HTTPException {
  constructor(
    readonly code: string,
    status: ContentfulStatusCode,
    message: string,
    readonly details?: unknown,
  ) {
    super(status, { message });
  }
}

/** The ValidationError for these problems: every field's reasons in details */
export const invalid = (issues: readonly StandardIssue[]) => {
  const fields: FieldErrors = {};
  let whole: string | undefined;
  for (const { message, path } of issues) {
    const field = fieldOf(path);
    if (field === "") whole ??= message;
    else (fields[field] ??= []).push(message);
  }
  return new HnkError(
    ValidationError.code,
    ValidationError.status,
    whole ?? ValidationError.message,
    fields,
  );
};

/**
 * Creates a failure raised in plain middleware: `throw fail(httpError("RATE_LIMITED", 429, "Too many requests"))`.
 * A handler and a guard return err(code) instead, which their types check
 */
export const fail = (
  failure: HttpError & { readonly details?: undefined },
  message = failure.message,
) => new HnkError(failure.code, failure.status, message);

/** What err holds: a code, or a code with its details */
export type ReturnedError = string | { code: string; details: unknown };

export const codeAndDetails = (error: ReturnedError) =>
  typeof error === "string" ? { code: error, details: undefined } : error;

export const errorBody = (code: string, message: string, details?: unknown) => ({
  error: details === undefined ? { code, message } : { code, message, details },
});

/**
 * Where a request is in an hnk handler: "validating" once its auth and middleware have let it through, "started" once
 * the handler itself runs. Kept per request rather than in c's variables, so it does not show up in the app's Env
 */
const stages = new WeakMap<Context, "validating" | "started">();

/**
 * The last middleware of an hnk handler: what is thrown from here until the handler starts is about the input.
 * A new one per handler, so the handler's declaration (ROUTE) can ride on it: Hono registers the parts of a
 * composed handler one by one, so what is attached to the composed one is not in app.routes
 */
export const markValidating = (): MiddlewareHandler => async (c, next) => {
  stages.set(c, "validating");
  await next();
};

/** The handler has started: a 400 it throws is its own, not the input's */
export const markStarted = (c: Context) => {
  stages.set(c, "started");
};

type StandardIssues = Parameters<typeof invalid>[0];

/**
 * Hono's defineHandler answers input it cannot read or that fails a schema with its own HTTPException(400).
 * It hands that to onError where it is thrown (as every Hono middleware chain does), so it is turned into the
 * ValidationError every handler with input declares here. Only the first target that failed is reported
 * (param → query → header → cookie → json), as each field is named in it
 */
const asValidationError = (error: Error, c: Context): Error => {
  if (
    !(error instanceof HTTPException) ||
    error instanceof HnkError ||
    error.status !== 400 ||
    stages.get(c) !== "validating"
  )
    return error;
  const failed = (error.cause as { issues?: { issues: StandardIssues }[] } | undefined)?.issues?.[0];
  return invalid(failed?.issues ?? [{ message: error.message }]);
};

/** The single exit for every failure. `app.onError(onError)` */
export const onError: ErrorHandler = async (thrown, c) => {
  const error = asValidationError(thrown, c);
  const shown =
    error instanceof HnkError
      ? {
          code: error.code,
          status: error.status,
          message: error.message,
          details: error.details,
        }
      : error instanceof HTTPException
        ? { code: "INTERNAL", status: error.status, message: error.message }
        : { code: "INTERNAL", status: 500, message: "Internal Server Error" };
  // The route's shape (/invoices/:id) rather than the URL, so failures of one endpoint count together.
  // -1 is the endpoint even when a middleware threw. The ray joins it to the request in the Workers logs
  if (!(error instanceof HTTPException))
    logUnhandled(
      { method: c.req.method, route: routePath(c, -1), ray: c.req.header("cf-ray") ?? null },
      error,
    );

  // An HTML request to a page gets the app's error page, if it has one
  const page = await errorPageFor(c, shown);
  return (
    page ??
    c.json(
      errorBody(shown.code, shown.message, "details" in shown ? shown.details : undefined),
      shown.status as ContentfulStatusCode,
    )
  );
};
