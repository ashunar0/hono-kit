/**
 * A type for returning expected failures as values.
 *
 * You must narrow on ok before reading value, so failure handling cannot be skipped.
 * List the possible failures in E. Unexpected failures (the DB is down, ...) are still thrown
 */
export type Result<T, E> = { ok: true; value: T } | { ok: false; error: E };

export const ok = <T>(value: T) => ({ ok: true, value }) as const;

/** const keeps the code a literal (`err(NotFound.code)` is an err of "NOT_FOUND", not of string), so it is checked against what may be returned */
export const err = <const E>(error: E) => ({ ok: false, error }) as const;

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
