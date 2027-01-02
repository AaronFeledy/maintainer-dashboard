import assert from "node:assert/strict";
import { test } from "vitest";
import { changes, openHistory } from "./history.mjs";

const snap = (d, ci = "SUCCESS") => ({
	updatedAt: `2026-12-${d}T01:00:00Z`,
	repos: [{ name: "php", ci }],
	issues: [],
	pulls: [],
});
const item = {
	repo: "php",
	url: "https://github.com/lando/php/issues/2",
	number: 2,
	title: "report",
	createdAt: "2026-12-12T00:00:00Z",
};
test("history deduplicates, does not invent a baseline and sorts correctly", () => {
	const h = openHistory(":memory:");
	try {
		const a = snap(11),
			b = snap(12, "FAILURE");
		h.add(a);
		h.add(a);
		assert.deepEqual(h.summary(a).periods, []);
		b.issues.push(item);
		h.add(b);
		const s = h.summary(b);
		assert.equal(s.count, 2);
		assert.equal(s.periods[0].issues, 1);
		assert.equal(s.periods[0].failed, 1);
		assert.equal(s.periods[0].events.length, 2);
		assert.equal(h.summary(a).count, 1);
	} finally {
		h.close();
	}
});
test("unavailable checks and removed repos are not reported as recovered or closed", () => {
	const a = snap(11, "FAILURE"),
		b = snap(12, "UNKNOWN");
	a.issues.push(item);
	assert.equal(changes(a, b).recovered, 0);
	assert.equal(changes(a, b).departedIssues, 1);
	b.repos = [];
	assert.equal(changes(a, b).departedIssues, 0);
	assert.equal(changes(a, b).removed, 1);
});
test("only real transitions are counted", () => {
	const a = snap(11, "FAILURE"),
		b = snap(12);
	b.repos[0].release = { tag: "v1.2.3" };
	assert.equal(changes(a, b).recovered, 1);
	assert.equal(changes(a, b).releases, 1);
	assert.equal(changes(b, b).total, 0);
});
