const moduleUrl = import.meta.url;

import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const stages = ["activity", "backlog", "releases", "publication"];
export function validate(event) {
	if (
		!stages.includes(event.stage) ||
		!Number.isInteger(event.total) ||
		!event.repos?.length ||
		event.repos.length > event.total ||
		!Array.isArray(event.issues) ||
		!Array.isArray(event.pulls)
	)
		throw Error("Invalid collector preview");
	return event;
}
export async function runCollector(dir, notify) {
	const child = spawn("python3", ["collect.py", "--stream"], {
		cwd: dir,
		env: {
			...process.env,
			WORKBENCH_FILE: fileURLToPath(
				new URL("../../tmp/workbench/data.json", moduleUrl),
			),
		},
		stdio: ["ignore", "pipe", "ignore"],
		timeout: 240000,
	});
	const done = once(child, "close");
	const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
	let invalid = false;
	lines.on("line", (line) => {
		if (invalid) return;
		try {
			notify(validate(JSON.parse(line)));
		} catch {
			invalid = true;
			child.kill();
		}
	});
	const [code] = await done;
	if (code !== 0 || invalid) throw Error("GitHub collection incomplete");
}
// During pagination only replace a repo's cached list once every item is accounted for.
// While it is incomplete, merge new records by URL. Never pass a preview to withHistory.
export function preview(event, old) {
	const { stage, total, repos, pulls, issues } = validate(event),
		activityDone = stage === "releases" || stage === "publication";
	const previous = new Map((old?.repos || []).map((r) => [r.name, r]));
	const seen = new Map(repos.map((r) => [r.name, r]));
	const result = repos.map((r) => {
		const cached = previous.get(r.name);
		if (!cached) return r;
		const next = { ...r };
		if (cached.release?.tag === r.release?.tag) {
			if (stage !== "publication") next.debt = cached.debt;
			if (
				cached.publication &&
				cached.health?.url === (r.health || cached.health)?.url
			)
				next.publication = cached.publication;
		}
		if (
			stage !== "publication" &&
			cached.defaultHead === r.defaultHead &&
			cached.release?.tag === r.release?.tag
		)
			next.health = cached.health;
		return next;
	});
	if (repos.length < total)
		for (const r of previous.values()) if (!seen.has(r.name)) result.push(r);
	function combine(incoming, key, field) {
		if (!old || activityDone) return incoming;
		const records = new Map(incoming.map((x) => [x.url, x])),
			counts = new Map();
		for (const x of incoming) counts.set(x.repo, (counts.get(x.repo) || 0) + 1);
		for (const x of old[key]) {
			const repo = seen.get(x.repo);
			if (
				((!repo && repos.length < total) ||
					(repo && (counts.get(x.repo) || 0) < repo[field])) &&
				!records.has(x.url)
			)
				records.set(x.url, x);
		}
		return [...records.values()];
	}
	return {
		updatedAt: new Date().toISOString(),
		repos: result,
		pulls: combine(pulls, "pulls", "prs"),
		issues: combine(issues, "issues", "issues"),
		notes: [],
		partial: {
			stage,
			total,
			checked: repos.length,
			pulls: pulls.length,
			issues: issues.length,
			activityDone,
			baseline: old?.updatedAt || null,
		},
	};
}
