// Run with: node --test hrms/public/js/egen/egen_integration.test.mjs
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { EGEN_MODULE_NAME, HOST_ORIGINS_URL, startEgenIntegration } from "./egen_integration.js";

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function makeEgen(overrides = {}) {
	const calls = { bindHistory: 0, stop: 0, close: 0 };
	const egen = {
		connected: true,
		has: () => true,
		close: () => {
			calls.close += 1;
		},
		navigation: {
			bindHistory: async () => {
				calls.bindHistory += 1;
				return () => {
					calls.stop += 1;
				};
			},
		},
		...overrides,
	};
	return { egen, calls };
}

const origins = async () => ({ hostOrigins: ["https://core.example.org"] });

describe("startEgenIntegration", () => {
	it("does nothing outside an iframe", async () => {
		let connected = 0;
		startEgenIntegration({ connect: async () => connected++, embedded: false, fetchJson: origins });
		await flush();
		assert.equal(connected, 0);
	});

	it("does not connect when no host origin is published, or when the file cannot be read", async () => {
		let connected = 0;
		const connect = async () => connected++;
		startEgenIntegration({ connect, embedded: true, fetchJson: async () => ({ hostOrigins: [] }) });
		startEgenIntegration({ connect, embedded: true, fetchJson: async () => null });
		startEgenIntegration({
			connect,
			embedded: true,
			fetchJson: async () => {
				throw new Error("offline");
			},
		});
		await flush();
		assert.equal(connected, 0);
	});

	it("asks for navigation only, with the published origins and nothing else", async () => {
		const { egen } = makeEgen();
		let received;
		let url;
		startEgenIntegration({
			connect: async (options) => ((received = options), egen),
			embedded: true,
			fetchJson: async (u) => ((url = u), { hostOrigins: ["https://core.example.org", 42, null] }),
		});
		await flush();
		assert.equal(url, HOST_ORIGINS_URL);
		assert.deepEqual(received, {
			moduleName: EGEN_MODULE_NAME,
			hostOrigins: ["https://core.example.org"],
			capabilities: ["navigation"],
		});
	});

	it("binds the History adapter, and undoes everything on stop", async () => {
		const { egen, calls } = makeEgen();
		const stop = startEgenIntegration({ connect: async () => egen, embedded: true, fetchJson: origins });
		await flush();
		assert.equal(calls.bindHistory, 1);
		stop();
		assert.equal(calls.stop, 1);
		assert.equal(calls.close, 1);
	});

	it("does not bind when the Core refuses navigation or the handshake fails", async () => {
		const refused = makeEgen({ has: () => false });
		startEgenIntegration({ connect: async () => refused.egen, embedded: true, fetchJson: origins });
		const notConnected = makeEgen({ connected: false });
		startEgenIntegration({ connect: async () => notConnected.egen, embedded: true, fetchJson: origins });
		startEgenIntegration({
			connect: async () => {
				throw new Error("handshake");
			},
			embedded: true,
			fetchJson: origins,
		});
		await flush();
		assert.equal(refused.calls.bindHistory, 0);
		assert.equal(notConnected.calls.bindHistory, 0);
	});

	it("closes a connection that finished after the integration was stopped", async () => {
		const { egen, calls } = makeEgen();
		let release;
		const gate = new Promise((resolve) => (release = resolve));
		const stop = startEgenIntegration({
			connect: async () => (await gate, egen),
			embedded: true,
			fetchJson: origins,
		});
		await flush();
		stop();
		release();
		await flush();
		assert.equal(calls.close, 1);
		assert.equal(calls.bindHistory, 0);
	});

	it("treats an unreadable window.top as framed", async () => {
		const win = {
			self: {},
			get top() {
				throw new Error("cross-origin");
			},
		};
		const { egen, calls } = makeEgen();
		startEgenIntegration({ connect: async () => egen, win, fetchJson: origins });
		await flush();
		assert.equal(calls.bindHistory, 1);
	});
});
