import { parseSync } from 'vite';

export type ModuleLang = 'js' | 'ts' | 'tsx' | 'jsx';

type Node = { type: string; start: number; end: number; [key: string]: any };

export type ParsedModule = {
  program: Node;
  comments: Array<{ start: number; end: number }>;
};

/** Parses with oxc (the parser Vite itself uses); `undefined` when the source is not valid. */
export function parseModule(source: string, lang: ModuleLang): ParsedModule | undefined {
  try {
    const result = parseSync(`module.${lang}`, source, { lang, sourceType: 'module' });
    if (result.errors.length > 0) return undefined;
    return { program: result.program as unknown as Node, comments: result.comments };
  } catch {
    return undefined;
  }
}

function collectBindingNames(pattern: Node | null, names: string[]): void {
  if (!pattern) return;
  switch (pattern.type) {
    case 'Identifier':
      names.push(pattern.name);
      return;
    case 'ObjectPattern':
      for (const property of pattern.properties) {
        collectBindingNames(property.type === 'RestElement' ? property : property.value, names);
      }
      return;
    case 'ArrayPattern':
      for (const element of pattern.elements) collectBindingNames(element, names);
      return;
    case 'RestElement':
      collectBindingNames(pattern.argument, names);
      return;
    case 'AssignmentPattern':
      collectBindingNames(pattern.left, names);
      return;
    default:
      throw new Error(`Unexpected binding pattern ${pattern.type}`);
  }
}

function exportedName(node: Node): string {
  return node.type === 'Literal' ? String(node.value) : node.name;
}

export type ModuleExports = {
  /** Runtime named exports, `default` excluded. */
  named: string[];
  hasStarReExport: boolean;
  /** At least one top-level `import`/`export` declaration. */
  hasModuleSyntax: boolean;
};

/**
 * The runtime export surface of a module as the ECMAScript and TypeScript
 * grammars define it. Type-only exports and `declare` declarations have no
 * runtime binding. Names are not resolved: `export { T }` of a local type and a
 * namespace that only holds types count as runtime exports, though TypeScript
 * erases both.
 */
export function getModuleExports(parsed: ParsedModule): ModuleExports {
  const named: string[] = [];
  let hasStarReExport = false;
  let hasModuleSyntax = false;

  for (const statement of parsed.program.body as Node[]) {
    if (
      statement.type === 'ImportDeclaration' ||
      statement.type === 'ExportDefaultDeclaration' ||
      statement.type === 'ExportNamedDeclaration' ||
      statement.type === 'ExportAllDeclaration' ||
      statement.type === 'TSExportAssignment' ||
      statement.type === 'TSImportEqualsDeclaration'
    ) {
      hasModuleSyntax = true;
    }
    if (statement.type === 'ExportAllDeclaration') {
      if (statement.exportKind === 'type') continue;
      if (statement.exported) named.push(exportedName(statement.exported));
      else hasStarReExport = true;
      continue;
    }
    if (statement.type !== 'ExportNamedDeclaration' || statement.exportKind === 'type') continue;

    const declaration = statement.declaration as Node | null;
    if (declaration) {
      if (declaration.declare) continue;
      switch (declaration.type) {
        case 'VariableDeclaration':
          for (const declarator of declaration.declarations) {
            collectBindingNames(declarator.id, named);
          }
          break;
        case 'FunctionDeclaration':
        case 'ClassDeclaration':
        case 'TSEnumDeclaration':
        case 'TSImportEqualsDeclaration':
          named.push(declaration.id.name);
          break;
        case 'TSModuleDeclaration': {
          // `namespace A.B {}` declares `A`.
          let id = declaration.id;
          while (id.type === 'TSQualifiedName') id = id.left;
          named.push(id.name);
          break;
        }
        case 'TSDeclareFunction':
        case 'TSTypeAliasDeclaration':
        case 'TSInterfaceDeclaration':
          break;
        default:
          throw new Error(`Unexpected exported declaration ${declaration.type}`);
      }
      continue;
    }
    for (const specifier of statement.specifiers as Node[]) {
      if (specifier.exportKind === 'type') continue;
      named.push(exportedName(specifier.exported));
    }
  }

  return {
    named: named.filter((name) => name !== 'default'),
    hasStarReExport,
    hasModuleSyntax,
  };
}

