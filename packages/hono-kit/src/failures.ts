/**
 * Failure data. It knows no HTTP status, so code that is not HTTP (cron, queues, the app's own rules) may import it too.
 * The three that mean the same everywhere (401, 403, 404) are the standards kept here.
 * The app writes its own as `{ code, message } as const`, wherever it keeps its rules
 */

import type { StandardSchema } from "./standard-schema.js";

/**
 * A failure owned by the thing (model): a code and a default message. It knows no HTTP status: the declaration of
 * each API says it (`response: { 200: invoiceSchema, 409: NotDraft }`).
 * `export const NotDraft = { code: "NOT_DRAFT", message: "…" } as const;`
 * When the client needs the numbers behind it, add `details: z.object({ ... })`: that failure is then
 * always returned with them (`{ code, details }`), and the client's type knows their shape from the code
 */
export type Failure<K extends string = string> = {
  readonly code: K;
  readonly message: string;
  readonly details?: StandardSchema<any, any>;
  /** Until 0.21 a failure had a kind, which decided its status. One left behind is a type error that says so */
  readonly kind?: "Remove kind: the status is written where the failure is declared, e.g. response: { 409: ... }";
};

export const Unauthorized = {
  code: "UNAUTHORIZED",
  message: "Authentication required",
} as const;

export const NotFound = {
  code: "NOT_FOUND",
  message: "Not found",
} as const;

export const Forbidden = {
  code: "FORBIDDEN",
  message: "This operation is not allowed",
} as const;
