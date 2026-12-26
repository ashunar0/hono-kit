import { err, ok, type Result } from "hono-kit/result";

const TooMany = { code: "TOO_MANY", message: "Too many books" } as const;

export const canBorrow = (count: number): Result<number, typeof TooMany.code> =>
  count < 5 ? ok(count) : err(TooMany.code);