export type SourceSpans = {
  /** Comments, string and regex literals, and whole template literals: never code. */
  nonCode: Array<[start: number, end: number]>;
  /** First character of every identifier reference or binding: always code. */
  identifierStarts: number[];
};

export function getSourceSpans(parsed: ParsedModule): SourceSpans {
  const nonCode: Array<[number, number]> = parsed.comments.map((c) => [c.start, c.end]);
  const identifierStarts: number[] = [];

  const visit = (value: unknown): void => {
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    const node = value as Node;
    if (typeof node.type === 'string') {
      if (node.type === 'Literal' && (typeof node.value === 'string' || node.regex)) {
        nonCode.push([node.start, node.end]);
      } else if (node.type === 'TemplateLiteral') {
        // The lexer masks a template whole, interpolations included.
        nonCode.push([node.start, node.end]);
        return;
      } else if (node.type === 'Identifier') {
        identifierStarts.push(node.start);
      }
    }
    for (const key in node) {
      if (key !== 'type' && key !== 'start' && key !== 'end') visit(node[key]);
    }
  };
  visit(parsed.program);

  return { nonCode, identifierStarts };
}

export type ModuleImports = {
  /** Sources of `import`/`export … from` declarations that load a module at runtime. */
  staticRuntime: string[];
  /** Sources of type-only declarations, erased by TypeScript. */
  staticTypeOnly: string[];
  /** String-literal sources of `import()` expressions outside template literals. */
  dynamic: string[];
  /** String-literal arguments of `require()` calls outside template literals. */
  required: string[];
};

export function getModuleImports(parsed: ParsedModule): ModuleImports {
  const imports: ModuleImports = {
    staticRuntime: [],
    staticTypeOnly: [],
    dynamic: [],
    required: [],
  };
  const isString = (node: Node | undefined) =>
    node?.type === 'Literal' && typeof node.value === 'string';

  const visit = (value: unknown): void => {
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    const node = value as Node;
    switch (node.type) {
      case 'TemplateLiteral':
        return;
      case 'ImportDeclaration':
      case 'ExportNamedDeclaration':
      case 'ExportAllDeclaration': {
        if (!node.source) break;
        const kind = node.type === 'ImportDeclaration' ? node.importKind : node.exportKind;
        const specifiers = (node.specifiers ?? []) as Node[];
        // `import { type A } from` keeps no runtime binding.
        const allTypeSpecifiers =
          specifiers.length > 0 &&
          specifiers.every(
            (s) => (s.type === 'ImportSpecifier' ? s.importKind : s.exportKind) === 'type'
          );
        (kind === 'type' || allTypeSpecifiers
          ? imports.staticTypeOnly
          : imports.staticRuntime
        ).push(node.source.value);
        break;
      }
      case 'TSImportEqualsDeclaration':
        // `import x = require('m')` compiles to a `require` call.
        if (node.moduleReference?.type === 'TSExternalModuleReference') {
          imports.required.push(node.moduleReference.expression.value);
        }
        break;
      case 'ImportExpression':
        if (isString(node.source)) imports.dynamic.push(node.source.value);
        break;
      case 'CallExpression':
        if (
          node.callee.type === 'Identifier' &&
          node.callee.name === 'require' &&
          node.arguments.length === 1 &&
          isString(node.arguments[0])
        ) {
          imports.required.push(node.arguments[0].value);
        }
        break;
    }
    for (const key in node) {
      if (key !== 'type' && key !== 'start' && key !== 'end') visit(node[key]);
    }
  };
  visit(parsed.program);
  return imports;
}
