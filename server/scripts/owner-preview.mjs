import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { buildApp } from "../dist/src/app.js";
import { runMigrations } from "../dist/src/db/migrate.js";
import pg from "pg";

const actor = "usr_previewowner";
const cookieName = "__Host-axis-owner";
const sessionSeconds = 60 * 60 * 24;
const password = process.env.AXIS_PREVIEW_PASSWORD;
const databasePassword = process.env.AXIS_DB_PASSWORD;
const port = Number(process.env.PORT ?? "10000");

if (!password || password.length < 24) throw new Error("Set AXIS_PREVIEW_PASSWORD to a random password of at least 24 characters");
if (!databasePassword) throw new Error("Set AXIS_DB_PASSWORD to the preview database");
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid preview port");

const digest = (value) => createHash("sha256").update(value).digest();
const equal = (left, right) => timingSafeEqual(digest(left), digest(right));
const signature = (expires) => createHmac("sha256", password).update(`Axis private preview:${expires}`).digest("base64url");

function signedIn(request) {
  const session = request.headers.cookie?.split(";").map((part) => part.trim())
    .find((part) => part.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1);
  const [expires, mac] = session?.split(".") ?? [];
  return /^\d{10}$/.test(expires ?? "") && !!mac && Number(expires) > Date.now() / 1000 &&
    equal(session, `${expires}.${signature(expires)}`);
}

