/**
 * Entry point of hono-kit. The contents live in one file per role.
 * - handler.ts: one handler for an API or a page (createHandler). The successor of createEndpoint
 * - endpoint.ts + router.ts: endpoint declarations and handlers (createEndpoint, registerEndpoint, reply, guard, provideDeps)
 * - failure.ts: failures returned over HTTP (httpError, fail, onError)
 * - auth.ts: who may call (requireAuth, optionalAuth, allowAnonymous) and who is signed in (CurrentUser, UserId)
 * - entry.ts: what non-HTTP entry points receive (cron, queue), whatever runs them
 * - worker.ts: the Cloudflare Workers entry point (createWorker). Imported from "hono-kit/worker", not from here,
 *   so the rest of hono-kit knows nothing of Workers
 * - content.ts: one response in several formats (JSON, HTML, ...), chosen by Accept
 * - error-page.ts: the app's one error page (errorPage), for HTML requests to pages
 * - file.ts: file responses (file), sent as they are
 * - redirect.ts: redirect responses (redirect) and which locations they may go to
 * - page-schema.ts: HTTP input/output shapes for list pagination
 */
export { err, mapOk, ok, type Result } from "./result.js";
export type { Cursor, Page, PageQuery } from "./page.js";

export type {
  ClockVariables,
  DepsContext,
  DepsVariables,
  Register,
  RegisteredEnv,
} from "./register.js";
export {
  createHandler,
  type CreatedHandler,
  type HandlerContext,
  type HandlerDeclaration,
  type HandlerInput,
  type HandlerOptions,
  type HandlerReturn,
} from "./handler.js";
export {
  allowAnonymous,
  getCurrentUser,
  optionalAuth,
  requireAuth,
  requireSameOrigin,
  setCurrentUserForNotFound,
  userId,
  type CurrentUser,
  type PageEnv,
  type SessionUser,
  type UserId,
} from "./auth.js";
export { errorResponses, guard, provideDeps, type Guard } from "./endpoint.js";
export {
  createEndpoint,
  createApp,
  registerEndpoint,
  type Endpoint,
  type EndpointDeclaration,
  type EndpointSchema,
} from "./router.js";
export {
  Forbidden,
  NotFound,
  Unauthorized,
  type Failure,
} from "./failures.js";
export {
  fail,
  httpError,
  NotAcceptable,
  onError,
  ValidationError,
  type FailureMap,
  type FailureStatus,
  type HttpError,
} from "./failure.js";
export {
  createCron,
  type Cron,
  type CronContext,
  type JobContext,
  type QueueContext,
  runScheduled,
} from "./entry.js";
export { type ContentMap, type Rendered, type Renderer } from "./content.js";
export {
  errorPage,
  type ErrorPageResult,
  type ShownFailure,
} from "./error-page.js";
export { file, type FileBody, type FileResponse } from "./file.js";
export { redirect, type RedirectResponse } from "./redirect.js";
export {
  pageQuerySchema,
  pageResponse,
  pageResponseSchema,
} from "./page-schema.js";
