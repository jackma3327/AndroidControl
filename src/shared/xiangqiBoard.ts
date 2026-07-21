import type { XiangqiBoardGeometry } from "./types.js";

export interface XiangqiGridPoint {
  col: number;
  row: number;
}

export function xiangqiPoint(board: XiangqiBoardGeometry, col: number, row: number): { x: number; y: number } {
  return {
    x: Math.round(board.left + col * board.cellWidth),
    y: Math.round(board.top + row * board.cellHeight),
  };
}

export function xiangqiMovePoints(
  board: XiangqiBoardGeometry,
  move: { from: XiangqiGridPoint; to: XiangqiGridPoint },
): { from: { x: number; y: number }; to: { x: number; y: number } } {
  return {
    from: xiangqiPoint(board, move.from.col, move.from.row),
    to: xiangqiPoint(board, move.to.col, move.to.row),
  };
}

export function describeXiangqiBoard(board: XiangqiBoardGeometry): string {
  return (
    "Xiangqi board detected: use col 0..8 left-to-right, row 0..9 top-to-bottom. " +
    `top-left pixel (${Math.round(board.left)},${Math.round(board.top)}), ` +
    `cell ${board.cellWidth.toFixed(1)}x${board.cellHeight.toFixed(1)} px, ` +
    `bottom-right pixel (${Math.round(board.right)},${Math.round(board.bottom)}). ` +
    'Prefer {"type":"xiangqiMove","from":{"col":<0-8>,"row":<0-9>},"to":{"col":<0-8>,"row":<0-9>}} for a complete move with source and target. ' +
    'Use {"type":"xiangqiTap","col":<0-8>,"row":<0-9>} only when a piece is already selected and you need one target tap.'
  );
}
