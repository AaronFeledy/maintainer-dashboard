import { thresholds } from "../config/thresholds";
import type { RepoDetail, RepoOverview, UrgentItem } from "../types";
import { rank } from "./attention.js";
import { github, type Snapshot } from "./types";
export function overview(d: Snapshot) {
	const meta = { fetchedAt: d.updatedAt, repoCount: d.repos.length };
	const items: UrgentItem[] = [];
	const scores = new Map(rank(d).map((x) => [x.name, x]));
	const counts = new Map<string, number>();
	for (const type of ["issue", "pr"] as const) {
		for (const row of type === "issue" ? d.issues : d.pulls) {
			if (
				row.maintainer !== false ||
				row.authorMaintainer !== false ||
				row.bot ||
				row.author === "ghost" ||
				Date.parse(d.updatedAt) - Date.parse(row.createdAt) <
					thresholds.unengagedDays * 86400000
			)
				continue;
			counts.set(row.repo, (counts.get(row.repo) || 0) + 1);
			items.push({
				repo: `lando/${row.repo}`,
				type,
				number: row.number,
				author: row.author,
				createdAt: row.createdAt,
				title: row.title,
				url: github(row.url),
			});
		}
	}
	items.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
	const repos: RepoOverview[] = d.repos.map((r) => ({
		name: `lando/${r.name}`,
		description: r.description ?? null,
		language: r.language ?? null,
		openIssues: r.issues,
		openPRs: r.prs,
		lastRelease: r.release?.date ?? null,
		commitsSinceRelease: r.debt?.status === "ok" ? r.debt.count : 0,
		comparisonKnown: r.debt?.status === "ok",
		lastPush: r.pushedAt,
		attentionScore: scores.get(r.name)?.score ?? 0,
		ci: r.ci,
		unengagedCount: counts.get(r.name) ?? 0,
	}));
	return { meta, items, repos };
}
export function detail(d: Snapshot, name: string): RepoDetail | undefined {
	const r = d.repos.find((r) => r.name === name.replace(/^lando\//, ""));
	if (!r) return;
	return {
		name: r.name,
		description: r.description ?? null,
		language: r.language ?? null,
		issues: d.issues
			.filter((x) => x.repo === r.name)
			.map((x) => ({ ...x, url: github(x.url), commentCount: x.comments })),
		pullRequests: d.pulls
			.filter((x) => x.repo === r.name)
			.map((x) => ({
				...x,
				url: github(x.url),
				reviewCount: x.reviewCount ?? 0,
			})),
		releases: (
			r.releases ??
			(r.release
				? [
						{
							tagName: r.release.tag,
							publishedAt: r.release.date,
							url: r.release.url,
						},
					]
				: [])
		).map((x) => ({ ...x, url: github(x.url) })),
	};
}
