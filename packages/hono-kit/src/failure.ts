import type { Context, ErrorHandler, MiddlewareHandler } from "hono";
import { HTTPException } from "hono/http-exception";
import { routePath } from "hono/route";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { errorPageFor } from "./error-page.js";
import type { Failure, FailureKind } from "./failures.js";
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

/**
 * Maps failure kinds to HTTP statuses. Only this one place holds it (same idea as Go's errors.go or gRPC status codes).
 * Add a kind only when a failure appears that none of the existing ones can express
 */
const FAILURE_STATUS = {
  unauthenticated: 401,
  forbidden: 403,
  notFound: 404,
  conflict: 409,
  unprocessable: 422,
  upstream: 502,
} as const satisfies Record<FailureKind, ContentfulStatusCode>;

/** Failures errorResponses accepts. A Failure gets its status from its kind; an HttpError carries its own */
export type AnyFailure = Failure | HttpError;

/** Turns a Failure into an HttpError with the status of its kind. An HttpError is returned as is */
export type ToHttpError<F extends AnyFailure> =
  F extends Failure<infer K, infer Kind>
    ? HttpError<K, (typeof FAILURE_STATUS)[Kind]> &
        (F extends { details: infer D extends StandardSchema<any, any> }
          ? { readonly details: D }
          : unknown)
    : F;

export const toHttpError = <const F extends AnyFailure>(
  failure: F,
): ToHttpError<F> =>
  ("status" in failure
    ? failure
    : {
        ...httpError(
          failure.code,
          FAILURE_STATUS[failure.kind],
          failure.message,
        ),
        ...(failure.details && { details: failure.details }),
      }) as ToHttpError<F>;

/** `export const NotFound = httpError("NOT_FOUND", 404, "Not found");` */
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
 * Creates a failure raised at the HTTP entry point. Outside handlers, e.g. in middleware: `throw fail(Unauthorized)`.
 * A failure that declares details is returned with them through reply.failure, never thrown
 */
export const fail = (
  failure: (HttpError | Failure) & { readonly details?: undefined },
  message = failure.message,
) => {
  const error = toHttpError(failure);

  return new HnkError(error.code, error.status, message);
};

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
