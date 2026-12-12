// Run with: node --test deploy/egen/resources/egen-embed.test.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
let out;
let headers;

function run(env = {}) {
	return execFileSync("sh", [path.join(here, "egen-embed.sh")], {
		env: {
			PATH: process.env.PATH,
			EGEN_OUT_DIR: out,
			EGEN_HEADERS_SNIPPET: headers,
			EGEN_CONFIG_TEMPLATE: path.join(here, "egen-config.json.template"),
			...env,
		},
		encoding: "utf8",
	});
}

beforeEach(() => {
	const dir = mkdtempSync(path.join(tmpdir(), "egen-hrms-"));
	out = path.join(dir, "egen");
	headers = path.join(dir, "security_headers.conf");
});

describe("egen-embed.sh", () => {
	it("keeps X-Frame-Options and publishes nothing without EGEN_FRAME_ANCESTORS", () => {
		run({ EGEN_PUBLIC_URL: "https://rh.example.org" });
		const conf = readFileSync(headers, "utf8");
		assert.match(conf, /X-Frame-Options "SAMEORIGIN"/);
		assert.doesNotMatch(conf, /frame-ancestors/);
		assert.match(conf, /X-Content-Type-Options nosniff/);
		assert.equal(existsSync(path.join(out, "egen-host-origins.json")), false);
		assert.equal(existsSync(path.join(out, "egen-config.json")), false);
	});

	it("replaces X-Frame-Options by frame-ancestors, publishes origins and a well-formed declaration", () => {
		run({
			EGEN_FRAME_ANCESTORS: "https://core.example.org, http://localhost:8080",
			EGEN_PUBLIC_URL: "https://rh.example.org/",
			EGEN_APP_VERSION: "2.3.4",
		});
		const conf = readFileSync(headers, "utf8");
		assert.doesNotMatch(conf, /X-Frame-Options/);
		assert.match(
			conf,
			/add_header Content-Security-Policy "frame-ancestors 'self' https:\/\/core\.example\.org http:\/\/localhost:8080" always;/,
		);
		assert.match(conf, /Strict-Transport-Security/);
		assert.deepEqual(JSON.parse(readFileSync(path.join(out, "egen-host-origins.json"), "utf8")), {
			hostOrigins: ["https://core.example.org", "http://localhost:8080"],
		});
		const manifest = JSON.parse(readFileSync(path.join(out, "egen-config.json"), "utf8"));
		assert.equal(manifest.url, "https://rh.example.org");
		assert.equal(manifest.version, "2.3.4");
		assert.equal(manifest.route, "rh");
		assert.equal(manifest.name, "@civitas/esm-hrms-app");
		assert.deepEqual(manifest.capabilities, { navigation: {} });
	});

	it("ignores anything that is not an origin and stays closed when none is valid", () => {
		run({ EGEN_FRAME_ANCESTORS: "* http://evil.example.org https://ok.example.org/path https://a.example.org;x" });
		const conf = readFileSync(headers, "utf8");
		assert.match(conf, /X-Frame-Options "SAMEORIGIN"/);
		assert.doesNotMatch(conf, /frame-ancestors/);
		assert.equal(existsSync(path.join(out, "egen-host-origins.json")), false);
	});

	it("does not publish a declaration for a public URL that is not an origin", () => {
		run({ EGEN_FRAME_ANCESTORS: "https://core.example.org", EGEN_PUBLIC_URL: "http://rh.example.org" });
		assert.equal(existsSync(path.join(out, "egen-config.json")), false);
		assert.equal(existsSync(path.join(out, "egen-host-origins.json")), true);
	});

	it("accepts the platform domain over plain http, and only it (and localhost)", () => {
		run({
			EGEN_FRAME_ANCESTORS:
				"http://egen.com http://esm.egen.com http://rh.egen.com:8080 https://egen.com http://localhost:8081 http://[::1]:3000",
			EGEN_PUBLIC_URL: "http://rh.egen.com",
		});
		assert.deepEqual(JSON.parse(readFileSync(path.join(out, "egen-host-origins.json"), "utf8")).hostOrigins, [
			"http://egen.com",
			"http://esm.egen.com",
			"http://rh.egen.com:8080",
			"https://egen.com",
			"http://localhost:8081",
			"http://[::1]:3000",
		]);
		assert.equal(JSON.parse(readFileSync(path.join(out, "egen-config.json"), "utf8")).url, "http://rh.egen.com");
	});

	it("refuses look-alike hosts and anything but a bare origin", () => {
		run({
			EGEN_FRAME_ANCESTORS:
				"http://notegen.com http://xegen.com http://egen.com.evil.org http://evil.org/.egen.com http://a@rh.egen.com http://rh.egen.com/path http://evil.com",
		});
		assert.equal(existsSync(path.join(out, "egen-host-origins.json")), false);
		assert.doesNotMatch(readFileSync(headers, "utf8"), /frame-ancestors/);
	});

	it("takes the plain-http domains from EGEN_PLAIN_HTTP_DOMAINS", () => {
		run({ EGEN_FRAME_ANCESTORS: "http://egen.com http://core.example.org", EGEN_PLAIN_HTTP_DOMAINS: "example.org" });
		assert.deepEqual(JSON.parse(readFileSync(path.join(out, "egen-host-origins.json"), "utf8")).hostOrigins, [
			"http://core.example.org",
		]);
	});

	it("removes what a previous start published when embedding is switched off", () => {
		run({ EGEN_FRAME_ANCESTORS: "https://core.example.org", EGEN_PUBLIC_URL: "https://rh.example.org" });
		assert.equal(existsSync(path.join(out, "egen-host-origins.json")), true);
		run();
		assert.equal(existsSync(path.join(out, "egen-host-origins.json")), false);
		assert.equal(existsSync(path.join(out, "egen-config.json")), false);
		assert.match(readFileSync(headers, "utf8"), /X-Frame-Options/);
	});
});
