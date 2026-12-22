import { isNull } from "drizzle-orm";
import { loan } from "#/db/schema";

export const onLoan = () => isNull(loan.returnedAt);
