const moduleUrl = import.meta.url;

import { readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { fileURLToPath, pathToFileURL } from "node:url";
import { withHistory } from "./history.mjs";
import { preview, runCollector } from "./progressive.mjs";

const dir = fileURLToPath(new URL(".", moduleUrl));
const root = new URL("../../", moduleUrl);
const read = (name) => readFile(new URL(name, root), "utf8");
const fetchGitHub = (notify) => runCollector(dir, notify);
async function load() {
	let raw;
	try {
		raw = await read("tmp/workbench/data.json");
	} catch (e) {
		if (e.code !== "ENOENT") throw e;
		raw = await read("public/data/workbench.json");
	}
	return withHistory(JSON.parse(raw));
}
export async function standalone(data) {
	let html = await read("dist/index.html");
	const js = html.match(
		/<script [^>]*src="\/(assets\/[^"/]+\.js)"[^>]*><\/script>/,
	);
	const css = html.match(/<link [^>]*href="\/(assets\/[^"/]+\.css)"[^>]*>/);
	if (!js || !css) throw Error("Build the dashboard first");
	const script = (await read(`dist/${js[1]}`)).replaceAll(
		/<\/script/gi,
		"<\\/script",
	);
	const style = await read(`dist/${css[1]}`);
	const snapshot = JSON.stringify(data).replaceAll("<", "\\u003c");
	html = html
		.replace(js[0], "")
		.replace(css[0], () => `<style>${style}</style>`)
		.replace(/<link rel="icon"[^>]*>/, "");
	return html.replace(
		"</body>",
		() =>
			`<script type="application/json" id="offline-data">${snapshot}</script><script type="module">${script}</script></body>`,
	);
}
export function cache(collect = fetchGitHub, get = load) {
	let current = null,
		lastAttempt = -Infinity,
		failed = false,
		latest = null;
	const clients = new Set();
	function publish(event) {
		latest = event;
		for (const send of clients) send(event);
	}
	return async function data(force = false, cached = false, stream = null) {
		let old;
		try {
			old = await get();
		} catch {}
		const stale = !old || Date.now() - Date.parse(old.updatedAt) >= 900000;
		if (cached && old) return { ...old, stale };
		if (!force && !stale && (!stream || !current)) return old;
		if (stream && old && !force)
			stream({ type: "cached", data: { ...old, stale: true } });
		if (stream) {
			clients.add(stream);
			if (latest) stream(latest);
		}
		try {
			if (!current && Date.now() - lastAttempt >= 30000) {
				lastAttempt = Date.now();
				current = Promise.resolve()
					.then(() =>
						collect((part) => {
							if (clients.size)
								publish({ type: "partial", data: preview(part, old) });
						}),
					)
					.then(get)
					.then((next) => {
						failed = false;
						return next;
					})
					.catch(() => {
						failed = true;
						console.error(
							"GitHub sync failed. Check gh auth status or run python3 collect.py for details.",
						);
					})
					.finally(() => {
						current = null;
						latest = null;
					});
			}
			const fresh = await current;
			if (fresh) return fresh;
			if (old && !failed) return old;
			if (old && !force && !stream)
				return {
					...old,
					notes: [
						"GitHub refresh failed. Showing saved data from " +
							old.updatedAt +
							".",
						...old.notes,
					],
				};
			throw Error(
				"GitHub refresh failed. Check gh auth status and retry in 30 seconds.",
			);
		} finally {
			if (stream) clients.delete(stream);
		}
	};
}
export function server(data = cache()) {
	return createServer(async (req, res) => {
		const host = req.headers.host;
		function send(status, body = "", type = "application/json") {
			res.writeHead(status, {
				"Content-Type": `${type}; charset=utf-8`,
				"Cache-Control": "no-store",
				"X-Content-Type-Options": "nosniff",
				"Referrer-Policy": "no-referrer",
				"Cross-Origin-Resource-Policy": "same-origin",
				"Content-Security-Policy":
					"default-src 'none'; style-src 'self' 'unsafe-inline'; script-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
			});
			res.end(typeof body === "string" ? body : JSON.stringify(body));
		}
		if (
			!["localhost", "127.0.0.1"].some(
				(n) => host === `${n}:${req.socket.localPort}`,
			)
		)
			return send(403);
		const path = req.url.split("?")[0];
		const force = req.method === "POST" && path === "/refresh";
		if (
			force &&
			(req.headers.origin !== `http://${host}` ||
				Number(req.headers["content-length"] || 0) !== 0 ||
				req.headers["transfer-encoding"])
		)
			return send(403);
		try {
			if (force || (req.method === "GET" && path === "/data/workbench.json")) {
				if (req.url === `${path}?stream=1`) {
					res.writeHead(200, {
						"Content-Type": "application/x-ndjson; charset=utf-8",
						"Cache-Control": "no-store, no-transform",
						"X-Content-Type-Options": "nosniff",
						"Cross-Origin-Resource-Policy": "same-origin",
					});
					res.flushHeaders();
					const write = (event) => {
						if (!res.destroyed && !res.writableEnded)
							res.write(`${JSON.stringify(event)}\n`);
					};
					try {
						const next = await data(force, false, write);
						write({ type: "complete", data: next });
					} catch {
						write({
							type: "error",
							error: "GitHub sync interrupted. Retry in 30 seconds.",
						});
					}
					return res.end();
				}

				return send(200, await data(force));
			}
			if (req.method !== "GET") return send(405);
			if (path === "/lando.html") {
				const html = await standalone(await load());
				res.setHeader(
					"Content-Disposition",
					'attachment; filename="lando-workbench.html"',
				);
				return send(200, html, "text/html");
			}
			if (/^\/assets\/[a-zA-Z0-9_-]+\.(js|css)$/.test(path))
				return send(
					200,
					await read(`dist${path}`),
					path.endsWith(".js") ? "text/javascript" : "text/css",
				);
			if (path === "/favicon.ico") return send(204);
			if (/^\/(?:[a-zA-Z0-9_%.-]+\/?)*$/.test(path) && !path.includes("."))
				return send(200, await read("dist/index.html"), "text/html");
			return send(404);
		} catch {
			return send(503, {
				error:
					"Could not load the dashboard. Check the build and GitHub connection.",
			});
		}
	});
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === moduleUrl) {
	if (process.argv[2] === "export")
		await writeFile(
			process.argv[3] || "lando-workbench.html",
			await standalone(await load()),
		);
	else
		server().listen(4178, "127.0.0.1", () =>
			console.log("http://localhost:4178/"),
		);
}
