/* Where the editable content lives.
   Production: the GitHub repo (one commit per "Publish" -> the host redeploys).
   Local dev (LOCAL_CONTENT_DIR set by dev-server.mjs): the working folder. */

export const CONTENT_FILES = {
  site: "content/site.json",
  projects: "content/projects.json",
  shop: "content/shop.json",
  shipping: "content/shipping.json"
};
const UPLOAD_PREFIX = "assets/uploads/";

export function isUploadPath(p) {
  return typeof p === "string" && p.startsWith(UPLOAD_PREFIX) && !p.includes("..") &&
    /^[a-z0-9._\/-]+\.(jpg|jpeg|png|webp|gif)$/i.test(p);
}
function isMediaPath(p) {
  return typeof p === "string" && p.startsWith("assets/") && !p.includes("..") &&
    /\.(jpg|jpeg|png|webp|gif|svg)$/i.test(p);
}
const MIME = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif", svg: "image/svg+xml" };
function mimeOf(p) { return MIME[p.split(".").pop().toLowerCase()] || "application/octet-stream"; }

export function getStorage(env) {
  if (env.LOCAL_CONTENT_DIR) return localStorage_(env);
  if (env.GITHUB_TOKEN) return githubStorage(env);
  return null;
}

/* ---------------- GitHub ---------------- */
function githubStorage(env) {
  const repo = env.GITHUB_REPO || "kgomasa2/loriashvili";
  const branch = env.GITHUB_BRANCH || "master";
  const base = `https://api.github.com/repos/${repo}`;

  async function gh(method, path, body, accept) {
    const res = await fetch(base + path, {
      method,
      headers: {
        Authorization: "Bearer " + env.GITHUB_TOKEN,
        Accept: accept || "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "site-admin",
        ...(body ? { "Content-Type": "application/json" } : {})
      },
      body: body ? JSON.stringify(body) : undefined
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      const err = new Error(`GitHub ${method} ${path} -> ${res.status} ${text.slice(0, 200)}`);
      err.status = res.status;
      throw err;
    }
    return res;
  }
  const encPath = (p) => p.split("/").map(encodeURIComponent).join("/");

  return {
    kind: "github",
    async readText(path) {
      try {
        const res = await gh("GET", `/contents/${encPath(path)}?ref=${encodeURIComponent(branch)}`, null, "application/vnd.github.raw+json");
        return await res.text();
      } catch (e) { if (e.status === 404) return null; throw e; }
    },
    async readMedia(path) {
      if (!isMediaPath(path)) return null;
      try {
        const res = await gh("GET", `/contents/${encPath(path)}?ref=${encodeURIComponent(branch)}`, null, "application/vnd.github.raw+json");
        return { body: await res.arrayBuffer(), type: mimeOf(path) };
      } catch (e) { if (e.status === 404) return null; throw e; }
    },
    /* stage an image as a git blob; it joins the tree on the next publish */
    async upload(path, base64) {
      const res = await gh("POST", "/git/blobs", { content: base64, encoding: "base64" });
      return { path, sha: (await res.json()).sha };
    },
    /* files: { path: text }, uploads: [{ path, sha }] -> ONE commit */
    async publish(files, uploads, message) {
      const ref = await (await gh("GET", `/git/ref/heads/${encodeURIComponent(branch)}`)).json();
      const head = ref.object.sha;
      const commit = await (await gh("GET", `/git/commits/${head}`)).json();
      const tree = [];
      for (const p of Object.keys(files)) tree.push({ path: p, mode: "100644", type: "blob", content: files[p] });
      for (const u of uploads || []) tree.push({ path: u.path, mode: "100644", type: "blob", sha: u.sha });
      const newTree = await (await gh("POST", "/git/trees", { base_tree: commit.tree.sha, tree })).json();
      if (newTree.sha === commit.tree.sha) return { commit: head, unchanged: true };
      const newCommit = await (await gh("POST", "/git/commits", { message, tree: newTree.sha, parents: [head] })).json();
      await gh("PATCH", `/git/refs/heads/${encodeURIComponent(branch)}`, { sha: newCommit.sha });
      return { commit: newCommit.sha };
    }
  };
}

/* ---------------- local folder (dev) ---------------- */
function localStorage_(env) {
  const root = env.LOCAL_CONTENT_DIR;
  const mods = Promise.all([import("node:fs/promises"), import("node:path")]);
  async function full(p) {
    const [, path] = await mods;
    const abs = path.resolve(root, p);
    if (!abs.startsWith(path.resolve(root) + path.sep)) throw new Error("bad path");
    return abs;
  }
  return {
    kind: "local",
    async readText(p) {
      const [fs] = await mods;
      try { return await fs.readFile(await full(p), "utf8"); } catch (e) { return null; }
    },
    async readMedia(p) {
      if (!isMediaPath(p)) return null;
      const [fs] = await mods;
      try { const b = await fs.readFile(await full(p)); return { body: b, type: mimeOf(p) }; } catch (e) { return null; }
    },
    async upload(p, base64) {
      const [fs, path] = await mods;
      const abs = await full(p);
      await fs.mkdir(path.dirname(abs), { recursive: true });
      await fs.writeFile(abs, Buffer.from(base64, "base64"));
      return { path: p, sha: "local" };
    },
    async publish(files) {
      const [fs] = await mods;
      for (const p of Object.keys(files)) await fs.writeFile(await full(p), files[p]);
      return { commit: "local" };
    }
  };
}
