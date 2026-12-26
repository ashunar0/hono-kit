import { reportWithDocs } from "../docs.mjs";
import { FUNCTIONS, unwrap } from "../ast.mjs";

const MUTABLE = new Set(["Map", "Set", "WeakMap", "WeakSet", "Array"]);

const LITERALS = new Set(["ArrayExpression", "ObjectExpression"]);

/** 配列そのものを変えるメソッド */
const ARRAY_CHANGERS = new Set([
  "push",
  "pop",
  "shift",
  "unshift",
  "splice",
  "sort",
  "reverse",
  "fill",
  "copyWithin",
]);

/** 渡した関数をその場で呼ぶ、配列のメソッド */
const CALLS_IN_PLACE = new Set([
  "forEach",
  "map",
  "flatMap",
  "filter",
  "reduce",
]);

/** 値をそのまま外に渡す式。`(cache as any).a = 1` の cache も cache として見る */
const TRANSPARENT = new Set([
  "TSAsExpression",
  "TSSatisfiesExpression",
  "TSNonNullExpression",
  "ParenthesizedExpression",
  "ChainExpression",
]);

const outermost = (node) => {
  let cur = node;
  while (TRANSPARENT.has(cur.parent.type)) cur = cur.parent;
  return cur;
};

/** キーの名前。`a.b` と `a["b"]`、`{ b: 1 }` を同じに見る。実行するまで決まらなければ undefined */
const keyOf = (key, computed) => {
  if (!computed && key.type === "Identifier") return key.name;
  return key.type === "Literal" ? String(key.value) : undefined;
};

/** リテラルの中の、key にある値。key が決まらないときは、全部が配列リテラルのときだけその 1 つを返す */
const valueAt = (literal, key) => {
  const entries =
    literal?.type === "ArrayExpression"
      ? literal.elements.map((value, i) => [String(i), unwrap(value)])
      : literal?.type === "ObjectExpression"
        ? literal.properties.map((p) =>
            p.type === "Property"
              ? [keyOf(p.key, p.computed), unwrap(p.value)]
              : [undefined, undefined],
          )
        : [];
  if (key !== undefined) return entries.find(([name]) => name === key)?.[1];
  return entries.every(([, value]) => value?.type === "ArrayExpression")
    ? entries[0]?.[1]
    : undefined;
};

/**
 * 変数を使っている所が、その中身を変えているなら、変えている式の書き出し。`state.items.push(x)` のような奥の変更も見る。
 * push などは、相手が配列リテラルだとわかるときだけ数える（router.push() のような別のメソッドを当てないため）
 */
const changeAt = (identifier, literal, textOf) => {
  let node = outermost(identifier);
  let value = literal;
  for (;;) {
    const { parent } = node;
    if (
      parent.type === "CallExpression" &&
      parent.arguments[0] === node &&
      textOf(parent.callee) === "Object.assign"
    )
      return `Object.assign(${textOf(node)}, ...)`;
    if (parent.type === "AssignmentExpression" && parent.left === node)
      return node.type === "Identifier"
        ? undefined
        : `${textOf(node)} ${parent.operator} ...`;
    if (parent.type === "UpdateExpression") return textOf(parent);
    if (parent.type === "UnaryExpression" && parent.operator === "delete")
      return textOf(parent);
    if (parent.type !== "MemberExpression" || parent.object !== node)
      return undefined;

    const key = keyOf(parent.property, parent.computed);
    const member = outermost(parent);
    if (
      value?.type === "ArrayExpression" &&
      ARRAY_CHANGERS.has(key) &&
      member.parent.type === "CallExpression" &&
      member.parent.callee === member
    )
      return `${textOf(parent)}()`;
    value = valueAt(value, key);
    node = member;
  }
};

/** その場で 1 回だけ動く関数か。`(() => { ... })()` と `names.forEach((name) => { ... })` */
const runsInPlace = (fn) => {
  const node = outermost(fn);
  const { parent } = node;
  if (parent.type !== "CallExpression") return false;
  if (parent.callee === node) return true;
  return (
    parent.callee.type === "MemberExpression" &&
    CALLS_IN_PLACE.has(parent.callee.property.name)
  );
};

/** モジュールの読み込み中にだけ動く所か。表を一番上で組み立てるコードは、リクエストの間で値が変わらない */
const runsOnLoad = (node) => {
  for (let cur = node.parent; cur; cur = cur.parent) {
    if (FUNCTIONS.has(cur.type) && !runsInPlace(cur)) return false;
  }
  return true;
};

/**
 * モジュールの一番上に、変わる状態を置かない。Workers では 1 つの isolate が
 * 同時に複数のリクエストを捌くので、ここに置いたものは全リクエストで共有され、
 * 別の利用者のデータが混ざる。リクエストごとのものは makeDeps か c に置く。
 *
 * 配列とオブジェクトのリテラルは、変えない定数の一覧にも使うので、同じファイルの関数の中で変えているものだけを止める。
 * 変数をスコープからたどるので、同じ名前の引数やローカル変数は当たらない。
 * 別の変数に入れてから変えるもの、ほかの関数に渡して変えるもの、別のファイルで変えるものは見ない
 */
export default {
  create(context) {
    const report = reportWithDocs(context, "rules.md");
    const { sourceCode } = context;
    const textOf = (node) => sourceCode.getText(node).replace(/\s+/g, " ");

    const reportChanges = (declarator, literal) => {
      if (declarator.id.type !== "Identifier") return;
      const [variable] = sourceCode.getDeclaredVariables(declarator);
      const changes = variable.references.flatMap(({ identifier }) => {
        const change = changeAt(identifier, literal, textOf);
        return change === undefined || runsOnLoad(identifier)
          ? []
          : [`${change} on line ${identifier.loc.start.line}`];
      });
      if (changes.length === 0) return;
      report({
        node: declarator,
        message: `${variable.name} at module scope is changed in a function (${changes.join(", ")}). It is shared across concurrent requests, so do not keep changing values here`,
      });
    };

    return {
      Program(program) {
        for (const statement of program.body) {
          const declaration =
            statement.type === "ExportNamedDeclaration"
              ? statement.declaration
              : statement;
          if (declaration?.type !== "VariableDeclaration") continue;

          if (declaration.kind !== "const") {
            report({
              node: declaration,
              message: `${declaration.kind} at module scope. It is shared across concurrent requests, so do not keep changing values here`,
            });
            continue;
          }
          for (const declarator of declaration.declarations) {
            const init = unwrap(declarator.init);
            if (
              init?.type === "NewExpression" &&
              MUTABLE.has(init.callee?.name)
            ) {
              report({
                node: declarator,
                message: `new ${init.callee.name}() at module scope. It is shared across concurrent requests, so do not keep mutable containers here`,
              });
            }
            if (LITERALS.has(init?.type)) reportChanges(declarator, init);
          }
        }
      },
    };
  },
};
