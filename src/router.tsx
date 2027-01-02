import {
	createHashHistory,
	createRootRoute,
	createRoute,
	createRouter,
	useSearch,
} from "@tanstack/solid-router";
import { Show } from "solid-js";
import Shell from "./components/Shell";
import OverviewPage from "./routes/overview";
import RepoDetailPage from "./routes/repo-detail";
import RepoIssuesPage from "./routes/repo-issues";
import RepoPRsPage from "./routes/repo-prs";
import UrgentListPage from "./routes/urgent";
import Workbench, { type View } from "./routes/workbench";
import { offline } from "./workbench/feed";

const rootRoute = createRootRoute({ component: Shell });
function Home() {
	const params = useSearch({ from: "/" });
	return (
		<HomeView
			showFleet={
				!!(
					params().search ||
					params().redFlags ||
					params().language ||
					params().unengaged
				)
			}
		/>
	);
}
function HomeView(props: { showFleet: boolean }) {
	return (
		<Show when={props.showFleet} fallback={<Workbench view="today" />}>
			<OverviewPage />
		</Show>
	);
}
const workRoutes = (
	["campaigns", "history", "issues", "pulls", "releases"] as View[]
).map((view) =>
	createRoute({
		getParentRoute: () => rootRoute,
		path: `/${view}`,
		component: () => <Workbench view={view} />,
	}),
);
export interface OverviewSearch {
	search?: string;
	redFlags?: boolean;
	unengaged?: boolean;
	language?: string;
}

const homeRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/",
	component: Home,
	validateSearch: (q: Record<string, unknown>) => q as OverviewSearch,
});
const overviewRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/fleet",
	component: OverviewPage,
	validateSearch: (input: Record<string, unknown>): OverviewSearch => ({
		search: typeof input.search === "string" ? input.search : undefined,
		redFlags: input.redFlags === true || input.redFlags === "true" || undefined,
		unengaged:
			input.unengaged === true || input.unengaged === "true" || undefined,
		language: typeof input.language === "string" ? input.language : undefined,
	}),
});

const repoDetailRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/repo/$name",
	component: RepoDetailPage,
});

export interface PaginatedSearch {
	page?: number;
}

const urgentRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/urgent",
	component: UrgentListPage,
	validateSearch: (input: Record<string, unknown>): PaginatedSearch => ({
		page:
			typeof input.page === "number"
				? input.page
				: typeof input.page === "string"
					? Number.parseInt(input.page, 10) || 1
					: undefined,
	}),
});

const repoIssuesRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/repo/$name/issues",
	component: RepoIssuesPage,
	validateSearch: (input: Record<string, unknown>): PaginatedSearch => ({
		page:
			typeof input.page === "number"
				? input.page
				: typeof input.page === "string"
					? Number.parseInt(input.page, 10) || 1
					: undefined,
	}),
});

const repoPRsRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/repo/$name/prs",
	component: RepoPRsPage,
	validateSearch: (input: Record<string, unknown>): PaginatedSearch => ({
		page:
			typeof input.page === "number"
				? input.page
				: typeof input.page === "string"
					? Number.parseInt(input.page, 10) || 1
					: undefined,
	}),
});

const routeTree = rootRoute.addChildren([
	homeRoute,
	...workRoutes,
	overviewRoute,
	repoDetailRoute,
	urgentRoute,
	repoIssuesRoute,
	repoPRsRoute,
]);

export const router = createRouter({
	routeTree,
	history: offline ? createHashHistory() : undefined,
});

declare module "@tanstack/solid-router" {
	interface Register {
		router: typeof router;
	}
}
