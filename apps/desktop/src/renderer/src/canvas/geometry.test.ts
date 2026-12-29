import { describe, expect, it } from "vitest";
import {
  boxBetween,
  canvasToScreen,
  chooseContainer,
  engineIndex,
  flowOf,
  insertionIndex,
  insertionLine,
  movedPastSlop,
  resizeBox,
  screenToCanvas,
  storedIndex,
} from "./geometry.ts";

describe("screen and canvas units", () => {
  const pane = { x: 100, y: 50 };

  it("round-trips at any zoom and pan", () => {
    for (const zoom of [0.1, 0.5, 1, 2, 4]) {
      const view = { x: -37, y: 212, zoom };
      const p = { x: 640, y: 480 };
      const back = canvasToScreen(screenToCanvas(p, pane, view), pane, view);
      expect(back.x).toBeCloseTo(p.x, 6);
      expect(back.y).toBeCloseTo(p.y, 6);
    }
  });

  it("a move of 40 screen px is 20 canvas units at 200%", () => {
    const view = { x: 0, y: 0, zoom: 2 };
    const a = screenToCanvas({ x: 200, y: 100 }, pane, view);
    const b = screenToCanvas({ x: 240, y: 100 }, pane, view);
    expect(b.x - a.x).toBe(20);
  });

  it("a bad zoom is read as 100%", () => {
    expect(screenToCanvas({ x: 10, y: 10 }, { x: 0, y: 0 }, { x: 0, y: 0, zoom: 0 })).toEqual({ x: 10, y: 10 });
    expect(screenToCanvas({ x: 10, y: 10 }, { x: 0, y: 0 }, { x: 0, y: 0, zoom: Number.NaN })).toEqual({ x: 10, y: 10 });
  });

  it("4 px is the threshold: exactly 4 is still a click", () => {
    expect(movedPastSlop({ x: 0, y: 0 }, { x: 4, y: 0 })).toBe(false);
    expect(movedPastSlop({ x: 0, y: 0 }, { x: 2, y: 2 })).toBe(false);
    expect(movedPastSlop({ x: 0, y: 0 }, { x: 5, y: 0 })).toBe(true);
  });
});

describe("resizeBox", () => {
  const start = { x: 100, y: 200, w: 200, h: 100 };
  const free = { keepRatio: false, anchor: "opposite" as const };

  it("the south-east handle grows from the top left", () => {
    expect(resizeBox(start, "se", 30, 20, free)).toEqual({ x: 100, y: 200, w: 230, h: 120 });
  });

  it("the north-west handle grows toward the top left and keeps the far corner still", () => {
    expect(resizeBox(start, "nw", -30, -20, free)).toEqual({ x: 70, y: 180, w: 230, h: 120 });
  });

  it("the other two corners mix the sides", () => {
    expect(resizeBox(start, "ne", 10, -10, free)).toEqual({ x: 100, y: 190, w: 210, h: 110 });
    expect(resizeBox(start, "sw", -10, 10, free)).toEqual({ x: 90, y: 200, w: 210, h: 110 });
  });

  it("a part inside a frame keeps its top left, because layout decides where it sits", () => {
    expect(resizeBox(start, "nw", -30, -20, { keepRatio: false, anchor: "origin" })).toEqual({ x: 100, y: 200, w: 230, h: 120 });
  });

  it("never goes below the minimum, and dragging past the far edge stops at it", () => {
    expect(resizeBox(start, "se", -500, -500, free)).toEqual({ x: 100, y: 200, w: 1, h: 1 });
    expect(resizeBox(start, "nw", 500, 500, { ...free, min: 8 })).toEqual({ x: 292, y: 292, w: 8, h: 8 });
  });

  it("rounds to whole pixels", () => {
    const box = resizeBox(start, "se", 10.4, 10.6, free);
    expect(Number.isInteger(box.w) && Number.isInteger(box.h)).toBe(true);
    expect(box).toMatchObject({ w: 210, h: 111 });
  });

  it("keeps the ratio, led by the side that moved more", () => {
    expect(resizeBox(start, "se", 100, 0, { ...free, keepRatio: true })).toMatchObject({ w: 300, h: 150 });
    expect(resizeBox(start, "se", 0, 100, { ...free, keepRatio: true })).toMatchObject({ w: 400, h: 200 });
    expect(resizeBox(start, "nw", -100, 0, { ...free, keepRatio: true })).toEqual({ x: 0, y: 150, w: 300, h: 150 });
  });

  it("keeps the ratio down to the minimum", () => {
    const box = resizeBox(start, "se", -1000, -1000, { ...free, keepRatio: true });
    expect(box.w / box.h).toBeCloseTo(2, 0);
    expect(box.h).toBeGreaterThanOrEqual(1);
  });

  it("gives the same box whatever the zoom, for the same canvas movement", () => {
    // 60 screen px at 200% and 30 screen px at 100% are both 30 canvas units
    const at200 = 60 / 2;
    const at100 = 30 / 1;
    expect(resizeBox(start, "se", at200, 0, free)).toEqual(resizeBox(start, "se", at100, 0, free));
  });
});

