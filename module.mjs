// @ts-check
import { appRoot } from "@prisma/composer";
import service from "./service.mjs";

export default appRoot("maohi", ({ provision }) => {
    provision(service, { id: "app" });
});
