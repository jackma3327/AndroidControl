import type { AiAction, PortalNode, PortalTree } from "./types.js";

export interface AiActionRisk {
  reason: string;
  matchedKeywords: string[];
  level: "critical" | "permission";
}

const ALLOWED_KEYCODES = new Set([3, 4, 66, 67, 187]);
const MAX_WAIT_MS = 10_000;
const MAX_TEXT_LENGTH = 500;

const RISK_KEYWORDS: { keyword: string; level: AiActionRisk["level"] }[] = [
  { keyword: "付款", level: "critical" },
  { keyword: "支付", level: "critical" },
  { keyword: "转账", level: "critical" },
  { keyword: "提现", level: "critical" },
  { keyword: "充值", level: "critical" },
  { keyword: "下单", level: "critical" },
  { keyword: "确认订单", level: "critical" },
  { keyword: "购买", level: "critical" },
  { keyword: "买入", level: "critical" },
  { keyword: "卖出", level: "critical" },
  { keyword: "删除", level: "critical" },
  { keyword: "清空", level: "critical" },
  { keyword: "卸载", level: "critical" },
  { keyword: "登录", level: "critical" },
  { keyword: "密码", level: "critical" },
  { keyword: "验证码", level: "critical" },
  { keyword: "银行卡", level: "critical" },
  { keyword: "实名", level: "critical" },
  { keyword: "pay", level: "critical" },
  { keyword: "payment", level: "critical" },
  { keyword: "transfer", level: "critical" },
  { keyword: "withdraw", level: "critical" },
  { keyword: "purchase", level: "critical" },
  { keyword: "buy", level: "critical" },
  { keyword: "sell", level: "critical" },
  { keyword: "delete", level: "critical" },
  { keyword: "remove", level: "critical" },
  { keyword: "uninstall", level: "critical" },
  { keyword: "login", level: "critical" },
  { keyword: "password", level: "critical" },
  { keyword: "verification code", level: "critical" },
  { keyword: "otp", level: "critical" },
  { keyword: "confirm order", level: "critical" },
  { keyword: "授权", level: "permission" },
  { keyword: "允许", level: "permission" },
  { keyword: "authorize", level: "permission" },
  { keyword: "allow", level: "permission" },
];

export function validateAiActionForScreen(action: AiAction, width: number, height: number): AiAction {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new Error(`屏幕尺寸非法:${width}x${height}`);
  }

  switch (action.type) {
    case "tap":
    case "longPress":
      validatePoint(action.x, action.y, width, height);
      return action;
    case "scroll":
      return action;
    case "tapElement":
      if (!Number.isInteger(action.index) || action.index < 0) {
        throw new Error(`控件编号非法:${action.index}`);
      }
      return action;
    case "xiangqiTap":
      validateXiangqiPoint(action.col, action.row);
      return action;
    case "xiangqiMove":
      validateXiangqiPoint(action.from.col, action.from.row);
      validateXiangqiPoint(action.to.col, action.to.row);
      return action;
    case "swipe":
      validatePoint(action.x1, action.y1, width, height);
      validatePoint(action.x2, action.y2, width, height);
      if (
        action.durationMs !== undefined &&
        (!Number.isFinite(action.durationMs) || action.durationMs < 0 || action.durationMs > MAX_WAIT_MS)
      ) {
        throw new Error(`滑动时长非法:${action.durationMs}`);
      }
      return action;
    case "key":
      if (!ALLOWED_KEYCODES.has(action.keycode)) {
        throw new Error(`AI 不允许发送 keycode=${action.keycode};仅允许 HOME/BACK/ENTER/DEL/APP_SWITCH。`);
      }
      return action;
    case "text":
      // Non-ASCII is fine: the executor routes it through the scrcpy
      // set-clipboard + paste channel instead of adb `input text`.
      if (action.text.length > MAX_TEXT_LENGTH) {
        throw new Error(`输入文本过长:${action.text.length}/${MAX_TEXT_LENGTH}`);
      }
      return action;
    case "wait":
      if (!Number.isFinite(action.ms) || action.ms < 0 || action.ms > MAX_WAIT_MS) {
        throw new Error(`等待时间非法:${action.ms}ms`);
      }
      return action;
    case "done":
      return action;
  }
}

export function detectRiskyAiAction(
  action: AiAction,
  context: { goal: string; tree?: PortalTree },
): AiActionRisk | null {
  if (action.type === "wait" || action.type === "done" || action.type === "scroll") return null;

  const text = [
    action.type === "text" ? action.text : "",
    ...nodesForRisk(action, context.tree?.nodes ?? []).flatMap((n) => [n.text, n.resourceId, n.className]),
  ]
    .filter((v): v is string => Boolean(v))
    .join(" ")
    .toLowerCase();

  const matched = RISK_KEYWORDS.filter(({ keyword }) => textMatchesKeyword(text, keyword));
  const matchedKeywords = matched.map(({ keyword }) => keyword);
  if (matchedKeywords.length === 0) return null;
  const level = matched.some((m) => m.level === "critical") ? "critical" : "permission";
  return {
    matchedKeywords,
    level,
    reason: `动作涉及高风险关键词:${matchedKeywords.join(", ")}`,
  };
}

export function detectRiskyAiGoal(goal: string): AiActionRisk | null {
  const text = goal.toLowerCase();
  const matched = RISK_KEYWORDS.filter(({ keyword }) => textMatchesKeyword(text, keyword));
  const matchedKeywords = matched.map(({ keyword }) => keyword);
  if (matchedKeywords.length === 0) return null;
  const level = matched.some((m) => m.level === "critical") ? "critical" : "permission";
  return {
    matchedKeywords,
    level,
    reason: `目标涉及风险关键词:${matchedKeywords.join(", ")}`,
  };
}

export function detectActionOscillation(actions: AiAction[], windowSize = 6, maxUnique = 2): boolean {
  if (actions.length < windowSize) return false;
  const recent = actions.slice(-windowSize).map((action) => JSON.stringify(action));
  return new Set(recent).size <= maxUnique;
}

function validatePoint(x: number, y: number, width: number, height: number): void {
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    throw new Error(`坐标非法:(${x}, ${y})`);
  }
  if (x < 0 || x >= width || y < 0 || y >= height) {
    throw new Error(`坐标越界:(${x}, ${y}) 不在 0..${width - 1}, 0..${height - 1} 内`);
  }
}

function validateXiangqiPoint(col: number, row: number): void {
  if (!Number.isInteger(col) || !Number.isInteger(row) || col < 0 || col > 8 || row < 0 || row > 9) {
    throw new Error(`象棋格点越界:(${col}, ${row});列应为 0..8,行应为 0..9`);
  }
}

function nodesForRisk(action: AiAction, nodes: PortalNode[]): PortalNode[] {
  if (action.type === "tapElement") {
    const target = nodes.find((n) => n.index === action.index);
    return target ? [target] : [];
  }
  if (action.type === "tap" || action.type === "longPress") {
    return nodes.filter((node) => containsPoint(node, action.x, action.y));
  }
  return [];
}

function containsPoint(node: PortalNode, x: number, y: number): boolean {
  const b = node.bounds;
  if (!b) return false;
  return x >= b.left && x <= b.right && y >= b.top && y <= b.bottom;
}

function textMatchesKeyword(text: string, keyword: string): boolean {
  const lower = keyword.toLowerCase();
  if (/^[a-z0-9 ]+$/i.test(lower)) {
    return new RegExp(`\\b${escapeRegExp(lower)}\\b`, "i").test(text);
  }
  return text.includes(lower);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
