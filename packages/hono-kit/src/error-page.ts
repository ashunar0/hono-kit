/**
 * The app's one error page. `app.use("*", errorPage((failure) => ...))` in src/main.ts, before registerRoutes(app).
 * It is shown for a page (a createHandler handler with no response), and for an endpoint that returns HTML when the client
 * asked for HTML; everyone else still gets the JSON failure.
 * Both ways a failure leaves are covered: reply.failure in the handler, and what is thrown before it (401, 400, 406) or by mistake (500)
 */
import type { Context, MiddlewareHandler } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";

import { negotiate, isContentMap, type Rendered } from "./content.js";
import { allowedLocation } from "./redirect.js";
import type { RouteConfig } from "./route-types.js";

/** What the page is told about the failure */
export type ShownFailure = { code: string; status: number; message: string };

/**
 * A page, somewhere to send people instead (`{ redirect: "/login" }`, a path of this app),
 * or a Response: `c.render(<NotFound />, { title })` draws the page inside the app's layout
 */
export type ErrorPageResult = Rendered | { redirect: string } | Response;

/** c already carries the failure's status, so `c.render(...)` answers with it */
type Render = (
  failure: ShownFailure,
  c: Context,
) => ErrorPageResult | Promise<ErrorPageResult>;

// Kept per request rather than in c's variables, so they do not show up in the app's Env
const renders = new WeakMap<Request, Render>();
const formats = new WeakMap<Request, string>();

/** Registers the error page for the requests below it */
export const errorPage =
  (render: Render): MiddlewareHandler =>
  async (c, next) => {
    renders.set(c.req.raw, render);
    await next();
  };

/** Remembers which format this endpoint will answer in, before auth runs, so a 401 knows it is for a page */
export const rememberFormat =
  (route: RouteConfig): MiddlewareHandler =>
  async (c, next) => {
    const success = route.responses[200];
    const format = isContentMap(success)
      ? negotiate(c.req.header("Accept"), Object.keys(success))
      : undefined;
    if (format !== undefined) formats.set(c.req.raw, format);
    await next();
  };

/**
 * Marks the request as one for a page (a createHandler handler with no response), before auth runs:
 * its failures are shown on the error page whatever the request accepts
 */
export const rememberPage: MiddlewareHandler = async (c, next) => {
  formats.set(c.req.raw, "text/html");
  await next();
};

/** The error page for this failure, or undefined when JSON should be sent (no page, or not an HTML request) */
export const errorPageFor = async (
  c: Context,
  failure: ShownFailure,
): Promise<Response | undefined> => {
  const render = renders.get(c.req.raw);
  if (render === undefined || formats.get(c.req.raw) !== "text/html")
    return undefined;

  c.status(failure.status as ContentfulStatusCode);
  // Stopped before the guard set it (a 401, a failed input): the layout reads it as signed out
  if (c.get("currentUser") === undefined) c.set("currentUser", null);
  const result = await render(failure, c);
  if (result instanceof Response) return result;
  if (typeof result === "object" && "redirect" in result)
    return c.redirect(allowedLocation(result.redirect, []), 303);
  return c.html(result, failure.status as ContentfulStatusCode);
};
