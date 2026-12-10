import type { AiProjectionEnvelope } from "./collaborator-contract";
type ObjectProjection = AiProjectionEnvelope["objects"][number];
type Projection = Omit<
  AiProjectionEnvelope,
  "serializedBytes" | "documents"
> & { serializedBytes?: number; documents: unknown[] };
type CompactProjection = Omit<Projection, "objects"> & {
  encoding: "shared-state-v2";
  visualDefaultsByType: Record<string, Record<string, unknown>>;
  stateDefaultsByType: Record<string, Record<string, unknown>>;
  objectDefaultsByType: Record<string, Record<string, unknown>>;
  objects: Array<{
    id: string;
    type: string;
    geometry: ObjectProjection["geometry"];
    state: Record<string, unknown>;
    [key: string]: unknown;
  }>;
};
const equal = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);
/** Reversible factoring only: never removes candidates, fields, or source content. */
export function compactAiProjection(projection: Projection): CompactProjection {
  const visualDefaultsByType: Record<string, Record<string, unknown>> = {};
  const stateDefaultsByType: Record<string, Record<string, unknown>> = {};
  const objectDefaultsByType: Record<string, Record<string, unknown>> = {};
  const types = [...new Set(projection.objects.map((object) => object.type))];
  for (const type of types) {
    const objects = projection.objects.filter((object) => object.type === type);
    visualDefaultsByType[type] = Object.fromEntries(
      Object.entries(objects[0].visual).filter(
        ([key, value]) =>
          key !== "rotatedBounds" &&
          objects.every((object) =>
            equal(
              (object.visual as unknown as Record<string, unknown>)[key],
              value,
            ),
          ),
      ),
    );
    stateDefaultsByType[type] = Object.fromEntries(
      Object.entries(objects[0].state).filter(
        ([key, value]) =>
          !["id", "type", "geometry"].includes(key) &&
          objects.every((object) =>
            equal(
              (object.state as unknown as Record<string, unknown>)[key],
              value,
            ),
          ),
      ),
    );
    objectDefaultsByType[type] = Object.fromEntries(
      Object.entries(objects[0]).filter(
        ([key, value]) =>
          !["id", "type", "geometry", "state", "visual"].includes(key) &&
          objects.every((object) =>
            equal((object as unknown as Record<string, unknown>)[key], value),
          ),
      ),
    );
  }
  return {
    ...projection,
    encoding: "shared-state-v2",
    stateDefaultsByType,
    visualDefaultsByType,
    objectDefaultsByType,
    objects: projection.objects.map((object) => {
      const state = Object.fromEntries(
        Object.entries(object.state).filter(
          ([key, value]) =>
            !(
              Object.hasOwn(stateDefaultsByType[object.type], key) &&
              equal(stateDefaultsByType[object.type][key], value)
            ) &&
            !(
              ["id", "type", "geometry"].includes(key) &&
              equal((object as unknown as Record<string, unknown>)[key], value)
            ),
        ),
      );
      const fields = Object.fromEntries(
        Object.entries(object).filter(
          ([key, value]) =>
            key !== "state" &&
            key !== "visual" &&
            !(
              Object.hasOwn(objectDefaultsByType[object.type], key) &&
              equal(objectDefaultsByType[object.type][key], value)
            ),
        ),
      );
      return {
        ...fields,
        id: object.id,
        type: object.type,
        geometry: object.geometry,
        state,
        visual: Object.fromEntries(
          Object.entries(object.visual).filter(
            ([key, value]) =>
              !(
                Object.hasOwn(visualDefaultsByType[object.type], key) &&
                equal(visualDefaultsByType[object.type][key], value)
              ) &&
              !(
                key === "rotatedBounds" &&
                equal(value, {
                  x: object.geometry.x,
                  y: object.geometry.y,
                  width: object.geometry.width,
                  height: object.geometry.height,
                })
              ),
          ),
        ),
      };
    }),
  };
}
export function expandAiProjection(compact: CompactProjection): Projection {
  const {
    encoding,
    stateDefaultsByType,
    visualDefaultsByType,
    objectDefaultsByType,
    ...projection
  } = compact;
  if (encoding !== "shared-state-v2")
    throw new Error("Unsupported projection encoding");
  return {
    ...projection,
    objects: compact.objects.map(
      (object) =>
        ({
          ...objectDefaultsByType[object.type],
          ...object,
          visual: {
            rotatedBounds: {
              x: object.geometry.x,
              y: object.geometry.y,
              width: object.geometry.width,
              height: object.geometry.height,
            },
            ...visualDefaultsByType[object.type],
            ...(object.visual as Record<string, unknown>),
          },
          state: {
            id: object.id,
            type: object.type,
            geometry: object.geometry,
            ...stateDefaultsByType[object.type],
            ...object.state,
          },
        }) as ObjectProjection,
    ),
  };
}
export const COMPACT_PROJECTION_INSTRUCTIONS =
  "Projection encoding shared-state-v2 is lossless. Each object inherits absent fields from objectDefaultsByType[object.type]. Each object.state inherits absent fields from stateDefaultsByType[object.type], and id/type/geometry from its enclosing object unless overridden in state. Each object.visual inherits absent fields from visualDefaultsByType[object.type]; absent rotatedBounds equals the enclosing geometry x/y/width/height (explicit rotated bounds override it). Apply these defaults when reading every object; all candidates and source content are present.";
