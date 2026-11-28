// @ts-check
import node from "@prisma/composer/node";
import { compute } from "@prisma/composer-prisma-cloud";

export default compute({
    name: "app",
    deps: {},
    build: node({
        module: import.meta.url,
        dir: "./compute",
        entry: "entry.mjs",
        dependencies: "external",
    }),
});
