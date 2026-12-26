import { allowAnonymous, createApp, createHandler, pageQuerySchema, pageResponseSchema, registerEndpoint } from "hono-kit";
import { openapiDocument } from "hono-kit/openapi";
import { expect, it } from "vitest";
import { z } from "zod";

/** A schema that validates but cannot produce JSON Schema itself, as valibot's are */
const plain = <S extends z.ZodType>(schema: S) => {
  const { version, validate, types } = schema["~standard"] as {
    version: 1;
    validate: (value: unknown) => { value: z.output<S>; issues?: undefined };
    types?: { input: z.input<S>; output: z.output<S> };
  };
  return { schema, "~standard": { version, vendor: "plain", validate, types } };
};
/** What valibot's toStandardJsonSchema does for such a schema */
const convert = (wrapped: { schema: z.ZodType }) => wrapped.schema as never;

const book = plain(z.object({ id: z.string() }));
const info = { title: "e2e", version: "0" };

const app = createApp();
registerEndpoint(
  app,
  "GET",
  "/books",
  createHandler(
    {
      auth: allowAnonymous,
      query: pageQuerySchema(plain(z.object({ author: z.string().optional() }))),
      response: { 200: pageResponseSchema(book) },
    },
    () => ({ items: [], nextCursor: null }),
  ),
);

it("converts the schemas of a library that cannot, also inside hono-kit's own", () => {
  const doc = openapiDocument(app, info, { toStandardJsonSchema: convert });

  expect(doc.paths["/books"]?.get).toMatchObject({
    parameters: [{ name: "author" }, { name: "cursor" }, { name: "limit" }],
    responses: {
      "200": {
        content: {
          "application/json": {
            schema: {
              properties: { items: { items: { type: "object", properties: { id: { type: "string" } } } } },
            },
          },
        },
      },
    },
  });
});

it("says what to pass when a schema cannot be converted", () => {
  expect(() => openapiDocument(app, info)).toThrow(/plain.*toStandardJsonSchema/);
});

it("lists the named schemas in components, and has no components without them", () => {
  const doc = openapiDocument(createApp(), info, {
    toStandardJsonSchema: convert,
    components: { schemas: { Book: book, Author: z.object({ name: z.string() }) } },
  });

  expect(doc.components?.schemas).toMatchObject({
    Book: { properties: { id: { type: "string" } } },
    Author: { properties: { name: { type: "string" } } },
  });
  expect(doc.components?.schemas.Book).not.toHaveProperty("$schema");
  expect(openapiDocument(createApp(), info)).not.toHaveProperty("components");
});
