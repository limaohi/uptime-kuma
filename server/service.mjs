// The service declaration Prisma Compute boots this app from. The app's own
// code imports it (server.js reads its reserved port), so it must sit beside
// the server sources, which ship inside the build output.
import node from "@prisma/composer/node";
import { compute } from "@prisma/composer-prisma-cloud";

export default compute({
    name: "server",
    deps: {},
    build: node({
        module: import.meta.url,

        // The build script (extra/prepare-compute-build.mjs) assembles the
        // directory Compute ships: server sources, runtime files and the
        // installed production packages, with server/main.mjs as the entry.
        dir: "../.compute-build",
        entry: "server/main.mjs",
    }),
});
