/**
 * The client of the app's API for the browser: Hono's hc, answering `{ data, error }` instead of a Response.
 * hc still builds the URLs and sends the requests. Only what a request answers is changed here.
 * This runs in the browser, so it imports nothing but hono/client (no schemas, no server code)
 */
import type { Hono } from "hono";
import { hc, type ClientRequestOptions, type ClientResponse } from "hono/client";
import type { SuccessStatusCode } from "hono/utils/http-status";

/** An error no endpoint declares: any of them may crash (hono-kit's onError answers it) */
export type InternalError = { code: "INTERNAL"; message: string; status: number };

/**
 * The server, or something in front of it, answered what the API never does: the HTML of a 502, a page instead of
 * JSON, a failure in another shape. status is the one received, so it may be a 200
 */
export type UnexpectedResponse = {
  code: "UNEXPECTED_RESPONSE";
  message: string;
  status: number;
};

/** No answer: offline, a refused connection, a timeout, a connection lost halfway. cause is what was thrown */
export type NetworkError = {
  code: "NETWORK_ERROR";
  message: string;
  status?: undefined;
  cause: unknown;
};

/** The caller stopped the request with an AbortSignal. cause is the reason given to abort() */
export type Aborted = {
  code: "ABORTED";
  message: string;
  status?: undefined;
  cause: unknown;
};

/** The errors any request may end in, besides the failures its endpoint declares */
export type CommonError = InternalError | UnexpectedResponse | NetworkError | Aborted;

type ContentlessSuccess = 204 | 205;

/** What a success gives. never when it is declared as something other than JSON: call hc for that one */
type DataOf<R> =
  R extends ClientResponse<infer T, infer S, infer F>
    ? S extends ContentlessSuccess
      ? null
      : S extends SuccessStatusCode
        ? // A handler that returns a plain Response declares nothing
          string extends F
          ? unknown
          : F extends "json"
            ? T
            : never
        : never
    : never;

/** The failures an endpoint declares, each code with its status */
type FailureOf<R> =
  R extends ClientResponse<infer T, infer S, any>
    ? S extends SuccessStatusCode
      ? never
      : T extends { error: infer E extends { code: string } }
        ? E & { status: S }
        : never
    : never;

/** The answer to a request. Once error is ruled out, data has its type */
export type Reply<R> =
  | { data: DataOf<R>; error: null }
  | { data: null; error: FailureOf<R> | CommonError };

/**
 * hc's client with every request answering a Reply. What sends no request ($url, $path, $ws) is hc's own.
 * The name is looked at first: asking of every path whether it is a function makes a large API slow to check
 */
export type Client<T> = {
  [K in keyof T]: K extends `$${string}`
    ? T[K] extends (...args: infer A) => Promise<infer R>
      ? (...args: A) => Promise<Reply<R>>
      : T[K] extends (...args: any) => unknown
        ? T[K]
        : Client<T[K]>
    : Client<T[K]>;
};

const JSON_TYPE = /^application\/(?:[\w.-]+\+)?json\s*(?:;|$)/i;

/** The JSON in the body, or undefined when there is none. Throws only when the connection is lost while reading */
const readJson = async (res: Response): Promise<unknown> => {
  if (!JSON_TYPE.test(res.headers.get("content-type") ?? "")) {
    // Not read, as it may be a stream that never ends. Closed, so the connection is not kept for it
    res.body?.cancel().catch(() => {});
    return undefined;
  }
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

const failureIn = (body: unknown) => {
  const { error } = (body ?? {}) as {
    error?: { code?: unknown; message?: unknown } | null;
  };
  return typeof error?.code === "string" && typeof error.message === "string"
    ? error
    : undefined;
};

const toReply = async (res: Response) => {
  if (res.status === 204 || res.status === 205) return { data: null, error: null };

  const body = await readJson(res);
  if (res.ok && body !== undefined) return { data: body, error: null };

  const failure = res.ok ? undefined : failureIn(body);
  return {
    data: null,
    error: failure
      ? { ...failure, status: res.status }
      : {
          code: "UNEXPECTED_RESPONSE",
          message: `Not a response of the API: ${res.status} ${res.statusText}`.trimEnd(),
          status: res.status,
        },
  };
};

/** A timeout is no answer in time, not the caller's wish to stop, though both come from an AbortSignal */
const toThrownReply = (thrown: unknown, signal: AbortSignal | null | undefined) => {
  const cause: unknown = signal?.aborted ? signal.reason : thrown;
  const name = (cause as { name?: unknown } | null | undefined)?.name;
  const aborted = name !== "TimeoutError" && (signal?.aborted || name === "AbortError");
  return {
    data: null,
    error: {
      code: aborted ? "ABORTED" : "NETWORK_ERROR",
      message: cause instanceof Error ? cause.message : String(cause),
      cause,
    },
  };
};

type HcNode = ((...args: unknown[]) => unknown) & Record<string, unknown>;

/** Follows hc's own proxy (`api.events[":id"].$get`) and changes only the calls that send a request: those are promises */
const wrap = (node: HcNode, options: ClientRequestOptions | undefined): HcNode =>
  new Proxy(node, {
    get: (target, key) => {
      const next = Reflect.get(target, key) as HcNode | undefined;
      return next && wrap(next, options);
    },
    apply: (target, _this, args: [unknown?, ClientRequestOptions?]) => {
      const sent = target(...args);
      if (!(sent instanceof Promise)) return sent;
      const signal = args[1]?.init?.signal ?? options?.init?.signal;
      return (sent as Promise<Response>)
        .then(toReply)
        .catch((thrown: unknown) => toThrownReply(thrown, signal));
    },
  });

/**
 * `const api = createClient<AppType>("/")`, with hc's own arguments.
 * `const { data, error } = await api.events[":id"].join.$post({ param: { id } })` never throws: check error, then use data
 */
export const createClient = <
  T extends Hono<any, any, any>,
  Prefix extends string = string,
>(
  baseUrl: Prefix,
  options?: ClientRequestOptions,
) =>
  wrap(hc<T, Prefix>(baseUrl, options) as HcNode, options) as Client<
    ReturnType<typeof hc<T, Prefix>>
  >;
