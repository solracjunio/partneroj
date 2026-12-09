// Test helper: the routes the API serves, read from what the decorators
// record on each controller. The documentation and isolation tests compare
// their own lists against it. Left out of the build.
import { type DynamicModule, RequestMethod, type Type } from "@nestjs/common";
import {
  METHOD_METADATA,
  MODULE_METADATA,
  PATH_METADATA,
} from "@nestjs/common/constants.js";

/** A module class, or one configured by a call such as forRoot(). */
type Imported = Type | (DynamicModule & { imports?: unknown[] });

/** The module and all it imports, however deep, each with its controllers. */
function controllersUnder(root: Imported, seen = new Set<unknown>()): Type[] {
  if (seen.has(root)) return [];
  seen.add(root);
  const dynamic = typeof root === "function" ? undefined : root;
  const module = dynamic?.module ?? (root as Type);
  const read = (key: string) =>
    (Reflect.getMetadata(key, module) ?? []) as unknown[];
  const imports = [
    ...read(MODULE_METADATA.IMPORTS),
    ...(dynamic?.imports ?? []),
  ] as Imported[];
  return [
    ...(read(MODULE_METADATA.CONTROLLERS) as Type[]),
    ...(dynamic?.controllers ?? []),
    ...imports.flatMap((m) => controllersUnder(m, seen)),
  ];
}

/** Every route under a module, as "GET /entries/{entryId}". */
export function servedRoutes(root: Type): string[] {
  const routes: string[] = [];
  for (const controller of controllersUnder(root)) {
    const prefix = Reflect.getMetadata(PATH_METADATA, controller) as string;
    const proto = controller.prototype as Record<string, unknown>;
    for (const name of Object.getOwnPropertyNames(proto)) {
      const handler = proto[name];
      if (typeof handler !== "function") continue;
      const method = Reflect.getMetadata(METHOD_METADATA, handler) as
        RequestMethod | undefined;
      const path = Reflect.getMetadata(PATH_METADATA, handler) as
        string | undefined;
      if (method === undefined || path === undefined) continue;
      const full = `/${[prefix, path].join("/")}`
        .replace(/\/+/g, "/")
        .replace(/(.)\/$/, "$1")
        .replace(/:(\w+)/g, "{$1}");
      routes.push(`${RequestMethod[method]} ${full}`);
    }
  }
  return routes.sort();
}
