import assert from "node:assert/strict";
import { test } from "vitest";
import * as A from "./attention.js";

const now = "2026-12-27T12:00:00Z";
const date = (d) => new Date(Date.parse(now) - d * 86400000).toISOString();
const repo = {
	name: "php",
	ci: "UNKNOWN",
	release: { tag: "v3", date: date(300) },
};
const item = {
	repo: "php",
	number: 1,
	author: "public",
	createdAt: date(1),
	updatedAt: date(1),
	lastContributor: date(1),
	maintainer: false,
	labels: [],
	url: "https://github.com/lando/php/issues/1",
};
const row = (r = {}, pulls = [], issues = [], opt = {}) =>
	A.rank({ repos: [{ ...repo, ...r }], pulls, issues, updatedAt: now }, opt)[0];
const debt = {
	status: "ok",
	tag: "v3",
	branch: "main",
	head: "abc",
	count: 3,
	fixes: 1,
	oldest: date(45),
	url: "https://github.com/lando/php/compare/v3...main",
};
test("old release or missing comparison alone does not imply debt", () => {
	assert.equal(row().score, 0);
	assert.equal(row({ debt: { status: "unknown", count: 99 } }).score, 0);
	assert.equal(row({ debt: { ...debt, count: 0 } }).score, 0);
});
test("older release debt > new code > documentation; fixes earn extra credit", () => {
	const score = (x) => row({ debt: { ...debt, ...x } }).score;
	assert(score({}) > score({ oldest: date(1) }));
	assert(score({ oldest: date(1) }) > score({ docs: 3, fixes: 0 }));
	assert(score({}) > score({ fixes: 0 }));
});
test("unanswered work beats responded and partial records; recent contributor reply wakes an old issue", () => {
	const scored = (x) => row({}, [], [{ ...item, ...x }]).score;
	assert(scored({}) > scored({ maintainer: true, lastMaintainer: now }));
	assert.equal(
		scored({ maintainer: null }),
		scored({ maintainer: true, lastMaintainer: now }),
	);
	const stale = { ...item, createdAt: date(250), lastContributor: date(250) };
	assert.equal(row({}, [], Array(580).fill(stale)).score, 0);
	assert(
		scored({
			...stale,
			maintainer: true,
			lastMaintainer: date(50),
			lastContributor: date(1),
			lastHuman: date(1),
		}) > 0,
	);
});
test("label-confirmed critical regression pins above a higher score, never inferred from title", () => {
	const issues = [
		{
			...item,
			title: "critical regression!",
			repo: "a",
			labels: ["priority: critical", "type: regression"],
		},
	];
	const results = A.rank({
		repos: [{ name: "a" }, { ...repo, debt, ci: "FAILURE" }],
		issues,
		pulls: [],
		updatedAt: now,
	});
	assert.equal(results[0].name, "a");
	assert(results[0].critical);
	assert(results[0].score < results[1].score);
	assert(!row({}, [], [{ ...item, title: "critical regression!" }]).critical);
});
test("automation, drafts and failed checks discounted; approval gains points", () => {
	const pr = { ...item, review: "REVIEW_REQUIRED", draft: false };
	const normal = row({}, [pr]).score;
	assert(
		normal > row({}, Array(100).fill({ ...pr, author: "dependabot" })).score,
	);
	assert(normal > row({}, [{ ...pr, draft: true }]).score);
	assert(normal > row({}, [{ ...pr, ci: "FAILURE" }]).score);
	assert(row({}, [{ ...pr, review: "APPROVED", ci: "SUCCESS" }]).score > 0);
});
test("counts respect since, scores do not depend on opening the page", () => {
	const before = row({}, [item], [item]);
	const after = row({}, [item], [item], { since: date(1) });
	assert.equal(before.newPRs + before.newIssues, 2);
	assert.equal(after.newPRs + after.newIssues, 0);
	assert.equal(before.score, after.score);
	assert.equal(before.fingerprint, after.fingerprint);
	assert.notEqual(
		before.fingerprint,
		row({}, [{ ...item, updatedAt: now }], [item]).fingerprint,
	);
	assert.equal(
		row().fingerprint,
		row({}, [{ ...item, bot: true }]).fingerprint,
	);
});
test("health distinguishes no evidence, failures, recurring failures and broken releases", () => {
	const unhealthy = row({ ci: "FAILURE" });
	assert.equal(unhealthy.score, 9);
	assert.equal(row({ health: { releaseFailure: true } }).score, 12);
	assert.equal(
		row({ health: { repeatFailure: true }, ci: "FAILURE" }).score,
		15,
	);
});
test("scores exactly equal components, caps sum to 100, evidence included for each nonzero category", () => {
	for (const weights of [
		{},
		{ release: 0, pr: 0, issue: 0, health: 0 },
		{ release: 7, pr: 7, issue: 7, health: 1 },
		{ release: 100, pr: 0, issue: 0, health: 0 },
	]) {
		const r = row({ debt, ci: "FAILURE" }, [item], [item], { weights });
		assert.equal(
			r.parts.reduce((s, x) => s + x.max, 0),
			100,
		);
		assert.equal(
			r.parts.reduce((s, x) => s + x.points, 0),
			r.score,
		);
		assert(
			r.parts.every(
				(x) =>
					x.points <= x.max && x.points >= 0 && (!x.points || x.reasons.length),
			),
		);
	}
});
test("maintenance-only batches earn less than an overdue product fix", () => {
	const batch = { ...debt, count: 20, fixes: 0, maintenance: 20 };
	assert(row({ debt: batch }).score < row({ debt }).score / 2);
	const fresh = { ...batch, maintenance: 19, oldestCode: date(1) };
	assert(
		row({ debt: fresh }).score <
			row({ debt: { ...fresh, oldestCode: date(45) } }).score,
	);
});
test("focused queue distinguishes low-value bot noise from new work and real failures", () => {
	assert(
		!row({}, [{ ...item, review: "REVIEW_REQUIRED", bot: true }]).actionable,
	);
	assert(row({}, [], [item]).actionable);
	assert(row({ ci: "FAILURE" }).actionable);
	assert(
		row({}, [{ ...item, review: "APPROVED", createdAt: date(99) }]).actionable,
	);
	assert(!row({}, [{ ...item, draft: true }]).actionable);
	assert(row({ debt }).actionable);
});
test("profiles are explicit, overrides are local, and unknown names fall back safely", () => {
	assert.deepEqual(A.profiles, {
		core: "Core",
		plugin: "Plugin",
		tooling: "Tooling",
		experimental: "Experimental",
		legacy: "Legacy",
		site: "Website",
		other: "Other",
	});
	for (const [name, id] of Object.entries({
		core: "core",
		lando: "core",
		php: "plugin",
		"setup-lando": "tooling",
		"v4-preview": "experimental",
		"legacy-metrics": "legacy",
		website: "site",
		"unknown-action": "other",
		constructor: "other",
	}))
		assert.equal(A.profileFor(name), id);
	const as = (id) => row({ debt }, [], [], { profiles: { php: id } });
	assert.equal(as("site").profile, "site");
	assert.equal(as("constructor").profile, "plugin");
	assert.equal(row().profile, "plugin");
	assert(as("tooling").score > as("experimental").score);
	assert(as("experimental").score > as("legacy").score);
	assert(as("legacy").score > as("site").score);
	assert.equal(as("site").score, 0);
	assert.equal(as("site").action.key, "none");
	assert(as("site").notes.some((n) => n.includes("Website")));
	assert.equal(as("legacy").action.key, "maintain");
	assert(!as("legacy").actionable);
	assert.equal(as("plugin").action.key, "release");
	assert.equal(as("plugin").action.url, debt.url);
	assert.match(
		as("plugin").action.detail,
		/3 unreleased commits on main since v3/,
	);
});
test("specific human follow-ups beat routine changes and do not imply merge readiness", () => {
	const approved = {
		...item,
		review: "APPROVED",
		ci: "SUCCESS",
		number: 23,
		url: "https://github.com/lando/php/pull/23",
	};
	const routine = { debt: { ...debt, count: 30, maintenance: 30, fixes: 0 } };
	assert.equal(row(routine).action.key, "maintain");
	assert(!row(routine).actionable);
	const approvedAction = row(routine, [approved], [item]).action;
	assert.equal(approvedAction.key, "review");
	assert.match(approvedAction.label, /approved PR #23/);
	assert.equal(approvedAction.url, approved.url);
	assert.equal(
		row({}, [{ ...approved, ci: "FAILURE" }]).action.key,
		"investigate",
	);
	const reply = row(routine, [{ ...approved, bot: true }], [item]);
	assert.equal(reply.action.key, "reply");
	assert.match(reply.action.label, /issue #1/);
	assert.equal(reply.action.url, item.url);
	assert.equal(
		row(
			{},
			[],
			[
				{
					...item,
					createdAt: date(500),
					maintainer: true,
					lastMaintainer: date(10),
				},
			],
		).action.key,
		"reply",
	);
	assert.equal(
		row({}, [{ ...item, review: "REVIEW_REQUIRED" }]).action.key,
		"review",
	);
});
test("irrelevant activity does not become a request for a reply or review", () => {
	for (const x of [
		{ draft: true, review: "REVIEW_REQUIRED" },
		{ authorMaintainer: true, review: "NONE" },
		{ review: "CHANGES_REQUESTED", maintainer: true, lastMaintainer: now },
		{
			review: "REVIEW_REQUIRED",
			createdAt: date(300),
			lastContributor: date(300),
		},
	]) {
		const r = row({}, [{ ...item, ...x }]);
		assert.equal(r.action.key, "none");
		assert.equal(r.score, 0);
		assert(!r.actionable);
	}
	for (const x of [
		{ authorMaintainer: true },
		{ maintainer: true, lastMaintainer: now },
		{ maintainer: null },
	])
		assert.equal(row({}, [], [{ ...item, ...x }]).action.key, "none");
	const automated = row({}, [
		{ ...item, author: "anu-agent", review: "REVIEW_REQUIRED" },
	]);
	assert.equal(automated.action.key, "maintain");
	assert(!automated.actionable);
});
const failure = {
	releaseFailure: true,
	reason: "Publish to NPM failed on release v3.0.0.",
	url: "https://github.com/lando/php/actions/runs/123",
};
test("workflow failures outrank routine work; publication is separate, version-specific evidence", () => {
	const failed = (status, version = "3.0.0") =>
		row({
			health: failure,
			publication: status
				? { name: "@lando/php", version, status, latest: "2.9.0" }
				: undefined,
		});
	const published = failed("published"),
		missing = failed("missing"),
		unknown = failed();
	assert(missing.score > unknown.score && unknown.score > published.score);
	assert.match(published.action.detail, /@lando\/php@3.0.0 is published/);
	assert.match(missing.action.detail, /not found.*2.9.0/);
	assert.match(unknown.action.detail, /publication unverified/);
	assert.match(
		failed("published", "2.9.0").action.detail,
		/publication unverified/,
	);
	assert.notEqual(published.fingerprint, missing.fingerprint);
	const action = row(
		{ health: failure, debt },
		[{ ...item, review: "APPROVED" }],
		[item],
	).action;
	assert.equal(action.key, "investigate");
	assert.match(action.label, /v3.0.0/);
	assert.equal(action.url, failure.url);
});
test("critical alerts survive website or legacy profile, zero issue weight, and competing failures", () => {
	for (const profile of ["site", "legacy"]) {
		const r = row(
			{ debt, health: failure },
			[],
			[{ ...item, bot: true, labels: ["critical regression"] }],
			{ profiles: { php: profile }, weights: { issue: 0 } },
		);
		assert(r.critical && r.actionable);
		assert.equal(r.action.key, "investigate");
		assert.equal(r.action.url, item.url);
		assert.match(r.action.label, /critical regression #1/);
		assert.equal(
			r.score,
			r.parts.reduce((n, p) => n + p.points, 0),
		);
	}
});
const community = {
	...item,
	authorMaintainer: false,
	bot: false,
	createdAt: date(0.1),
	lastContributor: date(0.1),
	updatedAt: date(0.1),
};
test("first replies beat high-scoring release and CI work, not critical regressions", () => {
	const repos = [
		{ ...repo, debt, ci: "FAILURE" },
		{ name: "ruby" },
		{ name: "core" },
		{ name: "node" },
	];
	const issues = [
		{ ...community, repo: "ruby" },
		{ ...community, repo: "core", labels: ["critical regression"] },
	];
	const pulls = [
		{
			...community,
			repo: "node",
			createdAt: date(3),
			ci: "FAILURE",
			draft: false,
			review: "REVIEW_REQUIRED",
		},
	];
	const results = A.rank({ repos, issues, pulls, updatedAt: now });
	assert.deepEqual(
		results.map((x) => x.name),
		["core", "node", "ruby", "php"],
	);
	assert(results[3].score > results[1].score);
	assert.equal(results[1].action.key, "reply");
	assert(results[1].score >= 21);
	assert(results[2].score >= 23);
	assert.equal(results[0].action.key, "investigate");
});
test("first reply list counts each thread, includes human drafts and keeps its original age after outside replies", () => {
	const issue = {
		...community,
		createdAt: date(4),
		lastHuman: date(0.01),
		lastContributor: date(0.01),
		comments: 2,
	};
	const draft = {
		...community,
		number: 2,
		draft: true,
		url: "https://github.com/lando/php/pull/2",
	};
	const result = row({}, [draft], [issue]);
	assert.deepEqual(
		result.firstReplies.map((x) => x.kind),
		["issue", "PR"],
	);
	assert.equal(result.firstReplies[0].createdAt, date(4));
	assert.equal(result.action.url, issue.url);
	assert(row({}, [draft]).actionable);
	assert.match(row({}, [draft]).action.label, /Reply to PR #2/);
	assert.equal(
		row({}, [], [community], { since: now, weights: { issue: 0 } }).actionable,
		true,
	);
});
test("first-response boost clears on maintainer reply or review, never on visiting the queue", () => {
	const responded = { ...community, maintainer: true, lastMaintainer: now };
	assert.equal(row({}, [], [community], { since: now }).firstReplies.length, 1);
	assert.equal(row({}, [], [responded]).firstReplies.length, 0);
	assert.equal(row({}, [], [responded]).score, 0);
	const reviewed = row({}, [{ ...responded, review: "APPROVED" }]);
	assert.equal(reviewed.firstReplies.length, 0);
	assert.equal(reviewed.action.key, "review");
});
test("first replies exclude bots, own posts, deleted authors, missing history and activity on old threads", () => {
	for (const patch of [
		{ bot: true },
		{ author: "dependabot" },
		{ authorMaintainer: true },
		{ author: "ghost" },
		{ maintainer: null },
		{ maintainer: undefined },
		{ lastMaintainer: now },
		{ createdAt: date(7) },
		{ createdAt: date(80), updatedAt: now },
	]) {
		const x = { ...community, ...patch };
		assert.deepEqual(row({}, [x], [x]).firstReplies, []);
	}
});
