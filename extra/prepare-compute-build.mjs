/**
 * Assemble the build output Prisma Compute ships: the app runs from the build
 * output alone, so gather everything the server reads at run time — the server
 * sources, the database template and migrations, the built frontend, the push
 * examples and the installed production packages — into .compute-build/, the
 * directory the service declaration names as its build adapter's dir.
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, ".compute-build");

fs.rmSync(out, { recursive: true, force: true });

// Runtime files the server reads relative to the app root.
for (const dir of ["server", "src", "db", "dist", path.join("extra", "push-examples")]) {
    fs.cpSync(path.join(root, dir), path.join(out, dir), { recursive: true });
}
fs.copyFileSync(path.join(root, "package.json"), path.join(out, "package.json"));

// The installed production packages, copied with their node_modules-relative
// layout intact so the app resolves them exactly as it does in the repository.
// `npm ls` reports the tree's complaints on its own; only its package list is
// used here.
const listing = spawnSync("npm", ["ls", "--omit=dev", "--all", "--parseable"], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 1 << 28,
});
if (listing.error) throw listing.error;
let packages = 0;
for (const line of (listing.stdout ?? "").split("\n")) {
    const source = line.trim();
    if (!source) continue;
    const segments = source.split(path.sep);
    const nodeModules = segments.indexOf("node_modules");
    if (nodeModules === -1) continue; // The project root
    const destination = path.join(out, ...segments.slice(nodeModules));
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.cpSync(source, destination, { recursive: true });
    packages++;
}

console.log(`Assembled .compute-build with ${packages} production packages.`);

// npm writes some nested .bin shims as absolute symlinks; the packager refuses
// links that leave the build output, and executables are not needed to run the
// app, so drop every symlink whose target does not stay inside it.
let droppedLinks = 0;
const cleanLinks = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isSymbolicLink()) {
            const target = path.resolve(path.dirname(full), fs.readlinkSync(full));
            if (!target.startsWith(out + path.sep)) {
                fs.rmSync(full);
                droppedLinks++;
            }
        } else if (entry.isDirectory()) {
            cleanLinks(full);
        }
    }
};
cleanLinks(out);
console.log(`Dropped ${droppedLinks} symlink(s) pointing outside the build output.`);
