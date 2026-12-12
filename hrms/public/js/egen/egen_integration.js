// Links the Frappe desk (and its login page) to the EGEN Core when it runs inside the Core's iframe.
// Outside an iframe it does nothing, so a standalone Frappe HR is unchanged.
//
// Navigation only: the Core's address bar and the desk's show the same page, in both directions. The desk's router
// (frappe.router) works on the History API (pushState / replaceState / popstate), which is what the SDK's history
// adapter drives. Language, theme and notifications stay Frappe's own (user settings on the server), and identity
// does not go through the Core: users sign in to Frappe (LDAP or Keycloak, see deploy/egen/README.md).

/** Stable identity of the app for the EGEN Core: operator approvals and the SDK client name are keyed on it. */
export const EGEN_MODULE_NAME = "@civitas/esm-hrms-app";

/** What the app asks of the Core. The operator approves a ceiling; a refusal is handled without error. */
const CAPABILITIES = ["navigation"];

/** Where the edge publishes the Shell origins allowed to embed the app (EGEN_FRAME_ANCESTORS). */
export const HOST_ORIGINS_URL = "/egen-host-origins.json";

function isEmbedded(win) {
	try {
		return win.self !== win.top;
	} catch (e) {
		// A cross-origin parent can make `window.top` unreadable: we are framed.
		return true;
	}
}

async function defaultFetchJson(url) {
	const response = await fetch(url, { cache: "no-store", credentials: "same-origin" });
	if (!response.ok) return null;
	return await response.json();
}

async function loadHostOrigins(fetchJson) {
	try {
		const body = await fetchJson(HOST_ORIGINS_URL);
		return Array.isArray(body && body.hostOrigins)
			? body.hostOrigins.filter((origin) => typeof origin === "string")
			: [];
	} catch (e) {
		return [];
	}
}

/**
 * Connects the app to the EGEN Core through the embed SDK (protocol v2). Returns a function that undoes everything.
 *
 * @param {object} deps
 * @param {Function} deps.connect              `connectToEgen` of @egen-civitas/esm-embed-client
 * @param {Window}   [deps.win]                the window (injectable for tests)
 * @param {boolean}  [deps.embedded]           override of the iframe detection (tests)
 * @param {Function} [deps.fetchJson]          JSON loader (tests)
 */
export function startEgenIntegration({ connect, win = globalThis.window, embedded = isEmbedded(win), fetchJson = defaultFetchJson }) {
	if (!embedded) return () => {};

	let cancelled = false;
	let stopNavigation;
	let close;

	(async () => {
		const hostOrigins = await loadHostOrigins(fetchJson);

		// Embedded without a published origin: there is no Core to talk to.
		if (cancelled || hostOrigins.length === 0) return;

		const egen = await connect({
			moduleName: EGEN_MODULE_NAME,
			hostOrigins,
			capabilities: [...CAPABILITIES],
		});
		if (cancelled) {
			egen.close();
			return;
		}
		close = () => egen.close();
		if (!egen.connected || !egen.has("navigation")) return;

		const stop = await egen.navigation.bindHistory();
		if (cancelled) {
			stop();
		} else {
			stopNavigation = stop;
		}
	})().catch(() => {
		// The Core is optional: a failed handshake leaves Frappe HR working on its own.
	});

	return () => {
		cancelled = true;
		if (stopNavigation) stopNavigation();
		if (close) close();
	};
}
