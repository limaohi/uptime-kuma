// The entry Prisma Compute boots. The compute runtime starts the artifact with
// the artifact root as the working directory, one level above the app's own
// files, so move to the app root (where db/, dist/ and data/ live) before the
// server starts. Running this file from the repository lands in the repository
// root, so local runs keep working unchanged.
import { chdir } from "node:process";
import { fileURLToPath } from "node:url";

chdir(fileURLToPath(new URL("../", import.meta.url)));

await import("./server.js");
