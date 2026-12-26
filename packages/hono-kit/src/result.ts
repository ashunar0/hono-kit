/**
 * A type for returning expected failures as values.
 *
 * You must narrow on ok before reading value, so failure handling cannot be skipped.
 * List the possible failures in E. Unexpected failures (the DB is down, ...) are still thrown
 */

/**
 * The mark of what ok() and err() return. A handler returns its success as it is, so a body such as `{ ok: false }`
 * must not pass for a Result. Symbol.for, so two copies of hono-kit in one app know each other's
 */
export const RESULT: unique symbol = Symbol.for("hnk.result");

export type Ok<T> = {
  readonly [RESULT]: true;
  readonly ok: true;
  readonly value: T;
};
export type Err<E> = {
  readonly [RESULT]: true;
  readonly ok: false;
  readonly error: E;
};
/** Made with ok() and err() only: an object written by hand (`{ ok: true, value }`) has no mark, and does not type-check */
export type Result<T, E> = Ok<T> | Err<E>;

/** The mark is not enumerable, so a Result still equals `{ ok: true, value }` in a test and shows as that in a log */
const marked = <R extends object>(result: R) =>
  Object.defineProperty(result, RESULT, { value: true }) as R & {
    readonly [RESULT]: true;
  };

export const ok = <T>(value: T): Ok<T> => marked({ ok: true, value });

/** const keeps the code a literal (`err(NotFound.code)` is an err of "NOT_FOUND", not of string), so it is checked against what may be returned */
export const err = <const E>(error: E): Err<E> => marked({ ok: false, error });

export const isResult = (value: unknown): value is Result<unknown, unknown> =>
  typeof value === "object" && value !== null && RESULT in value;

/** Neither a Result, nor a Response (which has arrayBuffer), nor a Promise of one (then) */
type Unmarked = {
  readonly [RESULT]?: never;
  readonly arrayBuffer?: never;
  readonly then?: never;
};

/**
 * A value returned as it is. Without this, an err whose code is not declared would pass as a success that has
 * the same keys (`{ ok: boolean }`), and a Response as one with few keys
 */
export type Plain<T> = unknown extends T
  ? (object & Unmarked) | string | number | boolean | null | undefined
  : T extends object
    ? T & Unmarked
    : T;

type ValueOf<R> = R extends { ok: true; value: infer T } ? T : never;
type ErrorOf<R> = R extends { ok: false; error: infer E } ? E : never;

/**
 * Changes the value of an ok and leaves an err as it is: `return mapOk(await cancelEvent(db, id), eventResponse)`.
 * The types are read from the whole Result, not inferred as T and E: one that joins the failures of two calls has two errs
 */
export const mapOk = <R extends Result<unknown, unknown>, U>(
  result: R,
  change: (value: ValueOf<R>) => U,
): Result<U, ErrorOf<R>> =>
  result.ok
    ? ok(change(result.value as ValueOf<R>))
    : err(result.error as ErrorOf<R>);
