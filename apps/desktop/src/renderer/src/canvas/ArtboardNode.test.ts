import { expect, test } from "vitest";
import { frameRadius } from "./ArtboardNode.tsx";

test("the frame's corners follow the artboard's, a little wider, and square corners stay square", () => {
  expect(frameRadius("0px", 1.5)).toBe("0px");
  expect(frameRadius("20px", 1.5)).toBe("21.5px");
  expect(frameRadius("20px 0px 8.5px", 2)).toBe("22px 0px 10.5px");
  expect(frameRadius("50%", 2)).toBe("50%");
});
