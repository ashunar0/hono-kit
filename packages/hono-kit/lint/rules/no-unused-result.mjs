import { reportWithDocs } from "../docs.mjs";
import { fileOf } from "../project.mjs";

const SOURCES = new Set(["hono-kit", "hono-kit/result"]);
const MADE = new Set(["err", "ok"]);

/**
 * 呼び出しが hono-kit の err / ok なら、その名前（別名で import していても元の名前）。
 * 変数をスコープからたどるので、同じ名前の別の関数や、import を隠す内側の変数は当たらない
 */
const madeBy = (node, context) => {
  if (node.callee.type !== "Identifier") return undefined;
  for (let scope = context.sourceCode.getScope(node); scope; scope = scope.upper) {
    const variable = scope.set.get(node.callee.name);
    if (!variable) continue;
    const specifier = variable.defs[0]?.node;
    if (specifier?.type !== "ImportSpecifier" || !SOURCES.has(specifier.parent.source.value))
      return undefined;
    const imported = specifier.imported.name ?? specifier.imported.value;
    return MADE.has(imported) ? imported : undefined;
  }
  return undefined;
};

/** 式の値がどこにも使われないか。値をそのまま外に渡す式（&&、三項演算子など）は、その外側を見る */
const isDiscarded = (node) => {
  const { parent } = node;
  switch (parent.type) {
    case "ExpressionStatement":
      return true;
    case "UnaryExpression":
      return parent.operator === "void";
    case "LogicalExpression":
      return parent.right === node && isDiscarded(parent);
    case "ConditionalExpression":
      return parent.test !== node && isDiscarded(parent);
    case "SequenceExpression":
      return parent.expressions.at(-1) !== node || isDiscarded(parent);
    case "AwaitExpression":
    case "ParenthesizedExpression":
    case "TSAsExpression":
    case "TSSatisfiesExpression":
    case "TSNonNullExpression":
      return isDiscarded(parent);
    default:
      return false;
  }
};

/**
 * err() と ok() は値を作るだけなので、return を忘れると何も起きない。guard では「何も返さない」と同じになり、
 * 止めるはずのリクエストが通る。型でも実行時にも見分けられないので、ここで止める。
 * 見るのは err() と ok() をじかに呼んだ所だけ。Result を返す関数の結果を捨てた所は見ない
 */
export default {
  create(context) {
    const report = reportWithDocs(context, "rules.md");
    if (!fileOf(context)) return {};

    return {
      CallExpression(node) {
        const name = madeBy(node, context);
        if (name === undefined || !isDiscarded(node)) return;
        report({
          node,
          message: `${name}() only makes a value, and this one is not used: nothing is returned, and a guard lets the request through. Write return ${name}(...)`,
        });
      },
    };
  },
};
