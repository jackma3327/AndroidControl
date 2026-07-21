import { describe, expect, it } from "vitest";

import { detectXiangqiBoard } from "./xiangqiBoard.js";

describe("detectXiangqiBoard", () => {
  it("finds the 9x10 intersection grid in a synthetic Xiangqi board image", () => {
    const image = syntheticBoardImage({ width: 360, height: 520, left: 24, top: 48, cell: 34 });

    const board = detectXiangqiBoard(image);

    expect(board).not.toBeNull();
    expect(board!.left).toBeCloseTo(24, 2);
    expect(board!.top).toBeCloseTo(48, 2);
    expect(board!.right).toBeCloseTo(24 + 8 * 34, 2);
    expect(board!.bottom).toBeCloseTo(48 + 9 * 34, 2);
    expect(board!.cellWidth).toBeCloseTo(34, 1);
    expect(board!.cellHeight).toBeCloseTo(34, 1);
  });
});

function syntheticBoardImage({
  width,
  height,
  left,
  top,
  cell,
}: {
  width: number;
  height: number;
  left: number;
  top: number;
  cell: number;
}): ImageData {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 245;
    data[i + 1] = 223;
    data[i + 2] = 178;
    data[i + 3] = 255;
  }

  const drawLinePixel = (x: number, y: number) => {
    if (x < 0 || x >= width || y < 0 || y >= height) return;
    const i = (y * width + x) * 4;
    data[i] = 82;
    data[i + 1] = 55;
    data[i + 2] = 28;
  };

  for (let c = 0; c < 9; c++) {
    const x = left + c * cell;
    for (let y = top; y <= top + 9 * cell; y++) {
      drawLinePixel(x, y);
      drawLinePixel(x + 1, y);
    }
  }
  for (let r = 0; r < 10; r++) {
    const y = top + r * cell;
    for (let x = left; x <= left + 8 * cell; x++) {
      drawLinePixel(x, y);
      drawLinePixel(x, y + 1);
    }
  }

  return { width, height, data } as ImageData;
}