describe("boxBetween", () => {
  it("is the same box whichever way the pointer travelled", () => {
    expect(boxBetween({ x: 50, y: 60 }, { x: 150.4, y: 20 })).toEqual({ x: 50, y: 20, w: 100, h: 40 });
    expect(boxBetween({ x: 150.4, y: 20 }, { x: 50, y: 60 })).toEqual({ x: 50, y: 20, w: 100, h: 40 });
  });
  it("is at least one pixel", () => {
    expect(boxBetween({ x: 5, y: 5 }, { x: 5, y: 5 })).toMatchObject({ w: 1, h: 1 });
  });
});

describe("flowOf", () => {
  it("reads the stored layout, and anything odd is a plain column", () => {
    expect(flowOf({ mode: "row", wrap: false })).toEqual({ axis: "row", wrap: false });
    expect(flowOf({ mode: "row", wrap: true })).toEqual({ axis: "row", wrap: true });
    expect(flowOf({ mode: "column", wrap: true })).toEqual({ axis: "column", wrap: true });
    expect(flowOf({ mode: "grid" })).toEqual({ axis: "row", wrap: true });
    expect(flowOf(undefined)).toEqual({ axis: "column", wrap: false });
    expect(flowOf("row")).toEqual({ axis: "column", wrap: false });
    expect(flowOf({ mode: "sideways", wrap: "yes" })).toEqual({ axis: "column", wrap: false });
  });
});

describe("insertionIndex", () => {
  const row = [
    { x: 0, y: 0, w: 100, h: 40 },
    { x: 110, y: 0, w: 100, h: 40 },
    { x: 220, y: 0, w: 100, h: 40 },
  ];
  const column = [
    { x: 0, y: 0, w: 100, h: 40 },
    { x: 0, y: 50, w: 100, h: 40 },
    { x: 0, y: 100, w: 100, h: 40 },
  ];

  it("a row goes by how far across the pointer is", () => {
    const flow = { axis: "row", wrap: false } as const;
    expect(insertionIndex(row, flow, { x: 5, y: 20 })).toBe(0);
    expect(insertionIndex(row, flow, { x: 60, y: 20 })).toBe(1); // past the middle of the first
    expect(insertionIndex(row, flow, { x: 120, y: 20 })).toBe(1);
    expect(insertionIndex(row, flow, { x: 170, y: 20 })).toBe(2);
    expect(insertionIndex(row, flow, { x: 400, y: 20 })).toBe(3);
  });

  it("how high or low the pointer is does not matter in a row that does not wrap", () => {
    const flow = { axis: "row", wrap: false } as const;
    expect(insertionIndex(row, flow, { x: 120, y: -500 })).toBe(1);
    expect(insertionIndex(row, flow, { x: 120, y: 500 })).toBe(1);
  });

  it("a column goes by how far down the pointer is, and a frame with no layout is a column", () => {
    const flow = flowOf(undefined);
    expect(insertionIndex(column, flow, { x: 50, y: 10 })).toBe(0);
    expect(insertionIndex(column, flow, { x: 50, y: 30 })).toBe(1);
    expect(insertionIndex(column, flow, { x: 50, y: 75 })).toBe(2);
    expect(insertionIndex(column, flow, { x: 50, y: 400 })).toBe(3);
  });

  it("an empty frame always says 0", () => {
    expect(insertionIndex([], flowOf({ mode: "row" }), { x: 10, y: 10 })).toBe(0);
    expect(insertionIndex([], flowOf(undefined), { x: 10, y: 10 })).toBe(0);
  });

  describe("wrapped rows", () => {
    const flow = { axis: "row", wrap: true } as const;
    const wrapped = [
      { x: 0, y: 0, w: 100, h: 40 },
      { x: 110, y: 0, w: 100, h: 40 },
      { x: 0, y: 50, w: 100, h: 40 },
      { x: 110, y: 50, w: 100, h: 40 },
    ];
    it("finds the place on the line the pointer is on", () => {
      expect(insertionIndex(wrapped, flow, { x: 60, y: 20 })).toBe(1);
      expect(insertionIndex(wrapped, flow, { x: 60, y: 70 })).toBe(3);
      expect(insertionIndex(wrapped, flow, { x: 5, y: 70 })).toBe(2);
    });
    it("past the end of the first line goes to the start of the next", () => {
      expect(insertionIndex(wrapped, flow, { x: 400, y: 20 })).toBe(2);
    });
    it("past the end of the last line goes last", () => {
      expect(insertionIndex(wrapped, flow, { x: 400, y: 70 })).toBe(4);
    });
    it("in the gap between two lines it goes before the second line", () => {
      expect(insertionIndex(wrapped, flow, { x: 50, y: 45 })).toBe(2);
    });
    it("above everything it goes first, below everything last", () => {
      expect(insertionIndex(wrapped, flow, { x: 50, y: -20 })).toBe(0);
      expect(insertionIndex(wrapped, flow, { x: 50, y: 300 })).toBe(4);
    });
  });

  it("wrapped columns work the same way sideways", () => {
    const flow = { axis: "column", wrap: true } as const;
    const boxes = [
      { x: 0, y: 0, w: 40, h: 100 },
      { x: 0, y: 110, w: 40, h: 100 },
      { x: 50, y: 0, w: 40, h: 100 },
    ];
    expect(insertionIndex(boxes, flow, { x: 20, y: 150 })).toBe(1);
    expect(insertionIndex(boxes, flow, { x: 20, y: 400 })).toBe(2);
    expect(insertionIndex(boxes, flow, { x: 70, y: 80 })).toBe(3);
  });
});

