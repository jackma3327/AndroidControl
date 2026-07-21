import { describe, expect, it } from "vitest";

import { describeXiangqiBoard, xiangqiMovePoints, xiangqiPoint } from "./xiangqiBoard.js";
import type { XiangqiBoardGeometry } from "./types.js";

const BOARD: XiangqiBoardGeometry = {
  left: 20,
  top: 30,
  right: 276,
  bottom: 318,
  cellWidth: 32,
  cellHeight: 32,
};

describe("xiangqiPoint", () => {
  it("converts a 0-based Xiangqi board intersection into screenshot pixels", () => {
    expect(xiangqiPoint(BOARD, 1, 5)).toEqual({ x: 52, y: 190 });
  });

  it("converts a structured Xiangqi move into source and target screenshot pixels", () => {
    expect(xiangqiMovePoints(BOARD, { from: { col: 6, row: 4 }, to: { col: 4, row: 4 } })).toEqual({
      from: { x: 212, y: 158 },
      to: { x: 148, y: 158 },
    });
  });
});

describe("describeXiangqiBoard", () => {
  it("describes the detected board coordinate system for the model", () => {
    expect(describeXiangqiBoard(BOARD)).toContain("col 0..8 left-to-right, row 0..9 top-to-bottom");
    expect(describeXiangqiBoard(BOARD)).toContain("top-left pixel (20,30)");
    expect(describeXiangqiBoard(BOARD)).toContain('"type":"xiangqiMove"');
  });
});
