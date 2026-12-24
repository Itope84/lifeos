// A small, safe expression language for `sim` blocks. No eval, no Function, no property access.
// This file is plain JS on purpose: the renderer imports it, and the page runtime embeds its source.
// Keep it self-contained (the runtime strips the `export` keywords and wraps it).

var FUNCS = {
  min: Math.min,
  max: Math.max,
  abs: Math.abs,
  floor: Math.floor,
  ceil: Math.ceil,
  round: function (x, d) {
    var f = Math.pow(10, d === undefined ? 0 : d);
    return Math.round(x * f) / f;
  },
  sqrt: Math.sqrt,
  pow: Math.pow,
  exp: Math.exp,
  ln: Math.log,
  log2: Math.log2,
  log10: Math.log10,
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  clamp: function (x, lo, hi) {
    return Math.min(Math.max(x, lo), hi);
  },
};

function has(o, k) {
  return Object.prototype.hasOwnProperty.call(o, k);
}

function tokenize(src) {
  var toks = [];
  var i = 0;
  var n = src.length;
  while (i < n) {
    var c = src[i];
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r') {
      i++;
      continue;
    }
    var num = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(src.slice(i));
    if (num) {
      toks.push({ t: 'num', v: parseFloat(num[0]) });
      i += num[0].length;
      continue;
    }
    var id = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i));
    if (id) {
      toks.push({ t: 'id', v: id[0] });
      i += id[0].length;
      continue;
    }
    if (c === "'") {
      var j = src.indexOf("'", i + 1);
      if (j < 0) throw new Error('Unclosed string');
      toks.push({ t: 'str', v: src.slice(i + 1, j) });
      i = j + 1;
      continue;
    }
    var two = src.slice(i, i + 2);
    if (
      two === '==' ||
      two === '!=' ||
      two === '<=' ||
      two === '>=' ||
      two === '&&' ||
      two === '||'
    ) {
      toks.push({ t: 'op', v: two });
      i += 2;
      continue;
    }
    if ('+-*/%^<>!?:(),'.indexOf(c) >= 0) {
      toks.push({ t: 'op', v: c });
      i++;
      continue;
    }
    throw new Error('Unexpected character ' + c);
  }
  return toks;
}

var BIN = {
  '||': [1, 'l'],
  '&&': [2, 'l'],
  '==': [3, 'l'],
  '!=': [3, 'l'],
  '<': [4, 'l'],
  '<=': [4, 'l'],
  '>': [4, 'l'],
  '>=': [4, 'l'],
  '+': [5, 'l'],
  '-': [5, 'l'],
  '*': [6, 'l'],
  '/': [6, 'l'],
  '%': [6, 'l'],
  '^': [8, 'r'],
};

/** Parse an expression to a tree. Throws on bad syntax. */
export function parseExpr(src) {
  var toks = tokenize(String(src));
  var p = 0;
  var depth = 0;
  function peek() {
    return toks[p];
  }
  function isOp(v) {
    var t = toks[p];
    return t && t.t === 'op' && t.v === v;
  }
  function expect(v) {
    if (!isOp(v)) throw new Error('Expected ' + v);
    p++;
  }
  function guard() {
    if (++depth > 60) throw new Error('Too deeply nested');
  }
  function ternary() {
    guard();
    var c = binary(1);
    if (isOp('?')) {
      p++;
      var a = ternary();
      expect(':');
      var b = ternary();
      depth--;
      return { k: 'if', c: c, a: a, b: b };
    }
    depth--;
    return c;
  }
  function binary(min) {
    var left = unary();
    for (;;) {
      var t = peek();
      if (!t || t.t !== 'op' || !has(BIN, t.v)) break;
      var info = BIN[t.v];
      if (info[0] < min) break;
      p++;
      var right = binary(info[1] === 'r' ? info[0] : info[0] + 1);
      left = { k: 'bin', o: t.v, l: left, r: right };
    }
    return left;
  }
  function unary() {
    guard();
    var r;
    if (isOp('-') || isOp('+') || isOp('!')) {
      var o = toks[p++].v;
      // Unary minus binds looser than ^, so -2^2 is -4.
      r = { k: 'un', o: o, e: o === '!' ? unary() : binary(7) };
    } else r = primary();
    depth--;
    return r;
  }
  function primary() {
    var t = toks[p++];
    if (!t) throw new Error('Unexpected end');
    if (t.t === 'num') return { k: 'lit', v: t.v };
    if (t.t === 'str') return { k: 'lit', v: t.v };
    if (t.t === 'id') {
      if (t.v === 'true') return { k: 'lit', v: true };
      if (t.v === 'false') return { k: 'lit', v: false };
      if (isOp('(')) {
        if (!has(FUNCS, t.v)) throw new Error('Unknown function ' + t.v);
        p++;
        var args = [];
        if (!isOp(')')) {
          for (;;) {
            args.push(ternary());
            if (isOp(',')) {
              p++;
              continue;
            }
            break;
          }
        }
        expect(')');
        return { k: 'call', f: t.v, a: args };
      }
      return { k: 'var', n: t.v };
    }
    if (t.t === 'op' && t.v === '(') {
      var e = ternary();
      expect(')');
      return e;
    }
    throw new Error('Unexpected ' + t.v);
  }
  var tree = ternary();
  if (p < toks.length) throw new Error('Unexpected ' + toks[p].v);
  return tree;
}

/** Evaluate a parsed tree against a plain object of named values. Throws on an unknown name. */
export function evalExpr(node, scope) {
  switch (node.k) {
    case 'lit':
      return node.v;
    case 'var':
      if (!has(scope, node.n)) throw new Error('Unknown name ' + node.n);
      return scope[node.n];
    case 'un': {
      var v = evalExpr(node.e, scope);
      if (node.o === '!') return !v;
      return node.o === '-' ? -v : +v;
    }
    case 'if':
      return evalExpr(node.c, scope) ? evalExpr(node.a, scope) : evalExpr(node.b, scope);
    case 'call': {
      var args = [];
      for (var i = 0; i < node.a.length; i++) args.push(evalExpr(node.a[i], scope));
      return FUNCS[node.f].apply(null, args);
    }
    case 'bin': {
      if (node.o === '&&') return evalExpr(node.l, scope) && evalExpr(node.r, scope);
      if (node.o === '||') return evalExpr(node.l, scope) || evalExpr(node.r, scope);
      var a = evalExpr(node.l, scope);
      var b = evalExpr(node.r, scope);
      switch (node.o) {
        case '+':
          return typeof a === 'string' || typeof b === 'string' ? String(a) + String(b) : a + b;
        case '-':
          return a - b;
        case '*':
          return a * b;
        case '/':
          return a / b;
        case '%':
          return a % b;
        case '^':
          return Math.pow(a, b);
        case '==':
          return a === b;
        case '!=':
          return a !== b;
        case '<':
          return a < b;
        case '<=':
          return a <= b;
        case '>':
          return a > b;
        case '>=':
          return a >= b;
      }
    }
  }
  throw new Error('Bad expression');
}

/** Parse and evaluate in one go. Returns a number, string or boolean; callers show NaN and Infinity as a dash. */
export function calc(src, scope) {
  return evalExpr(parseExpr(src), scope || {});
}
