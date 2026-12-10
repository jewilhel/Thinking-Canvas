import { expect, it } from "vitest";
import { compactAiProjection, expandAiProjection } from "./compact-projection";
import { projection } from "./jev-test-fixture";
it("reversibly factors all object fields without omitting off-screen sources", () => {
  const source = {
    ...projection,
    objects: Array.from({ length: 1000 }, (_, index) => {
      const original = projection.objects[0]!;
      const id = `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`;
      const geometry = { ...original.geometry, x: index * 250 };
      return {
        ...original,
        id,
        geometry,
        orderIndex: index,
        summary: `Idea ${index}`,
        state: { ...original.state, id, geometry, text: `Idea ${index}` },
      };
    }),
  };
  const compact = compactAiProjection(source);
  expect(expandAiProjection(compact)).toEqual(source);
  expect(compact.objects).toHaveLength(1000);
  expect(JSON.stringify(compact).length).toBeLessThan(
    JSON.stringify(source).length * 0.6,
  );
  expect(JSON.stringify(compact).length).toBeLessThan(256 * 1024);
});
it("preserves per-object overrides and mixed object fields", () => {
  const original = projection.objects[0]!;
  const source = {
    ...projection,
    objects: [
      original,
      {
        ...original,
        id: "00000000-0000-4000-8000-000000000099",
        state: {
          ...original.state,
          id: "00000000-0000-4000-8000-000000000099",
          updatedAt: "2026-09-29T12:00:00.000Z",
        },
      },
    ],
  };
  expect(expandAiProjection(compactAiProjection(source))).toEqual(source);
});
