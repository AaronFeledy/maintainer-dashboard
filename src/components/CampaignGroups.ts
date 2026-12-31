import type { Snapshot } from "../workbench/types";

export const campaignTypes = [
	"Dependency",
	"Workflow",
	"Matching PRs",
	"Release",
] as const;
type CampaignType = (typeof campaignTypes)[number];
type Item = {
	repo: string;
	url: string;
	label: string;
	detail: string;
	ci: string;
};
type Batch = { title: string; type: CampaignType; items: Item[] };

export function failing(ci: string) {
	return ci === "FAILURE" || ci === "ERROR";
}

function registryEvidence(repo: Snapshot["repos"][number]) {
	const pub = repo.publication;
	const tag = repo.health?.reason?.match(/on release (\S+?)[.]?$/i)?.[1];
	if (
		!pub?.name ||
		!pub.version ||
		(tag && tag.replace(/^v/, "") !== pub.version)
	)
		return "Publication unverified";
	const state =
		pub.status === "published"
			? "version published"
			: pub.status === "missing"
				? "version not found"
				: "publication unknown";
	return `${pub.name}@${pub.version} · ${state}${pub.latest ? ` · latest ${pub.latest}` : ""}`;
}

function guidance(type: CampaignType, failed: number, passed: number) {
	if (type === "Release")
		return "Check the failed step against the registry before retrying. A failed run does not prove a package is missing.";
	if (type === "Workflow")
		return "Compare the action versions before batching. These groups may contain different updates.";
	if (failed && passed)
		return "Compare a failing run with a passing one before changing the shared configuration.";
	if (failed)
		return "Check whether the failing jobs share a cause before rolling out a fix.";
	return "Review one representative diff, then compare the others for repo-specific changes.";
}

export function campaigns(data: Snapshot) {
	const batches = new Map<string, Batch>();
	function add(key: string, title: string, type: CampaignType, item: Item) {
		const batch = batches.get(key);
		if (batch) batch.items.push(item);
		else batches.set(key, { title, type, items: [item] });
	}
	for (const pr of data.pulls ?? []) {
		if (pr.draft) continue;
		const text = pr.title.trim().replace(/^chore\(deps[^)]*\):\s*/i, "");
		const bump = text.match(
			/^bump\s+(\S+)\s+from\s+\S+\s+to\s+(\S+)(?:\s+in the .+)?$/i,
		);
		const item = {
			repo: pr.repo,
			url: pr.url,
			label: `${pr.repo} #${pr.number}`,
			detail: pr.title,
			ci: pr.ci || "UNKNOWN",
		};
		if (bump)
			add(
				`dep:${bump[1]}:${bump[2]}`,
				`${bump[1]} → ${bump[2]}`,
				"Dependency",
				item,
			);
		else if (/^bump the actions group across/i.test(text))
			add("actions", "Grouped GitHub Actions updates", "Workflow", item);
		else if (text.length > 15)
			add(`title:${text.toLowerCase()}`, text, "Matching PRs", item);
	}
	for (const repo of data.repos ?? []) {
		if (!repo.health?.releaseFailure) continue;
		add("release", "Check failed release runs", "Release", {
			repo: repo.name,
			url: repo.health.url || "",
			label: repo.name,
			detail: `${repo.health.reason || "Failed release run"} ${registryEvidence(repo)}`,
			ci: "FAILURE",
		});
	}
	return Array.from(batches.values())
		.flatMap((batch) => {
			const repos = new Set(batch.items.map((item) => item.repo)).size;
			if (repos < 2) return [];
			const failed = batch.items.filter((item) => failing(item.ci)).length;
			const passed = batch.items.filter((item) => item.ci === "SUCCESS").length;
			batch.items.sort(
				(a, b) =>
					Number(failing(b.ci)) - Number(failing(a.ci)) ||
					a.repo.localeCompare(b.repo),
			);
			return [
				{
					...batch,
					repos,
					failed,
					passed,
					hint: guidance(batch.type, failed, passed),
				},
			];
		})
		.sort(
			(a, b) =>
				b.failed - a.failed ||
				b.repos - a.repos ||
				a.title.localeCompare(b.title),
		);
}
