// HTTP/2 with TLS in front of a local production server, as Vercel serves the site:
//
//   ZONE=Asia/Tokyo node scripts/perf/proxy.mjs <listenPort> <upstreamPort>
//
// Why: `next start` speaks HTTP/1.1, where a browser opens at most six connections to the server,
// so pages load in a different order and pace than in production. With ZONE set, every request
// also carries the visitor's time zone header Vercel adds (x-vercel-ip-timezone); without it the
// server draws times in UTC and the browser redraws them in local time, a change production never
// has. The certificate is made once, self-signed, in .cert next to this file.
import http2 from "node:http2";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";

const [port, upstream] = process.argv.slice(2).map(Number);
if (!port || !upstream) throw new Error("usage: proxy.mjs <listenPort> <upstreamPort>");
const certDir = new URL("./.cert/", import.meta.url).pathname;
if (!existsSync(`${certDir}cert.pem`)) {
  mkdirSync(certDir, { recursive: true });
  execFileSync("openssl", [
    "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "3650", "-subj", "/CN=localhost",
    "-keyout", `${certDir}key.pem`, "-out", `${certDir}cert.pem`,
  ], { stdio: "ignore" });
}
const hop = new Set([
  "connection", "keep-alive", "transfer-encoding", "upgrade", "proxy-connection", "http2-settings",
]);
http2
  .createSecureServer({
    key: readFileSync(`${certDir}key.pem`),
    cert: readFileSync(`${certDir}cert.pem`),
  })
  .on("session", (session) => session.on("error", () => {}))
  .on("stream", async (stream, headers) => {
    stream.on("error", () => {});
    try {
      const h = {};
      for (const [k, v] of Object.entries(headers)) if (!k.startsWith(":") && !hop.has(k)) h[k] = v;
      if (process.env.ZONE) h["x-vercel-ip-timezone"] = process.env.ZONE;
      const method = headers[":method"];
      let body;
      if (method !== "GET" && method !== "HEAD") {
        const chunks = [];
        for await (const c of stream) chunks.push(c);
        body = Buffer.concat(chunks);
      }
      const url = `http://localhost:${upstream}${headers[":path"]}`;
      const init = { method, headers: h, body, redirect: "manual" };
      // A kept-alive connection the server has just closed fails the request before it is sent;
      // Vercel's edge would retry it, and a request without a body is safe to send again.
      const res = await fetch(url, init).catch((e) => {
        if (body) throw e;
        console.error(`retry ${headers[":path"]}: ${e.cause?.code ?? e.message}`);
        return fetch(url, init);
      });
      const out = { ":status": res.status };
      // fetch has already decoded the body, so its encoding and length no longer apply.
      res.headers.forEach((v, k) => {
        if (!hop.has(k) && k !== "content-encoding" && k !== "content-length") out[k] = v;
      });
      stream.respond(out);
      // Passed on as it arrives, so streamed pages stream through the proxy too.
      if (res.body)
        for await (const chunk of res.body) {
          if (stream.destroyed) break;
          stream.write(chunk);
        }
      if (!stream.destroyed) stream.end();
    } catch (e) {
      console.error(`502 ${headers[":path"]}: ${e.cause?.code ?? e.cause?.message ?? e.message}`);
      try {
        stream.respond({ ":status": 502 });
        stream.end(String(e));
      } catch {}
    }
  })
  .listen(port);
