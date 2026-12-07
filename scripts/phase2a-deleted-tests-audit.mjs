// Compare literal test declarations, including it.each, across the review base.
import ts from 'typescript';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
function titles(text, file) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const found = [];
  function base(node) {
    if (ts.isIdentifier(node)) return node.text;
    if (ts.isPropertyAccessExpression(node) || ts.isCallExpression(node)) return base(node.expression);
    return '';
  }
  function visit(node) {
    if (ts.isCallExpression(node) && ['it', 'test'].includes(base(node.expression)) &&
      node.arguments.length >= 2 && (ts.isStringLiteral(node.arguments[0]) || ts.isNoSubstitutionTemplateLiteral(node.arguments[0]))) found.push(node.arguments[0].text);
    ts.forEachChild(node, visit);
  }
  visit(source);
  return found;
}
const files = git('diff', '28572f39', '--name-only', '--', '*test.ts', '*test.tsx').trim().split('\n');
const deleted = [];
for (const file of files) {
  let before;
  try { before = git('show', `28572f39:${file}`); } catch { continue; }
  const after = new Set(titles(readFileSync(file, 'utf8'), file));
  for (const title of titles(before, file)) if (!after.has(title)) deleted.push({ file, title });
}
mkdirSync('node_modules/.cache/home-connect', { recursive: true });
writeFileSync('node_modules/.cache/home-connect/phase2a-deleted-tests.json', JSON.stringify(deleted, null, 2));
console.log(JSON.stringify(deleted, null, 2));
