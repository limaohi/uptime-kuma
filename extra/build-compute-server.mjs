/**
 * Build the server into a self-contained `compute/` tree for Prisma Compute.
 *
 * The platform deploys only the build output and its packages, so everything
 * the server reads at run time must be inside that tree:
 * - `server/` and `src/` compiled to CommonJS (plain `node`/Bun files, like
 *   extra/precompile-server.js does for Docker);
 * - `dist/` (the frontend, built by `vite build` before this script);
 * - `db/` (the SQLite template and the knex / old migration files);
 * - `package.json` (the server reads its version and engines from it);
 * - `extra/rdap-dns.json` (required by server/model/domain_expiry.js);
 * - `entry.mjs`, the service entry, which re-roots the working directory at
 *   the tree before loading the server (the server reads `dist`, `db` and
 *   writes `data` relative to the working directory).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import esbuild from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(root, "compute");

/**
 * Walk a directory and collect files matching a filter.
 * @param {string} dir Directory to walk
 * @param {(file: string) => boolean} filter Predicate on absolute paths
 * @param {string[]} found Collected files
 * @returns {string[]} The collected files
 */
function collect(dir, filter, found = []) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const file = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            if (entry.name !== "node_modules") {
                collect(file, filter, found);
            }
        } else if (filter(file)) {
            found.push(file);
        }
    }
    return found;
}

/**
 * Compile one source file to CommonJS and write it into the output tree.
 * @param {string} source Absolute path of the source file
 * @returns {Promise<void>}
 */
async function compileFile(source) {
    const rel = path.relative(root, source);
    const out = path.join(outDir, rel.replace(/\.ts$/, ".js"));
    const { code } = await esbuild.transform(fs.readFileSync(source, "utf8"), {
        loader: source.endsWith(".ts") ? "ts" : "js",
        format: "cjs",
        target: "node26",
    });
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, deTrace(code));
}

/**
 * Copy a file or directory into the output tree, preserving the path.
 * @param {string} source Absolute path of the file or directory to copy
 * @returns {void}
 */
function copyIntoTree(source) {
    const out = path.join(outDir, path.relative(root, source));
    fs.cpSync(source, out, { recursive: true });
}

const isCode = (file) => /\.ts$/.test(file) && !file.endsWith(".d.ts");

// Defuse node-file-trace's static evaluation of procfs paths. Its evaluator
// resolves require/import-ed fs and path modules and folds any expression they
// build, so a literal like fs.readdirSync("/proc/self/fd") makes the tracer
// list the *tracer's own* /proc/self/fd and fail on the kernel's anonymous
// inode entries. Wrapping the literal in an identity arrow with a parameter
// keeps the evaluator from folding it while the runtime value is unchanged.
const deTrace = (code) =>
    code
        .replaceAll('fs.readdirSync("/proc/self/fd")', 'fs.readdirSync((p => p)("/proc/self/fd"))')
        .replaceAll('fs.readFileSync("/proc/self/limits", "utf8")', 'fs.readFileSync((p => p)("/proc/self/limits"), "utf8")')
        .replaceAll('fs.readFileSync("/proc/self/status", "utf8")', 'fs.readFileSync((p => p)("/proc/self/status"), "utf8")');

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

// The server's code: all of server/ (TypeScript and ESM JavaScript) and the
// shared TypeScript under src/, compiled to CommonJS with the same layout.
const sources = [
    ...collect(path.join(root, "server"), (file) => /\.ts$/.test(file) && !file.endsWith(".d.ts")),
    ...collect(path.join(root, "server"), (file) => /\.js$/.test(file)),
    ...collect(path.join(root, "src"), isCode),
];
for (const source of sources) {
    await compileFile(source);
}

const vendorDir = path.join(outDir, "vendor");
fs.mkdirSync(vendorDir, { recursive: true });
const {
    outputFiles: [vendorBundle],
} = await esbuild.build({
    entryPoints: [path.join(root, "node_modules", "prom-client", "index.js")],
    bundle: true,
    format: "cjs",
    platform: "node",
    target: "node26",
    write: false,
    logLevel: "warning",
});
fs.writeFileSync(path.join(vendorDir, "prom-client.cjs"), deTrace(vendorBundle.text));

// Point every compiled file that requires prom-client at the vendored copy.
let rewired = 0;
for (const file of collect(outDir, (file) => /\.c?js$/.test(file))) {
    let code = fs.readFileSync(file, "utf8");
    const vendored = path.relative(path.dirname(file), path.join(vendorDir, "prom-client.cjs")).replaceAll("\\", "/");
    const rewritten = code.replace(/require\((["'])prom-client\1\)/g, () => {
        rewired += 1;
        return `require("${vendored.startsWith(".") ? vendored : `./${vendored}`}")`;
    });
    if (rewritten !== code) {
        fs.writeFileSync(file, rewritten);
    }
}
console.log(`Vendored prom-client (${rewired} require${rewired === 1 ? "" : "s"} rewired)`);

// Runtime files the server reads relative to its working directory.
if (!fs.existsSync(path.join(root, "dist", "index.html"))) {
    console.error("compute: dist/index.html is missing - run `vite build` first");
    process.exit(1);
}
copyIntoTree(path.join(root, "dist"));
copyIntoTree(path.join(root, "db"));
copyIntoTree(path.join(root, "package.json"));
fs.mkdirSync(path.join(outDir, "extra"), { recursive: true });
fs.copyFileSync(path.join(root, "extra", "rdap-dns.json"), path.join(outDir, "extra", "rdap-dns.json"));

// The service entry the platform boots. The artifact's working directory is
// the artifact root, one level above this tree, so re-root it here.
fs.writeFileSync(
    path.join(outDir, "entry.mjs"),
    [
        "// Compute boots this file with its working directory at the artifact root,",
        "// one level above this tree. The server reads dist/ and db/ and writes its",
        "// data directory relative to the working directory, so re-root it here.",
        "process.chdir(import.meta.dirname);",
        'await import("./server/server.js");',
        "",
    ].join("\n")
);

console.log(`Built compute tree: ${sources.length} code files, dist/, db/, package.json`);
