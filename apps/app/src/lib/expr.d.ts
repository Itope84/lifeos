export type ExprNode = { k: string; [key: string]: unknown };
export type ExprValue = number | string | boolean;
/** Parse an expression to a tree. Throws on bad syntax. */
export function parseExpr(src: string): ExprNode;
/** Evaluate a parsed tree against named values. Throws on an unknown name. */
export function evalExpr(node: ExprNode, scope: Record<string, ExprValue>): ExprValue;
/** Parse and evaluate in one go. */
export function calc(src: string, scope?: Record<string, ExprValue>): ExprValue;
