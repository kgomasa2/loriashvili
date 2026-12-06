/* Vercel adapter: vercel.json sends every /api/* request here
   (as /api/index?__path=<rest>); the shared handler does the rest. */
import { handle } from "../server/api.mjs";

export default {
  async fetch(request) {
    const url = new URL(request.url);

    // the public address of the site, whatever host the function itself runs on
    const host = request.headers.get("x-forwarded-host") || request.headers.get("host");
    const proto = (request.headers.get("x-forwarded-proto") || "https").split(",")[0].trim();
    if (host) { url.host = host; url.protocol = proto + ":"; }

    // restore the path the browser asked for
    const rest = url.searchParams.get("__path");
    if (rest !== null) {
      url.searchParams.delete("__path");
      url.pathname = "/api/" + rest.replace(/^\/+/, "");
    }

    const init = { method: request.method, headers: request.headers };
    if (request.method !== "GET" && request.method !== "HEAD") init.body = await request.arrayBuffer();
    return handle(new Request(url, init), process.env);
  }
};
