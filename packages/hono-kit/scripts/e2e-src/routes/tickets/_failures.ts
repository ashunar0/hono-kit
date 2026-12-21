/**
 * Failures of /tickets, to check createHandler's err
 */
import { z } from "zod";

export const SoldOut = {
  code: "SOLD_OUT",
  kind: "conflict",
  message: "Sold out",
  details: z.object({ left: z.number() }),
} as const;
export const NotOpen = { code: "NOT_OPEN", kind: "unprocessable", message: "Not open" } as const;
