import { handle } from "../lib/router.mjs";

export default async (req) => handle(req, process.env);
export const config = { path: "/api/*" };
