import type { RepoRelease } from "../types";
export function github(link?: string | null): string {
	if (!link) return "#";
	try {
		const url = new URL(link);
		return url.origin === "https://github.com" &&
			!url.username &&
			!url.password &&
			/^\/lando\/[\w.-]+(?:\/|$)/.test(url.pathname)
			? url.href
			: "#";
	} catch {
		return "#";
	}
}
export interface Repository {
	name: string;
	stars: number;
	pushedAt: string;
	issues: number;
	prs: number;
	ci: string;
	defaultBranch?: string;
	defaultHead?: string;
	description?: string | null;
	language?: string | null;
	releases?: RepoRelease[];
	release: { tag: string; date: string; url: string } | null;
	debt?: {
		status: "ok" | "unknown" | "none";
		tag: string;
		branch: string;
		count: number;
		head: string;
		oldest: string | null;
		oldestCode?: string | null;
		docs: number;
		fixes: number;
		maintenance?: number;
		note: string;
		url: string;
	};
	health?: {
		releaseFailure: boolean | null;
		repeatFailure: boolean | null;
		reason: string;
		url: string;
	};
	publication?: {
		name: string;
		version: string;
		status: "published" | "missing" | "unknown";
		latest: string | null;
	};
}
export interface Thread {
	repo: string;
	number: number;
	title: string;
	url: string;
	author: string;
	createdAt: string;
	updatedAt: string;
	labels: string[];
	comments: number;
	bot: boolean;
	maintainer: boolean | null;
	authorMaintainer: boolean | null;
	lastContributor: string | null;
	lastHuman: string | null;
	lastMaintainer: string | null;
}
export interface Pull extends Thread {
	draft: boolean;
	review: string;
	ci: string;
	reviewCount: number;
}
export interface Point {
	at: string;
	repos: number;
	pulls: number;
	issues: number;
	failed: number;
	actionable: number;
	code: number;
	verified: number;
}
export interface Period {
	label: string;
	from: string;
	issues: number;
	pulls: number;
	departedIssues: number;
	departedPulls: number;
	releases: number;
	failed: number;
	recovered: number;
	added: number;
	removed: number;
	events: Array<{ repo: string; url: string; kind: string; text: string }>;
	total: number;
	movers: Array<{ name: string; from: number; to: number }>;
}
export interface Snapshot {
	updatedAt: string;
	repos: Repository[];
	pulls: Pull[];
	issues: Thread[];
	notes: string[];
	history?: { count: number; points: Point[]; periods: Period[] };
	partial?: {
		stage: string;
		total: number;
		checked: number;
		pulls: number;
		issues: number;
		activityDone: boolean;
		baseline: string | null;
	};
}
export type Key = "release" | "pr" | "issue" | "health";
export type Profile =
	| "core"
	| "plugin"
	| "legacy"
	| "site"
	| "tooling"
	| "experimental"
	| "other";
export type Weights = Record<Key, number>;
export interface Ranked {
	name: string;
	profile: Profile;
	score: number;
	actionable: boolean;
	critical: boolean;
	firstReplies: Array<{
		repo: string;
		number: number;
		kind: "PR" | "issue";
		author: string;
		title: string;
		url: string;
		createdAt: string;
		draft: boolean;
	}>;
	action: {
		key: "release" | "review" | "reply" | "investigate" | "maintain" | "none";
		label: string;
		detail: string;
		url: string;
	};
	fingerprint: string;
	newPRs: number;
	newIssues: number;
	parts: Array<{
		key: Key;
		label: string;
		points: number;
		max: number;
		reasons: Array<{ text: string; url: string }>;
	}>;
	notes: string[];
}
