import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "vitest";
import { preview } from "./progressive.mjs";
import { cache, server } from "./server.mjs";

const a = {
	name: "a",
	prs: 1,
	issues: 2,
	debt: { count: 4 },
	health: { releaseFailure: true },
	release: { tag: "v1" },
};
const before = {
	updatedAt: "2000-01-01T00:00:00Z",
	repos: [a, { name: "b" }],
	issues: [
		{ repo: "a", url: "x" },
		{ repo: "a", url: "y" },
	],
	pulls: [{ repo: "a", url: "z" }],
	notes: [],
};
const part = {
	stage: "activity",
	total: 2,
	repos: [{ name: "a", issues: 2, prs: 0, release: { tag: "v1" } }],
	issues: [{ repo: "a", url: "x", title: "new" }],
	pulls: [],
};
const after = { ...before, updatedAt: "2026-12-28T00:00:00Z" };
test("warm previews preserve cached tails, refresh visible items and drop fully closed lists", () => {
	const x = preview(part, before);
	assert.equal(x.repos.length, 2);
	assert.equal(x.repos[0].debt.count, 4);
	assert.equal(x.issues.length, 2);
	assert.equal(x.issues[0].title, "new");
	assert.equal(x.pulls.length, 0);
	assert(!before.issues[0].title);
	const y = preview({ ...part, stage: "releases", total: 1 }, before);
	assert.equal(y.repos.length, 1);
	assert.equal(y.issues.length, 1);
	assert(y.partial.activityDone);
});
test("cold preview is explicitly partial, malformed data rejected", () => {
	const x = preview(part);
	assert.equal(x.partial.baseline, null);
	assert.equal(x.partial.checked, 1);
	assert.equal(x.repos.length, 1);
	assert.throws(() => preview({ ...part, total: 0 }));
});
async function run(t, collector, initial = before) {
	let snapshot = initial,
		calls = 0;
	const data = cache(
		async (send) => {
			calls++;
			await collector(send);
			snapshot = after;
		},
		async () => snapshot,
	);
	const app = server(data);
	app.listen(0, "127.0.0.1");
	await once(app, "listening");
	t.onTestFinished(() => {
		app.closeAllConnections();
		app.close();
	});
	const base = `http://127.0.0.1:${app.address().port}`;
	async function open(force = false) {
		const res = await fetch(
			base + (force ? "/refresh" : "/data/workbench.json") + "?stream=1",
			force ? { method: "POST", headers: { Origin: base } } : {},
		);
		assert.match(res.headers.get("Content-Type"), /ndjson/);
		const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
		let pending = "";
		return async () => {
			while (!pending.includes("\n")) {
				const { done, value } = await reader.read();
				if (done) throw Error("ended early");
				pending += value;
			}
			const end = pending.indexOf("\n"),
				line = pending.slice(0, end);
			pending = pending.slice(end + 1);
			return JSON.parse(line);
		};
	}
	return { open, calls: () => calls };
}
test(
	"HTTP first batch arrives before upstream is done, a concurrent viewer shares and replays it",
	{ timeout: 5000 },
	async (t) => {
		const gate = Promise.withResolvers();
		t.onTestFinished(() => gate.resolve());
		const { open, calls } = await run(t, async (send) => {
			send(part);
			await gate.promise;
			send({ ...part, stage: "publication" });
		});
		const read = await open();
		assert.equal((await read()).type, "cached");
		assert.equal((await read()).type, "partial");
		const other = await open(true);
		assert.equal((await other()).data.partial.checked, 1);
		assert.equal(calls(), 1);
		gate.resolve();
		for (const take of [read, other]) {
			assert.equal((await take()).data.partial.stage, "publication");
			assert.deepEqual(await take(), { type: "complete", data: after });
		}
	},
);
test("failed collector never promotes a partial snapshot to complete", async (t) => {
	const { open } = await run(t, async (send) => {
		send(part);
		throw Error("unexpected");
	});
	const read = await open();
	assert.equal((await read()).type, "cached");
	assert.equal((await read()).type, "partial");
	assert.equal((await read()).type, "error");
});
test("cold browser receives usable rows before a full snapshot exists", async (t) => {
	const { open } = await run(t, async (send) => send(part), null);
	const read = await open();
	assert.equal((await read()).type, "partial");
	assert.equal((await read()).type, "complete");
});
