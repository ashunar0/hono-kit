// expect: hnk(route-exports-endpoints) | not created with createHandler
import { defineHandler } from "hono/handler";

export const GET = defineHandler((c) => c.body(null));
