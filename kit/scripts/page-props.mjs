#!/usr/bin/env node
/**
 * T-038: prints the prop contract of every Inertia page as JSON.
 *
 *   { "<component>": { "required": [...], "optional": [...], "pageProps": [...] } }
 *
 * - required/optional: top-level keys of the defineProps<T>() type argument, resolved with the TypeScript
 *   type checker (inline literals, imported interfaces, intersections, extends).
 * - pageProps: keys read via usePage().props.X / page.props.X / $page.props.X anywhere in the page file.
 *
 * Used by tests/Feature/PagePropContractTest.php. Run from the project root: node scripts/page-props.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pagesDir = path.join(root, 'resources/js/pages');
const VIRTUAL_SUFFIX = '.__props.ts';

/** @returns {string[]} */
function vueFiles(dir) {
    return fs
        .readdirSync(dir, { withFileTypes: true })
        .flatMap((entry) => {
            const full = path.join(dir, entry.name);

            if (entry.isDirectory()) {
                return vueFiles(full);
            }

            return entry.name.endsWith('.vue') ? [full] : [];
        })
        .sort();
}

/** Every <script> block of a SFC (plain first, then setup), so exported types of `.vue` files resolve too. */
function scriptBlocks(source) {
    const blocks = [
        ...source.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g),
    ];

    return blocks
        .sort(
            (a, b) =>
                Number(/\bsetup\b/.test(a[1])) - Number(/\bsetup\b/.test(b[1])),
        )
        .map((block) => block[2])
        .join('\n');
}

/** Virtual TS file for a `.vue` path, built lazily from its script blocks. */
function virtualSource(fileName) {
    if (!fileName.endsWith(VIRTUAL_SUFFIX)) {
        return undefined;
    }

    const vueFile = fileName.slice(0, -VIRTUAL_SUFFIX.length);

    if (!virtualFiles.has(fileName)) {
        virtualFiles.set(
            fileName,
            fs.existsSync(vueFile)
                ? scriptBlocks(fs.readFileSync(vueFile, 'utf8'))
                : undefined,
        );
    }

    return virtualFiles.get(fileName);
}

const configFile = ts.readConfigFile(
    path.join(root, 'tsconfig.json'),
    (fileName) => ts.sys.readFile(fileName),
);

if (configFile.error) {
    throw new Error(
        ts.flattenDiagnosticMessageText(configFile.error.messageText, '\n'),
    );
}

const parsed = ts.parseJsonConfigFileContent(configFile.config, ts.sys, root);
const options = {
    ...parsed.options,
    noEmit: true,
    skipLibCheck: true,
    types: [],
};

/** @type {Map<string, string | undefined>} */
const virtualFiles = new Map();

const pages = vueFiles(pagesDir).map((file) => ({
    component: path
        .relative(pagesDir, file)
        .replace(/\\/g, '/')
        .replace(/\.vue$/, ''),
    source: fs.readFileSync(file, 'utf8'),
    virtualPath: file + VIRTUAL_SUFFIX,
}));
const host = ts.createCompilerHost(options, true);
const fileExists = host.fileExists.bind(host);
const readFile = host.readFile.bind(host);
const getSourceFile = host.getSourceFile.bind(host);

host.fileExists = (fileName) =>
    virtualSource(fileName) !== undefined || fileExists(fileName);
host.readFile = (fileName) => virtualSource(fileName) ?? readFile(fileName);
host.getSourceFile = (fileName, languageVersion, onError, shouldCreate) => {
    const virtual = virtualSource(fileName);

    return virtual !== undefined
        ? ts.createSourceFile(
              fileName,
              virtual,
              languageVersion,
              true,
              ts.ScriptKind.TS,
          )
        : getSourceFile(fileName, languageVersion, onError, shouldCreate);
};

/** `@/x.vue` or `./x.vue` → the virtual TS file of that SFC (absolute path). */
function vueModule(specifier, containingFile) {
    const target = specifier.startsWith('@/')
        ? path.join(root, 'resources/js', specifier.slice(2))
        : path.resolve(path.dirname(containingFile), specifier);

    return fs.existsSync(target)
        ? {
              resolvedModule: {
                  resolvedFileName: target + VIRTUAL_SUFFIX,
                  extension: ts.Extension.Ts,
              },
          }
        : { resolvedModule: undefined };
}

host.resolveModuleNameLiterals = (
    literals,
    containingFile,
    redirectedReference,
    compilerOptions,
) =>
    literals.map((literal) =>
        literal.text.endsWith('.vue')
            ? vueModule(literal.text, containingFile)
            : ts.resolveModuleName(
                  literal.text,
                  containingFile,
                  compilerOptions,
                  host,
                  undefined,
                  redirectedReference,
              ),
    );

const program = ts.createProgram({
    rootNames: pages.map((page) => page.virtualPath),
    options,
    host,
});
const checker = program.getTypeChecker();

/** @returns {ts.TypeNode | undefined} */
function definePropsTypeArgument(sourceFile) {
    let found;

    const visit = (node) => {
        if (found) {
            return;
        }

        if (
            ts.isCallExpression(node) &&
            ts.isIdentifier(node.expression) &&
            node.expression.text === 'defineProps' &&
            node.typeArguments?.length
        ) {
            found = node.typeArguments[0];

            return;
        }

        ts.forEachChild(node, visit);
    };

    visit(sourceFile);

    return found;
}

/** Stable, locale-independent key order. */
const byName = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

const result = {};

for (const page of pages) {
    const sourceFile = program.getSourceFile(page.virtualPath);
    const typeNode = sourceFile
        ? definePropsTypeArgument(sourceFile)
        : undefined;
    const required = [];
    const optional = [];

    if (typeNode) {
        const type = checker.getTypeFromTypeNode(typeNode);

        if (type.flags & ts.TypeFlags.Any) {
            throw new Error(
                `${page.component}: defineProps type argument could not be resolved`,
            );
        }

        for (const symbol of checker.getPropertiesOfType(type)) {
            (symbol.flags & ts.SymbolFlags.Optional ? optional : required).push(
                symbol.getName(),
            );
        }
    }

    const pageProps = new Set();

    for (const match of page.source.matchAll(
        /(?:usePage\(\)|\bpage|\$page)\.props\.([A-Za-z_$][\w$]*)/g,
    )) {
        pageProps.add(match[1]);
    }

    result[page.component] = {
        required: required.sort(byName),
        optional: optional.sort(byName),
        pageProps: [...pageProps].sort(byName),
    };
}

process.stdout.write(JSON.stringify(result, null, 2) + '\n');
