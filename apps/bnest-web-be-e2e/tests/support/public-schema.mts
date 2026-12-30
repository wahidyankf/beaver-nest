// Exercises every mutation field the public GraphQL schema declares, over HTTP, so a
// scenario can tell whether any of them commits a system message. The fields come from
// the schema's own introspection answer, never from a list kept here. Each field's
// arguments are filled by name from the caller's values; a field with a required argument
// no value names cannot be exercised, and is reported so, never skipped. The application
// test support's `BnestApp.Test.PublicMutationProbe` does the same below HTTP.

import {
  isArray,
  isRecord,
} from "../../../../libs/ts-test-support/src/e2e/json-object.mts";

export const INTROSPECTION = `{
  __schema {
    mutationType {
      fields {
        name
        args { name type { ...TypeRef } }
        type { ...TypeRef }
      }
    }
  }
}

fragment TypeRef on __Type {
  kind
  name
  ofType { kind name ofType { kind name ofType { kind name } } }
}`;

// The innermost level the fragment selects carries no `ofType`.
export interface TypeRef {
  readonly kind: string;
  readonly name: string | null;
  readonly ofType?: TypeRef | null;
}

export interface IntrospectedArgument {
  readonly name: string;
  readonly type: TypeRef;
}

export interface IntrospectedField {
  readonly name: string;
  readonly args: readonly IntrospectedArgument[];
  readonly type: TypeRef;
}

export interface IntrospectionResult {
  readonly __schema: {
    readonly mutationType: {
      readonly fields: readonly IntrospectedField[];
    } | null;
  };
}

function isTypeRef(value: unknown): value is TypeRef {
  if (!isRecord(value)) {
    return false;
  }
  const { kind, name, ofType } = value;
  return (
    typeof kind === "string" &&
    (name === null || typeof name === "string") &&
    (ofType === undefined || ofType === null || isTypeRef(ofType))
  );
}

function isIntrospectedArgument(value: unknown): value is IntrospectedArgument {
  return (
    isRecord(value) &&
    typeof value["name"] === "string" &&
    isTypeRef(value["type"])
  );
}

function isIntrospectedField(value: unknown): value is IntrospectedField {
  if (!isRecord(value)) {
    return false;
  }
  const { args, name, type } = value;
  return (
    typeof name === "string" &&
    isTypeRef(type) &&
    isArray(args) &&
    args.every((arg) => isIntrospectedArgument(arg))
  );
}

/**
 * The `data` of an `INTROSPECTION` answer. A schema with no mutation type answers null for it; any other shape fails.
 *
 * @param {unknown} data - The answer's data.
 * @returns {IntrospectionResult} The introspected mutation fields.
 */
export function introspectionOf(data: unknown): IntrospectionResult {
  const schema = isRecord(data) ? data["__schema"] : undefined;
  const mutationType = isRecord(schema) ? schema["mutationType"] : undefined;
  if (mutationType === null) {
    return { __schema: { mutationType: null } };
  }
  const fields = isRecord(mutationType) ? mutationType["fields"] : undefined;
  if (!isArray(fields)) {
    throw new TypeError(
      `the introspection answer lists no mutation fields: ${JSON.stringify(data)}`,
    );
  }
  return {
    __schema: {
      mutationType: {
        fields: fields.map((field) => {
          if (!isIntrospectedField(field)) {
            throw new TypeError(
              `an introspected mutation field is malformed: ${JSON.stringify(field)}`,
            );
          }
          return field;
        }),
      },
    },
  };
}

/**
 * The field names an `__type` introspection answered for one type, or none when the type is absent or lists no
 * fields. A malformed type or field fails.
 *
 * @param {unknown} type - The introspected type.
 * @returns {string[]} The type's field names, in the answer's order.
 */
export function introspectedFieldNames(type: unknown): string[] {
  if (type === undefined || type === null) {
    return [];
  }
  if (!isRecord(type)) {
    throw new TypeError(
      `the introspected type is not an object: ${JSON.stringify(type)}`,
    );
  }
  const { fields } = type;
  if (fields === undefined || fields === null) {
    return [];
  }
  if (!isArray(fields)) {
    throw new TypeError("the introspected type's fields are not a list");
  }
  return fields.map((field) => {
    if (!isRecord(field) || typeof field["name"] !== "string") {
      throw new TypeError(
        `an introspected field has no name: ${JSON.stringify(field)}`,
      );
    }
    return field["name"];
  });
}

export interface MutationField {
  readonly name: string;
  readonly args: readonly {
    readonly name: string;
    readonly type: string;
    readonly required: boolean;
  }[];
  readonly selection: string;
}

export type Invocation =
  | { document: string; variables: Record<string, unknown> }
  | { unexercisable: string };

function render(type: TypeRef): string {
  if (type.kind === "NON_NULL" && type.ofType) {
    return `${render(type.ofType)}!`;
  }
  if (type.kind === "LIST" && type.ofType) {
    return `[${render(type.ofType)}]`;
  }
  return type.name ?? "";
}

function selection(type: TypeRef): string {
  if ((type.kind === "NON_NULL" || type.kind === "LIST") && type.ofType) {
    return selection(type.ofType);
  }
  return ["OBJECT", "INTERFACE", "UNION"].includes(type.kind)
    ? " { __typename }"
    : "";
}

/**
 * The mutation fields of an introspection answer's `data`.
 *
 * @param {IntrospectionResult} data - The `data` of the introspection answer.
 * @returns {MutationField[]} The mutation fields.
 */
export function mutationFields(data: IntrospectionResult): MutationField[] {
  const { __schema: schema } = data;
  return (schema.mutationType?.fields ?? []).map((field) => ({
    args: field.args.map((arg) => ({
      name: arg.name,
      required: arg.type.kind === "NON_NULL",
      type: render(arg.type),
    })),
    name: field.name,
    selection: selection(field.type),
  }));
}

/**
 * The document and variables that run `field` with the `values` its arguments name.
 *
 * @param {MutationField} field - The mutation field to run.
 * @param {Record<string, unknown>} values - The argument values by name.
 * @returns {Invocation} The document and its variables.
 */
export function invocation(
  field: MutationField,
  values: Readonly<Record<string, unknown>>,
): Invocation {
  const missing = field.args.find(
    (arg) => arg.required && !(arg.name in values),
  );
  if (missing) {
    return { unexercisable: `${field.name}(${missing.name})` };
  }

  const args = field.args.filter((arg) => arg.name in values);
  if (args.length === 0) {
    return {
      document: `mutation { ${field.name}${field.selection} }`,
      variables: {},
    };
  }

  const declarations = args
    .map((arg) => `$${arg.name}: ${arg.type}`)
    .join(", ");
  const argumentList = args
    .map((arg) => `${arg.name}: $${arg.name}`)
    .join(", ");
  return {
    document: `mutation(${declarations}) { ${field.name}(${argumentList})${field.selection} }`,
    variables: Object.fromEntries(
      args.map((arg) => [arg.name, values[arg.name]]),
    ),
  };
}

/**
 * Whether a field name mentions a system message, in any letter case.
 *
 * @param {string} name - The field name.
 * @returns {boolean} Whether the name mentions a system message.
 */
export function namesSystem(name: string): boolean {
  return /system/iu.test(name);
}
