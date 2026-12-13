import {
  CURRENT_SCHEMA,
  type FieldSet,
  type SchemaSnapshot,
} from "./graphql_server_schema";

interface ParsedDocument {
  operation: string;
  variables: Record<string, string>;
  root: string;
  rootArgs: string[];
  selection: string;
}

/** Splits `a { b c { d } } e` into its top-level field entries. */
export function topLevelFields(
  selection: string,
): { name: string; inner: string }[] {
  const fields: { name: string; inner: string }[] = [];
  let index = 0;
  while (index < selection.length) {
    const match = /\s*([A-Za-z_]\w*)\s*/uy;
    match.lastIndex = index;
    const found = match.exec(selection);
    if (!found) break;
    index = match.lastIndex;
    let inner = "";
    if (selection[index] === "{") {
      let depth = 0;
      const start = index;
      for (; index < selection.length; index += 1) {
        if (selection[index] === "{") depth += 1;
        if (selection[index] === "}") depth -= 1;
        if (depth === 0) break;
      }
      inner = selection.slice(start + 1, index);
      index += 1;
    }
    fields.push({ name: found[1] ?? "", inner });
  }
  return fields;
}

function validateSelection(
  type: string,
  selection: string,
  objects: Record<string, FieldSet>,
): string[] {
  const known = objects[type];
  if (!known) return [`unknown type ${type}`];
  return topLevelFields(selection).flatMap(({ name, inner }) => {
    if (!(name in known)) return [`${type} has no field ${name}`];
    const fieldType = known[name];
    if (fieldType) return validateSelection(fieldType, inner, objects);
    return inner.trim() === "" ? [] : [`${type}.${name} has no subfields`];
  });
}

export function parseDocument(document: string): ParsedDocument {
  const header =
    /^\s*(?:query|mutation|subscription)\s+(\w+)\s*(?:\(([^)]*)\))?\s*\{\s*(\w+)\s*(?:\(([^)]*)\))?\s*\{([\s\S]*)\}\s*\}\s*$/u.exec(
      document,
    );
  if (!header) throw new Error(`unparseable document: ${document}`);
  const [
    ,
    operation = "",
    declared = "",
    root = "",
    args = "",
    selection = "",
  ] = header;
  const variables = Object.fromEntries(
    [...declared.matchAll(/\$(\w+)\s*:\s*([\w![\]]+)/gu)].map((part) => [
      part[1] ?? "",
      part[2] ?? "",
    ]),
  );
  const rootArgs = [...args.matchAll(/(\w+)\s*:\s*\$\w+/gu)].map(
    (part) => part[1] ?? "",
  );
  return { operation, variables, root, rootArgs, selection };
}

/** What the server's document validation would refuse, if anything. */
export function validateDocument(
  document: string,
  variables: Record<string, unknown>,
  schema: SchemaSnapshot = CURRENT_SCHEMA,
): string[] {
  const parsed = parseDocument(document);
  const field = schema.roots[parsed.root];
  if (!field) return [`unknown root field ${parsed.root}`];
  const errors = parsed.rootArgs
    .filter((arg) => !(arg in field.args))
    .map((arg) => `${parsed.root} has no argument ${arg}`);
  for (const [name, value] of Object.entries(variables)) {
    if (value !== undefined && !(name in parsed.variables)) {
      errors.push(`variable $${name} is not declared`);
    }
  }
  return [
    ...errors,
    ...validateSelection(field.type, parsed.selection, schema.objects),
  ];
}
