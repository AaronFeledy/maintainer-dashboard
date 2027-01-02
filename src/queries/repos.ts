import { createQuery } from "@tanstack/solid-query";
import { createMemo } from "solid-js";
import type { DataMeta, RepoDetail, RepoOverview, UrgentItem } from "../types";
import { busy, snapshot } from "../workbench/feed";
import { detail, overview } from "../workbench/project";

interface ReposOverviewResponse {
	meta: DataMeta;
	repos: RepoOverview[];
}

interface UrgentItemsResponse {
	meta: DataMeta;
	items: UrgentItem[];
}

const summary = createMemo(() => {
	const d = snapshot();
	return d ? overview(d) : undefined;
});
function combined<T>(
	legacy: { data: T | undefined; isLoading: boolean; error: Error | null },
	latest: () => T | undefined,
) {
	return {
		get data() {
			return latest() ?? legacy.data;
		},
		get isLoading() {
			return !latest() && (busy() || legacy.isLoading);
		},
		get error() {
			return latest() ? null : legacy.error;
		},
	};
}
export function useReposOverview() {
	const query = createQuery(() => ({
		enabled: !snapshot() && !busy(),
		queryKey: ["repos-overview"],
		queryFn: async (): Promise<ReposOverviewResponse> => {
			const res = await fetch("/data/repos-overview.json");
			if (!res.ok) throw new Error("Failed to fetch repos overview");
			return res.json();
		},
		staleTime: 5 * 60 * 1000,
	}));
	return combined<ReposOverviewResponse>(query, summary);
}

export function useUrgentItems() {
	const query = createQuery(() => ({
		enabled: !snapshot() && !busy(),
		queryKey: ["urgent-items"],
		queryFn: async (): Promise<UrgentItemsResponse> => {
			const res = await fetch("/data/urgent-items.json");
			if (!res.ok) throw new Error("Failed to fetch urgent items");
			return res.json();
		},
		staleTime: 5 * 60 * 1000,
	}));
	return combined<UrgentItemsResponse>(query, summary);
}

// Extract short name from full name (e.g., "lando/php" -> "php")
function getShortName(fullName: string): string {
	const parts = fullName.split("/");
	return parts.length > 1 ? parts[1] : fullName;
}

export function useRepoDetail(name: () => string) {
	const query = createQuery(() => ({
		enabled: !snapshot() && !busy(),
		queryKey: ["repo-detail", name()],
		queryFn: async (): Promise<RepoDetail> => {
			const shortName = getShortName(name());
			if (!/^[a-zA-Z0-9._-]+$/.test(shortName))
				throw new Error("Invalid repository");
			const res = await fetch(`/data/repos/${shortName}.json`);
			if (!res.ok) throw new Error(`Failed to fetch repo detail: ${name()}`);
			return res.json();
		},
		staleTime: 5 * 60 * 1000,
	}));
	const current = createMemo(() => {
		const d = snapshot();
		return d ? detail(d, name()) : undefined;
	});
	return combined<RepoDetail>(query, current);
}