function signInPage(invalid = false) {
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Axis private preview</title>
<style>
  body { margin: 0; padding: 24px; min-height: calc(100vh - 48px); display: grid; place-items: center;
         background: #ecebe6; color: #1b1c1e; font: 16px/1.5 system-ui, sans-serif; }
  main { width: min(100%, 360px); }
  h1 { font-size: 27px; }
  label { display: block; margin-bottom: 6px; }
  input, button { box-sizing: border-box; min-height: 44px; border-radius: 5px; font: inherit; }
  input { width: 100%; padding: 8px 12px; border: 1px solid #62656a; background: #fcfcfa; color: inherit; }
  button { margin-top: 12px; padding: 8px 18px; border: 1px solid #1b1c1e; background: #1b1c1e; color: #fcfcfa; }
</style>
<main>
  <h1>Axis</h1>
  <p>Private writing workspace</p>
  <form action="/sign-in" method="post">
    <label for="password">Preview password</label>
    <input id="password" name="password" type="password" autocomplete="current-password" required>
    ${invalid ? '<p role="alert">That password did not match.</p>' : ""}
    <button type="submit">Open AXIS</button>
  </form>
</main>
</html>`;
}

function send(response, status, type, body) {
  response.writeHead(status, { "Content-Type": type });
  response.end(body);
}

async function signIn(request, response) {
  if (request.headers["content-type"]?.split(";", 1)[0] !== "application/x-www-form-urlencoded") {
    send(response, 415, "text/plain; charset=utf-8", "Use the preview sign-in form.");
    return;
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > 2048) {
      send(response, 413, "text/plain; charset=utf-8", "Sign-in request is too large.");
      request.resume();
      return;
    }
    chunks.push(chunk);
  }
  const supplied = new URLSearchParams(Buffer.concat(chunks).toString("utf8")).get("password");
  if (!equal(supplied ?? "", password)) {
    send(response, 401, "text/html; charset=utf-8", signInPage(true));
    return;
  }
  const expires = Math.floor(Date.now() / 1000) + sessionSeconds;
  response.writeHead(303, {
    Location: "/",
    "Set-Cookie": `${cookieName}=${expires}.${signature(expires)}; Path=/; Max-Age=${sessionSeconds}; Secure; HttpOnly; SameSite=Lax`,
  });
  response.end();
}

async function connect() {
  const ref = process.env.AXIS_DB_REF;
  if (!/^[a-z]{20}$/.test(ref || "")) throw new Error("Missing project reference");
  for (const host of ["aws-1-eu-central-1.pooler.supabase.com","aws-0-eu-central-1.pooler.supabase.com","db."+ref+".supabase.co"]) {
    const pool = new pg.Pool({host, port:5432, user:host.startsWith("db.") ? "axis_preview" : "axis_preview."+ref,
      database:"postgres", password:databasePassword, max:3, connectionTimeoutMillis:8000, ssl:{rejectUnauthorized:true}});
    pool.on("error", e=>console.error("Pool unavailable", e.code));
    try {
      const {rows:[r]}=await pool.query("select current_user as actor,current_schema() as scope");
      if (r.actor!=="axis_preview" || r.scope!=="axis_preview") throw new Error("Unexpected scope");
      console.log("Private preview database ready",host.split(".")[0]);
      return pool;
    } catch (e) {console.error("Connection failed",host.split(".")[0],e.code || "scope",e.message?.includes("Tenant") ? "tenant" : "");await pool.end();}
  }
  throw new Error("Preview database unavailable");
}
const pool = await connect();
const app = buildApp({ pool });
const web = createServer({ headersTimeout: 10000, requestTimeout: 30000 });
try {
  const clientDist = new URL("../../client/dist/", import.meta.url);
  const index = await readFile(new URL("index.html", clientDist));
  const assets = new Map();
  const assetDir = new URL("assets/", clientDist);
  for (const name of await readdir(assetDir)) {
    const type = name.endsWith(".js") ? "text/javascript" : name.endsWith(".css") ? "text/css" : null;
    if (type) assets.set(`/assets/${name}`, { type: `${type}; charset=utf-8`, body: await readFile(new URL(name, assetDir)) });
  }

  await runMigrations(pool, fileURLToPath(new URL("../db/migrations/", import.meta.url)));
  const probe = await app.inject({method:"GET",url:"/series",headers:{"x-axis-user":actor}});
  if (probe.statusCode!==200) throw new Error("Workspace read failed");
  console.log("Workspace read passed");
  await app.ready();

  web.on("request", (request, response) => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("X-Frame-Options", "DENY");
    response.setHeader("X-Robots-Tag", "noindex, nofollow");
    const [path] = request.url?.split("?") ?? [];

    if (request.method === "GET" && path === "/health") {
      send(response, 200, "text/plain; charset=utf-8", "ready");
      return;
    }
    if (!["GET","HEAD"].includes(request.method) && (request.headers.origin !== "https://"+process.env.RENDER_EXTERNAL_HOSTNAME || request.headers["sec-fetch-site"] === "cross-site")) {
      send(response,403,"text/plain","Use the preview site.");
      return;
    }
    if (request.method === "POST" && path === "/sign-in") {
      void signIn(request, response).catch(() => {
        if (!response.headersSent) send(response, 400, "text/plain; charset=utf-8", "Invalid sign-in request.");
      });
      return;
    }
    if (!signedIn(request)) {
      if (request.method === "GET" && path === "/") {
        send(response, 200, "text/html; charset=utf-8", signInPage());
      } else {
        send(response, 401, "text/plain; charset=utf-8", "Sign in to the AXIS preview first.");
      }
      return;
    }
    if (path?.startsWith("/api/")) {
      request.url = request.url.slice(4);
      request.headers["x-axis-user"] = actor;
      delete request.headers.cookie;
      delete request.headers.authorization;
      app.routing(request, response);
      return;
    }
    const asset = assets.get(path);
    if (request.method === "GET" && (path === "/" || asset)) {
      send(response, 200, asset?.type ?? "text/html; charset=utf-8", asset?.body ?? index);
    } else {
      send(response, 404, "text/plain; charset=utf-8", "Page not found.");
    }
  });

  await new Promise((resolve, reject) => {
    web.once("error", reject);
    web.listen(port, "0.0.0.0", () => {
      web.off("error", reject);
      resolve();
    });
  });
  console.log("Axis private preview is ready");

  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    await new Promise((resolve) => web.close(resolve));
    await app.close();
    await pool.end();
  };
  const onSignal = () => {
    void stop().catch(() => { process.exitCode = 1; });
  };
  process.on("SIGTERM", onSignal);
  process.on("SIGINT", onSignal);
} catch (error) {
  await app.close();
  await pool.end();
  console.error("Preview startup failed",error.code || error.name, error.routine || "");
  process.exitCode=1;
}
