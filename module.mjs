// @ts-check
import { appRoot } from "@prisma/composer";
import service from "./server/service.mjs";

export default appRoot("maohi", ({ provision }) => {
    provision(service);
});
