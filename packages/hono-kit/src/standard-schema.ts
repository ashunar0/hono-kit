/**
 * Types for Standard Schema (https://standardschema.dev). hono-kit does not pick a schema library;
 * it accepts anything that has this shape (zod, valibot, ...). Types only, so no added dependency
 */
export interface StandardSchema<Input = unknown, Output = Input> {
  readonly "~standard": {
    readonly version: 1;
    readonly vendor: string;
    readonly types?:
      { readonly input: Input; readonly output: Output } | undefined;
    readonly validate: (
      value: unknown,
    ) => StandardResult<Output> | Promise<StandardResult<Output>>;
  };
}

export type StandardResult<Output> =
  | { readonly value: Output; readonly issues?: undefined }
  | { readonly issues: ReadonlyArray<StandardIssue> };

/** One problem a schema found. path is where in the value (`["items", 0, "name"]`), missing for the value itself */
export type StandardIssue = {
  readonly message: string;
  readonly path?: ReadonlyArray<PropertyKey | { readonly key: PropertyKey }>;
};

export type InferInput<S extends StandardSchema<any, any>> = NonNullable<
  S["~standard"]["types"]
>["input"];

export type InferOutput<S extends StandardSchema<any, any>> = NonNullable<
  S["~standard"]["types"]
>["output"];

/** A schema that can produce JSON Schema. Needed only for OpenAPI documents (Standard JSON Schema) */
export type JsonSchemaCapable = {
  readonly "~standard": {
    readonly jsonSchema: {
      readonly input: (options: JsonSchemaOptions) => Record<string, unknown>;
      readonly output: (options: JsonSchemaOptions) => Record<string, unknown>;
    };
  };
};

export type JsonSchemaOptions = {
  target: string;
  /** Library-specific options. Libraries that do not know them ignore them */
  libraryOptions?: Record<string, unknown>;
};

/** Makes a schema of a library whose schemas cannot produce JSON Schema themselves into one that can (valibot's toStandardJsonSchema) */
export type ToStandardJsonSchema = (schema: any) => JsonSchemaCapable;

/** What toJsonSchema takes. toStandardJsonSchema reaches the schemas inside hono-kit's own (the items of pageResponseSchema) */
export type ToJsonSchemaOptions = JsonSchemaOptions & {
  toStandardJsonSchema?: ToStandardJsonSchema;
};

/** The vendor of the schemas made by hnkSchema */
const HNK_VENDOR = "hnk";

const canEmitJsonSchema = (
  schema: StandardSchema<any, any>,
): schema is StandardSchema<any, any> & JsonSchemaCapable =>
  "jsonSchema" in schema["~standard"];

/**
 * Converts a schema to JSON Schema. Throws, with what to use instead, if the schema cannot.
 * Drops each schema's `$schema`, since it is embedded in the document
 */
export const toJsonSchema = (
  schema: StandardSchema<any, any>,
  io: "input" | "output",
  options: ToJsonSchemaOptions,
): Record<string, unknown> => {
  const { toStandardJsonSchema, ...given } = options;
  const { vendor } = schema["~standard"];
  const capable = canEmitJsonSchema(schema) ? schema : toStandardJsonSchema?.(schema);
  if (capable === undefined)
    throw new Error(
      `This schema (${vendor}) cannot produce JSON Schema. Pass toStandardJsonSchema (for valibot, the one of @valibot/to-json-schema) in the options of openapiDocument, or use a schema that implements Standard JSON Schema`,
    );

  // Only hono-kit's own schemas hold other schemas to convert; a library gets the options of Standard JSON Schema alone
  const { $schema: _, ...converted } = capable["~standard"].jsonSchema[io](
    vendor === HNK_VENDOR ? options : given,
  );

  return converted;
};

/**
 * Creates a schema owned by hono-kit. Validation and JSON Schema are written by hand, with no library dependency.
 * The caller decides the types (Input, Output) to match the validation
 */
export const hnkSchema = <Input, Output>(
  validate: (
    value: unknown,
  ) => StandardResult<Output> | Promise<StandardResult<Output>>,
  jsonSchema: (
    io: "input" | "output",
    options: ToJsonSchemaOptions,
  ) => Record<string, unknown>,
): StandardSchema<Input, Output> & JsonSchemaCapable => ({
  "~standard": {
    version: 1,
    vendor: HNK_VENDOR,
    validate,
    jsonSchema: {
      input: (options) => jsonSchema("input", options),
      output: (options) => jsonSchema("output", options),
    },
  },
});

/** Returns a single validation issue */
export const issue = (message: string) => ({ issues: [{ message }] }) as const;
