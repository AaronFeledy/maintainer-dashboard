import { Link, Outlet, useRouterState } from "@tanstack/solid-router";
import { For, Show } from "solid-js";
import {
	applyUpdate,
	busy,
	error,
	live,
	offline,
	pending,
	progress,
	refresh,
	snapshot,
} from "../workbench/feed";

const sections = [
	["/", "Today"],
	["/fleet", "Fleet"],
	["/campaigns", "Campaigns"],
	["/history", "History"],
	["/pulls", "PRs"],
	["/issues", "Issues"],
	["/releases", "Releases"],
	["/urgent", "Unengaged"],
] as const;
const stages: Record<string, string> = {
	activity: "Recent activity",
	backlog: "Older threads",
	releases: "Release branches and CI",
	publication: "npm verification",
};
export default function Shell() {
	const current = useRouterState({ select: (s) => s.location.pathname });
	function count(path: string) {
		const d = snapshot();
		if (!d) return "";
		switch (path) {
			case "/fleet":
				return d.repos.length;
			case "/issues":
				return d.issues.length;
			case "/pulls":
				return d.pulls.length;
			default:
				return "";
		}
	}
	return (
		<div class="min-h-screen bg-canvas-subtle text-fg-default">
			<header class="border-b border-border-default bg-canvas-default">
				<div class="mx-auto max-w-7xl px-4 pt-5 sm:px-6 lg:px-8">
					<div class="mb-4 flex flex-wrap items-center justify-between gap-3">
						<Link to="/" class="flex items-center gap-3 no-underline">
							<span class="rounded-lg bg-[#cc1755] px-3 py-1.5 text-xl font-black tracking-tighter text-white">
								lando
							</span>
							<span class="text-lg font-semibold tracking-tight text-fg-default">
								Maintainer dashboard
							</span>
						</Link>
						<div class="flex flex-wrap items-center gap-3 text-xs text-fg-muted">
							<Show when={snapshot()}>
								{(d) => (
									<span>
										{offline
											? "Offline"
											: d().partial
												? "Preview"
												: live()
													? "Last sync"
													: "Snapshot"}{" "}
										· {new Date(d().updatedAt).toLocaleString()}
									</span>
								)}
							</Show>
							<Show when={live()}>
								<a
									href="/lando.html"
									download="lando-workbench.html"
									class="text-accent-fg hover:underline"
								>
									Export
								</a>
							</Show>
							<Show when={!offline}>
								<button
									type="button"
									disabled={busy()}
									class="rounded-md border border-border-default bg-canvas-subtle px-3 py-1.5 text-sm font-medium text-fg-default hover:bg-neutral-muted disabled:opacity-60"
									onClick={() => refresh(true)}
								>
									{busy() ? "Updating…" : live() ? "Refresh" : "Reload data"}
								</button>
							</Show>
						</div>
					</div>
					<nav class="flex gap-4 overflow-x-auto" aria-label="Dashboard">
						<For each={sections}>
							{(sec) => (
								<Link
									to={sec[0]}
									class={`flex shrink-0 items-center gap-1.5 border-b-2 px-1 pb-3 text-sm font-medium no-underline ${current() === sec[0] ? "border-[#e62669] text-fg-default" : "border-transparent text-fg-muted hover:text-fg-default"}`}
								>
									{sec[1]}
									<Show when={count(sec[0]) !== ""}>
										<span class="rounded-full bg-neutral-muted px-2 py-0.5 text-xs tabular-nums">
											{count(sec[0])}
										</span>
									</Show>
								</Link>
							)}
						</For>
					</nav>
				</div>
			</header>
			<div class="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8" aria-live="polite">
				<Show when={progress()}>
					{(p) => (
						<div class="mt-3 flex flex-wrap items-center gap-3 text-xs text-fg-muted">
							<b>{stages[p().stage]}</b>
							<progress
								class="h-1.5 accent-[#e62669]"
								max={p().total}
								value={p().checked < p().total ? p().checked : undefined}
							/>
							{p().checked}/{p().total} repos · {p().pulls} PRs · {p().issues}{" "}
							issues received · provisional
						</div>
					)}
				</Show>
				<Show when={pending()}>
					<button
						class="mt-3 text-sm text-accent-fg"
						type="button"
						onClick={applyUpdate}
					>
						Apply incoming updates
					</button>
				</Show>
				<Show when={error()}>
					<p class="mt-3 rounded-lg bg-attention-subtle p-3 text-sm text-attention-fg">
						{error()}
					</p>
				</Show>
			</div>
			<main>
				<Outlet />
			</main>
			<Show when={snapshot()?.notes.length}>
				<details class="mx-auto max-w-7xl px-4 pb-8 text-xs leading-6 text-fg-muted sm:px-6 lg:px-8">
					<summary class="cursor-pointer">Coverage &amp; data sources</summary>
					<For each={snapshot()?.notes}>{(note) => <p>{note}</p>}</For>
				</details>
			</Show>
		</div>
	);
}
