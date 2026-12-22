// expect: domains(imports) | usecases do not write SQL
import { eq } from "drizzle-orm";

export const condition = eq;
