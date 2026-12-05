// Transport policy tests. Run via `bun run test` (builds first, then node --test).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import tls from "node:tls";
import { createMultiMailTools } from "../dist/index.js";
import {
  PQ_TLS_OPTIONS,
  assertAllowedUrl,
  isAllowedUrl,
  multimailFetch,
} from "../dist/tls.js";

// Self-signed loopback cert, generated per run so no key material is committed.
let key;
let cert;
before(() => {
  const dir = mkdtempSync(join(tmpdir(), "mm-tls-"));
  execFileSync(
    "openssl",
    [
      "req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256",
      "-nodes", "-keyout", join(dir, "key.pem"), "-out", join(dir, "cert.pem"),
      "-days", "1", "-subj", "/CN=127.0.0.1",
      "-addext", "subjectAltName=IP:127.0.0.1",
    ],
    { stdio: "ignore" },
  );
  key = readFileSync(join(dir, "key.pem"));
  cert = readFileSync(join(dir, "cert.pem"));
  rmSync(dir, { recursive: true, force: true });
});

const servers = [];
after(() => {
  for (const s of servers) s.close();
});

async function listen(server) {
  servers.push(server);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return server.address().port;
}

async function startHttps(serverTls) {
  const server = https.createServer({ key, cert, ...serverTls }, (_req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end('{"ok":true}');
  });
  return `https://127.0.0.1:${await listen(server)}/v1/ping`;
}

describe("TLS 1.3 + X25519MLKEM768 key exchange", () => {
  test("negotiates X25519MLKEM768 with a PQ-capable TLS 1.3 server", async () => {
    const url = new URL(await startHttps({ ecdhCurve: "X25519MLKEM768:X25519" }));
    const { protocol, group } = await new Promise((resolve, reject) => {
      const s = tls.connect(
        { host: url.hostname, port: Number(url.port), ca: cert, ...PQ_TLS_OPTIONS },
        () => {
          resolve({ protocol: s.getProtocol(), group: s.getEphemeralKeyInfo().name });
          s.end();
        },
      );
      s.on("error", reject);
    });
    assert.equal(protocol, "TLSv1.3");
    // Node 24.7.0 (OpenSSL 3.5.2) returns {} from getEphemeralKeyInfo() for the
    // hybrid group; newer releases name it. The next test proves the group on both.
    if (group !== undefined) assert.equal(group, "X25519MLKEM768");

    const res = await multimailFetch(url, {}, { ca: cert });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true });
  });

  test("completes a request against a server that offers only X25519MLKEM768", async () => {
    const url = await startHttps({ minVersion: "TLSv1.3", ecdhCurve: "X25519MLKEM768" });
    const res = await multimailFetch(url, {}, { ca: cert });
    assert.equal(res.status, 200);
  });

  test("rejects a TLS 1.2-only server", async () => {
    const url = await startHttps({ maxVersion: "TLSv1.2" });
    await assert.rejects(multimailFetch(url, {}, { ca: cert }), { code: "EPROTO" });
  });

  for (const curve of ["X25519", "P-256", "P-384"]) {
    test(`rejects a classical-only ${curve} server`, async () => {
      const url = await startHttps({ minVersion: "TLSv1.3", ecdhCurve: curve });
      await assert.rejects(multimailFetch(url, {}, { ca: cert }), { code: "EPROTO" });
    });
  }

  test("still verifies the server certificate", async () => {
    const url = await startHttps({});
    await assert.rejects(multimailFetch(url), /self[- ]signed|certificate/i);
  });
});

describe("URL policy", () => {
  test("accepts https and loopback http only", () => {
    for (const ok of [
      "https://api.multimail.dev",
      "http://localhost:8787",
      "http://127.0.0.1:3000/x",
      "http://[::1]:3000",
    ]) {
      assert.equal(isAllowedUrl(ok), true, ok);
    }
    for (const bad of [
      "http://api.multimail.dev",
      "http://10.0.0.5",
      "http://127.0.0.1.evil.com",
      "http://localhost.evil.com",
      "ftp://api.multimail.dev",
      "not a url",
    ]) {
      assert.equal(isAllowedUrl(bad), false, bad);
    }
    assert.throws(
      () => assertAllowedUrl("http://api.multimail.dev", "baseUrl"),
      /baseUrl must use https/,
    );
  });

  test("multimailFetch refuses non-loopback http before connecting", async () => {
    await assert.rejects(multimailFetch("http://example.com/"), /must use https/);
  });

  test("does not follow redirects", async () => {
    let followed = false;
    const target = http.createServer((_req, res) => {
      followed = true;
      res.end();
    });
    const targetPort = await listen(target);
    const origin = http.createServer((_req, res) => {
      res.writeHead(302, { location: `http://127.0.0.1:${targetPort}/stolen` });
      res.end();
    });
    const res = await multimailFetch(`http://127.0.0.1:${await listen(origin)}/`);
    assert.equal(res.status, 302);
    assert.equal(followed, false);
  });
});

describe("createMultiMailTools", () => {
  test("refuses a non-loopback http baseUrl at instantiation", () => {
    assert.throws(
      () => createMultiMailTools("mm_live_test", { baseUrl: "http://api.multimail.dev" }),
      /baseUrl must use https/,
    );
  });

  test("accepts the default https baseUrl without connecting", () => {
    assert.equal(typeof createMultiMailTools("mm_live_test").listMailboxes.execute, "function");
  });

  test("routes tool calls through the transport to a loopback http baseUrl", async () => {
    let seen;
    const server = http.createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        seen = { method: req.method, url: req.url, auth: req.headers.authorization, body };
        res.writeHead(201, { "content-type": "application/json" });
        res.end('{"id":"msg_1"}');
      });
    });
    const port = await listen(server);
    const tools = createMultiMailTools("mm_live_test", { baseUrl: `http://127.0.0.1:${port}/` });
    const out = await tools.sendEmail.execute({
      mailboxId: "mbx_1",
      to: ["a@example.com"],
      subject: "hi",
      markdown: "hello",
    });
    assert.deepEqual(out, { id: "msg_1" });
    assert.equal(seen.method, "POST");
    assert.equal(seen.url, "/v1/mailboxes/mbx_1/send");
    assert.equal(seen.auth, "Bearer mm_live_test");
    assert.deepEqual(JSON.parse(seen.body), { to: ["a@example.com"], subject: "hi", markdown: "hello" });
  });

  test("surfaces API error messages", async () => {
    const server = http.createServer((_req, res) => {
      res.writeHead(403, { "content-type": "application/json" });
      res.end('{"error":"forbidden"}');
    });
    const port = await listen(server);
    const tools = createMultiMailTools("mm_live_test", { baseUrl: `http://localhost:${port}` });
    await assert.rejects(tools.listMailboxes.execute({}), /forbidden/);
  });
});
