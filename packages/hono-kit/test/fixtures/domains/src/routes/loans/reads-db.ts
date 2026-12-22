// expect: domains(imports) | may not import drizzle-orm. A route does not touch the database
// expect: domains(imports) | may not import drizzle-orm/sqlite-core. A route does not touch the database
// expect: domains(imports) | may not import #/db/schema. A route does not touch the database
import { eq } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { loan } from "#/db/schema";

export const GET = [eq, alias, loan];
