const moduleUrl = import.meta.url;

import { chmodSync, mkdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";
import * as Attention from "../../src/workbench/attention.js";

const local = fileURLToPath(new URL("../../tmp/workbench/", moduleUrl));
const DAY = 86400000;
const byRepo = (d) => new Map(d.repos.map((r) => [r.name, r]));
const bad = (c) => ["FAILURE", "ERROR"].includes(c);
const code = (r) =>
	r.debt?.status === "ok"
		? Math.max(0, r.debt.count - (r.debt.docs || 0) - (r.debt.maintenance || 0))
		: null;
// Only report observable transitions. Disappearance is not proof of merge or closure.
export function changes(before, after, latest = Attention.rank(after)) {
	const prev = byRepo(before),
		next = byRepo(after),
		events = [];
	const changes = {
		from: before.updatedAt,
		issues: 0,
		pulls: 0,
		departedIssues: 0,
		departedPulls: 0,
		releases: 0,
		failed: 0,
		recovered: 0,
		added: 0,
		removed: 0,
	};
	for (const k of ["issues", "pulls"]) {
		const old = new Map(before[k].map((x) => [x.url, x])),
			current = new Map(after[k].map((x) => [x.url, x]));
		for (const [url, x] of current)
			if (prev.has(x.repo) && !old.has(url)) {
				changes[k]++;
				const fresh = Date.parse(x.createdAt) > Date.parse(before.updatedAt);
				events.push({
					repo: x.repo,
					url,
					kind: k,
					text: `${fresh ? "New" : "Now open"} ${k === "pulls" ? "PR" : "issue"} #${x.number} · ${x.title}`,
				});
			}
		for (const [url, x] of old)
			if (!current.has(url) && next.has(x.repo)) {
				changes[k === "issues" ? "departedIssues" : "departedPulls"]++;
				events.push({
					repo: x.repo,
					url,
					kind: "departed",
					text: `Left open ${k === "pulls" ? "PR" : "issue"} queue · #${x.number} ${x.title}`,
				});
			}
	}
	for (const [repo, r] of next) {
		const p = prev.get(repo);
		if (!p) {
			changes.added++;
			continue;
		}
		if (r.release?.tag && p.release?.tag !== r.release.tag) {
			changes.releases++;
			events.push({
				repo,
				url: r.release.url,
				kind: "releases",
				text: `Latest release: ${p.release?.tag || "—"} → ${r.release.tag}`,
			});
		}
		if (bad(r.ci) && !bad(p.ci)) {
			changes.failed++;
			events.push({
				repo,
				url: `https://github.com/lando/${repo}/actions`,
				kind: "checks",
				text: `Default branch checks now failing · was ${p.ci}`,
			});
		}
		if (bad(p.ci) && r.ci === "SUCCESS") {
			changes.recovered++;
			events.push({
				repo,
				url: `https://github.com/lando/${repo}/actions`,
				kind: "checks",
				text: "Default branch checks recovered",
			});
		}
		if (code(p) !== null && code(r) !== null && code(r) !== code(p))
			events.push({
				repo,
				url: r.debt.url || `https://github.com/lando/${repo}`,
				kind: "debt",
				text: `Estimated unreleased code commits: ${code(p)} → ${code(r)}`,
			});
	}
	for (const name of prev.keys()) if (!next.has(name)) changes.removed++;
	const oldScores = new Map(
		Attention.rank(before).map((x) => [x.name, x.score]),
	);
	const movers = latest
		.filter((x) => oldScores.has(x.name) && oldScores.get(x.name) !== x.score)
		.map((x) => ({ name: x.name, from: oldScores.get(x.name), to: x.score }))
		.sort((a, b) => Math.abs(b.to - b.from) - Math.abs(a.to - a.from));
	return {
		...changes,
		events: events.slice(0, 150),
		total: events.length,
		movers,
	};
}
export function point(d, ranked = Attention.rank(d)) {
	return {
		at: d.updatedAt,
		repos: d.repos.length,
		pulls: d.pulls.length,
		issues: d.issues.length,
		failed: d.repos.filter((r) => bad(r.ci)).length,
		actionable: ranked.filter((r) => r.actionable).length,
		code: d.repos.filter((r) => code(r) > 0).length,
		verified: d.repos.filter((r) => code(r) !== null).length,
	};
}
export function openHistory(path = `${local}history.sqlite`) {
	if (path !== ":memory:") mkdirSync(local, { recursive: true, mode: 0o700 });
	const db = new DatabaseSync(path);
	if (path !== ":memory:") chmodSync(path, 0o600);
	db.exec(
		"PRAGMA busy_timeout=4000; CREATE TABLE IF NOT EXISTS snapshots (stamp INTEGER PRIMARY KEY, payload BLOB NOT NULL, summary TEXT NOT NULL)",
	);
	const read = (stamp) =>
		JSON.parse(
			gunzipSync(
				db.prepare("SELECT payload FROM snapshots WHERE stamp=?").get(stamp)
					.payload,
			),
		);
	function add(d) {
		const ts = Date.parse(d.updatedAt);
		if (
			!Number.isFinite(ts) ||
			!d.repos?.length ||
			!Array.isArray(d.pulls) ||
			!Array.isArray(d.issues)
		)
			throw Error("Invalid snapshot");
		if (db.prepare("SELECT stamp FROM snapshots WHERE stamp=?").get(ts)) return;
		const { updatedAt, repos, pulls, issues } = d;
		db.prepare("INSERT OR IGNORE INTO snapshots VALUES (?,?,?)").run(
			ts,
			gzipSync(JSON.stringify({ updatedAt, repos, pulls, issues })),
			JSON.stringify(point(d)),
		);
		db.exec(
			"DELETE FROM snapshots WHERE stamp < (SELECT max(stamp) FROM snapshots) - 7776000000 OR stamp IN (SELECT stamp FROM snapshots ORDER BY stamp DESC LIMIT -1 OFFSET 1000)",
		);
	}
	function summary(d) {
		const ts = Date.parse(d.updatedAt),
			rows = db
				.prepare(
					"SELECT stamp,summary FROM snapshots WHERE stamp<=? ORDER BY stamp DESC",
				)
				.all(ts);
		const periods = [],
			used = new Set(),
			latest = Attention.rank(d);
		function period(r, label) {
			if (!r || r.stamp === ts || used.has(r.stamp)) return;
			used.add(r.stamp);
			periods.push({ label, ...changes(read(r.stamp), d, latest) });
		}
		period(rows[1], "Previous sync");
		for (const days of [1, 7, 30])
			period(
				rows.find(
					(r) => r.stamp <= ts - days * DAY && r.stamp > ts - (days + 1) * DAY,
				),
				`${days}d baseline`,
			);
		period(rows.at(-1), "First saved");
		return {
			count: rows.length,
			points: rows
				.slice(0, 90)
				.reverse()
				.map((r) => JSON.parse(r.summary)),
			periods,
		};
	}
	return { add, summary, close: () => db.close() };
}
let store, memo;
export function withHistory(d) {
	try {
		store ??= openHistory();
		if (memo?.at !== d.updatedAt) {
			store.add(d);
			memo = { at: d.updatedAt, history: store.summary(d) };
		}
		return { ...d, history: memo.history };
	} catch (e) {
		console.error("History unavailable:", e.message);
		return {
			...d,
			notes: [
				"History unavailable; showing current data only.",
				...(d.notes || []),
			],
		};
	}
}
if (process.argv[1] === fileURLToPath(moduleUrl)) {
	const h = openHistory();
	try {
		for (const path of process.argv.slice(2)) {
			const d = JSON.parse(await readFile(path, "utf8"));
			h.add(d);
			console.log(d.updatedAt, h.summary(d).count, "snapshot(s)");
		}
	} finally {
		h.close();
	}
}
