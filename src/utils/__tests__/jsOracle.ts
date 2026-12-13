/**
 * Ground truth for the regex-based source scanners, from a real parser.
 *
 * The scanners (code position map, named-export scanner, import scanner) must
 * agree with Babel on every program the property tests generate. Babel is a
 * dev dependency used only by tests.
 */
import { parse, type ParserPlugin } from '@babel/parser';

export type SourceRange = { start: number; end: number; kind: string };

export type ParseOptions = { typescript?: boolean; jsx?: boolean };

function parseModule(code: string, { typescript = false, jsx = false }: ParseOptions = {}) {
  const plugins: ParserPlugin[] = [];
  if (typescript) plugins.push('typescript');
  if (jsx) plugins.push('jsx');
  try {
    return parse(code, {
      sourceType: 'module',
      plugins,
      allowAwaitOutsideFunction: true,
    });
  } catch {
    return undefined;
  }
}

type Node = { type: string; start: number; end: number; [key: string]: unknown };

function forEachNode(node: unknown, visit: (node: Node) => void): void {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const child of node) forEachNode(child, visit);
    return;
  }
  const record = node as Node;
  if (typeof record.type !== 'string') return;
  visit(record);
  for (const key of Object.keys(record)) {
    if (
      key === 'loc' ||
      key === 'leadingComments' ||
      key === 'trailingComments' ||
      key === 'innerComments'
    )
      continue;
    forEachNode(record[key], visit);
  }
}

/**
 * Comments and string/regex literals (`masked`), the first character of every
 * identifier and module declaration (`code`), and the template literals and JSX
 * text in which either answer is acceptable. `undefined` when Babel rejects the
 * program.
 */
export function getLexicalRanges(code: string, options?: ParseOptions) {
  const ast = parseModule(code, options);
  if (!ast) return undefined;
  const masked: SourceRange[] = [];
  const code1: SourceRange[] = [];
  const either: SourceRange[] = [];
  for (const comment of ast.comments ?? []) {
    masked.push({ start: comment.start!, end: comment.end!, kind: comment.type });
  }
  forEachNode(ast.program, (node) => {
    if (node.type === 'StringLiteral' || node.type === 'RegExpLiteral') {
      masked.push({ start: node.start, end: node.end, kind: node.type });
    } else if (node.type === 'TemplateLiteral' || node.type === 'JSXText') {
      either.push({ start: node.start, end: node.end, kind: node.type });
    } else if (
      node.type === 'Identifier' ||
      node.type === 'ImportDeclaration' ||
      node.type === 'ExportNamedDeclaration' ||
      node.type === 'ExportAllDeclaration' ||
      node.type === 'ExportDefaultDeclaration'
    ) {
      code1.push({ start: node.start, end: node.start + 1, kind: node.type });
    }
  });
  return { masked, code: code1, either };
}

type Pattern = Node & {
  name?: string;
  properties?: Pattern[];
  elements?: Array<Pattern | null>;
  argument?: Pattern;
  value?: Pattern;
  left?: Pattern;
};

function addBindingNames(pattern: Pattern | null | undefined, names: Set<string>): void {
  if (!pattern) return;
  if (pattern.type === 'Identifier') names.add(pattern.name!);
  else if (pattern.type === 'ObjectPattern') {
    for (const property of pattern.properties!) {
      addBindingNames(property.type === 'RestElement' ? property.argument : property.value, names);
    }
  } else if (pattern.type === 'ArrayPattern') {
    for (const element of pattern.elements!) addBindingNames(element, names);
  } else if (pattern.type === 'AssignmentPattern') addBindingNames(pattern.left, names);
  else if (pattern.type === 'RestElement') addBindingNames(pattern.argument, names);
}

/** Runtime named exports declared by the module itself (no `export *`, no `default`). */
export function getDeclaredExportNames(code: string, options?: ParseOptions) {
  const ast = parseModule(code, options);
  if (!ast) return undefined;
  const names = new Set<string>();
  for (const statement of ast.program.body as unknown as Node[]) {
    if (statement.type !== 'ExportNamedDeclaration' || statement.exportKind === 'type') continue;
    const declaration = statement.declaration as
      | (Node & { declare?: boolean; id?: { name?: string; value?: string } })
      | null;
    if (declaration && !declaration.declare) {
      if (declaration.type === 'VariableDeclaration') {
        for (const declarator of declaration.declarations as Array<{ id: Pattern }>) {
          addBindingNames(declarator.id, names);
        }
      } else if (
        declaration.type !== 'TSInterfaceDeclaration' &&
        declaration.type !== 'TSTypeAliasDeclaration' &&
        declaration.id
      ) {
        names.add((declaration.id.name ?? declaration.id.value)!);
      }
    }
    for (const specifier of (statement.specifiers ?? []) as Array<
      Node & { exportKind?: string; exported: { type: string; name?: string; value?: string } }
    >) {
      if (specifier.exportKind === 'type') continue;
      const { exported } = specifier;
      names.add((exported.type === 'Identifier' ? exported.name : exported.value)!);
    }
  }
  names.delete('default');
  return names;
}

export type ImportFact = { source: string; typeOnly: boolean };

/** Static, re-export and string-literal dynamic import sources. */
export function getImportFacts(code: string, options?: ParseOptions) {
  const ast = parseModule(code, options);
  if (!ast) return undefined;
  const facts: ImportFact[] = [];
  forEachNode(ast.program, (node) => {
    const source = node.source as Node & { value?: string };
    if (
      (node.type === 'ImportDeclaration' ||
        node.type === 'ExportAllDeclaration' ||
        node.type === 'ExportNamedDeclaration') &&
      source?.type === 'StringLiteral'
    ) {
      const specifiers = (node.specifiers ?? []) as Array<{
        importKind?: string;
        exportKind?: string;
      }>;
      const kind = node.type === 'ImportDeclaration' ? node.importKind : node.exportKind;
      const typeOnly =
        kind === 'type' ||
        (specifiers.length > 0 &&
          specifiers.every((s) => (s.importKind ?? s.exportKind) === 'type'));
      facts.push({ source: source.value!, typeOnly });
    } else if (
      node.type === 'ImportExpression' ||
      (node.type === 'CallExpression' && (node.callee as Node).type === 'Import')
    ) {
      const argument = (node.source ?? (node.arguments as Node[])[0]) as Node & { value?: string };
      if (argument?.type === 'StringLiteral')
        facts.push({ source: argument.value!, typeOnly: false });
    }
  });
  return facts;
}