describe("insertionLine", () => {
  const row = [
    { x: 0, y: 0, w: 100, h: 40 },
    { x: 110, y: 0, w: 100, h: 40 },
  ];
  it("is a vertical line at the near edge of the child it goes before, in a row", () => {
    expect(insertionLine(row, { axis: "row", wrap: false }, 1)).toEqual({ x1: 110, y1: 0, x2: 110, y2: 40 });
  });
  it("is at the far edge of the last child when it goes last", () => {
    expect(insertionLine(row, { axis: "row", wrap: false }, 2)).toEqual({ x1: 210, y1: 0, x2: 210, y2: 40 });
  });
  it("is a horizontal line in a column", () => {
    const col = [
      { x: 0, y: 0, w: 80, h: 20 },
      { x: 0, y: 30, w: 80, h: 20 },
    ];
    expect(insertionLine(col, { axis: "column", wrap: false }, 1)).toEqual({ x1: 0, y1: 30, x2: 80, y2: 30 });
    expect(insertionLine(col, { axis: "column", wrap: false }, 2)).toEqual({ x1: 0, y1: 50, x2: 80, y2: 50 });
  });
  it("is nothing for an empty frame", () => {
    expect(insertionLine([], { axis: "column", wrap: false }, 0)).toBeNull();
  });
});

describe("storedIndex", () => {
  it("maps a drawn position to the stored place, past children that were not drawn", () => {
    // stored children: 0 drawn, 1 not drawn (odd data), 2 drawn
    expect(storedIndex(0, [0, 2], 3)).toBe(0);
    expect(storedIndex(1, [0, 2], 3)).toBe(2);
    expect(storedIndex(2, [0, 2], 3)).toBe(3);
  });
  it("an empty drawn list means the end of the stored children", () => {
    expect(storedIndex(0, [], 2)).toBe(2);
  });
});

describe("chooseContainer", () => {
  const chain = [
    { x: 100, y: 100, w: 100, h: 100 }, // inner
    { x: 0, y: 0, w: 400, h: 400 }, // outer
  ];
  it("uses the frame under the pointer when the pointer is well inside it", () => {
    expect(chooseContainer(chain, { x: 150, y: 150 }, 8)).toBe(0);
  });
  it("uses the frame around it when the pointer is on the inner frame's border", () => {
    expect(chooseContainer(chain, { x: 104, y: 150 }, 8)).toBe(1);
    expect(chooseContainer(chain, { x: 150, y: 197 }, 8)).toBe(1);
  });
  it("the outermost frame is always allowed, even at its own border", () => {
    expect(chooseContainer([chain[1]!], { x: 2, y: 2 }, 8)).toBe(0);
    expect(chooseContainer([], { x: 2, y: 2 }, 8)).toBe(0);
  });
});

describe("engineIndex", () => {
  it("counts after the part is taken out when it moves later in the same frame", () => {
    expect(engineIndex({ parentId: "a", index: 0 }, { parentId: "a", index: 3 })).toBe(2);
  });
  it("is the shown index when it moves earlier or to another frame", () => {
    expect(engineIndex({ parentId: "a", index: 3 }, { parentId: "a", index: 1 })).toBe(1);
    expect(engineIndex({ parentId: "a", index: 0 }, { parentId: "b", index: 2 })).toBe(2);
  });
  it("is null when the part would stay where it is", () => {
    expect(engineIndex({ parentId: "a", index: 2 }, { parentId: "a", index: 2 })).toBeNull();
    expect(engineIndex({ parentId: "a", index: 2 }, { parentId: "a", index: 3 })).toBeNull();
  });
});
