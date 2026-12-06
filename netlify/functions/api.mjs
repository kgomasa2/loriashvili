/* Netlify adapter: every /api/* request goes to the shared handler. */
import { handle } from "../../server/api.mjs";

export default async (request) => handle(request, process.env);

export const config = { path: "/api/*" };
