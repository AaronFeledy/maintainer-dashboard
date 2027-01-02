import { createMemo, createSignal, For, Show } from "solid-js";
import type { Snapshot } from "../workbench/types";
import { github } from "../workbench/types";
import { campaigns, campaignTypes, failing } from "./CampaignGroups";

const field =
	"min-w-0 rounded-md border border-border-default bg-canvas-default px-2.5 py-1.5 text-sm";

export default function Campaigns(props: { data: Snapshot }) {
	const [query, setQuery] = createSignal("");
	const [type, setType] = createSignal("");
	const groups = createMemo(() => campaigns(props.data));
	const filtered = createMemo(() => {
		const q = query().trim().toLowerCase();
		return groups().filter(
			(group) =>
				(!type() ||
					(type() === "Failing checks"
						? group.failed > 0
						: group.type === type())) &&
				(!q ||
					group.title.toLowerCase().includes(q) ||
					group.items.some((item) =>
						`${item.label} ${item.detail}`.toLowerCase().includes(q),
					)),
		);
	});
	const repos = createMemo(
		() =>
			new Set(
				filtered().flatMap((group) => group.items.map((item) => item.repo)),
			).size,
	);
	return (
		<section aria-label="Campaigns" class="space-y-3">
			<div class="flex flex-wrap items-center justify-between gap-3">
				<div>
					<h2 class="text-lg font-semibold">Campaigns</h2>
					<p class="text-xs text-fg-muted" aria-live="polite">
						{filtered().length} {filtered().length === 1 ? "batch" : "batches"}{" "}
						across {repos()} repos · Related work, not assumed root causes.
					</p>
				</div>
				<div class="flex w-full flex-wrap gap-2 sm:w-auto">
					<input
						type="search"
						aria-label="Search campaigns"
						placeholder="Find a repo or update"
						class={`${field} flex-1 sm:w-56`}
						value={query()}
						onInput={(e) => setQuery(e.currentTarget.value)}
					/>
					<select
						aria-label="Campaign type"
						class={field}
						value={type()}
						onChange={(e) => setType(e.currentTarget.value)}
					>
						<option value="">All campaigns</option>
						<option>Failing checks</option>
						<For each={campaignTypes}>{(name) => <option>{name}</option>}</For>
					</select>
				</div>
			</div>
			<Show when={props.data.partial}>
				{(partial) => (
					<p class="text-xs text-attention-fg">
						Sync in progress · {partial().checked}/{partial().total} repos
						checked. Groups may change
						{partial().baseline
							? " and include data from the previous sync"
							: ""}
						.
					</p>
				)}
			</Show>
			<For
				each={filtered()}
				fallback={
					<div class="rounded-md border border-border-default bg-canvas-subtle p-4 text-sm text-fg-muted">
						{groups().length
							? "No matching campaigns."
							: props.data.partial
								? "Waiting for cross-repo matches…"
								: "No cross-repo campaigns in this snapshot."}
						<Show when={type() || query()}>
							<button
								class="ml-2 cursor-pointer text-accent-fg hover:underline"
								type="button"
								onClick={() => {
									setType("");
									setQuery("");
								}}
							>
								Clear filters
							</button>
						</Show>
					</div>
				}
			>
				{(group, index) => (
					<details
						open={index() === 0}
						class="overflow-hidden rounded-md border border-border-default bg-canvas-default"
					>
						<summary class="cursor-pointer bg-canvas-subtle px-3 py-2 marker:text-pink-600 dark:marker:text-pink-400">
							<span class="inline-flex w-[calc(100%-1.25rem)] flex-wrap items-center justify-between gap-2 align-middle">
								<span class="min-w-0 [overflow-wrap:anywhere]">
									<span class="mr-2 text-xs font-semibold text-pink-700 dark:text-pink-300">
										{group.type}
									</span>
									<strong class="font-semibold">{group.title}</strong>
								</span>
								<span class="flex flex-wrap items-center gap-2 text-xs tabular-nums text-fg-muted">
									{group.repos} repos
									<Show when={group.failed > 0}>
										<span class="rounded-full bg-danger-subtle px-2 py-0.5 text-danger-fg">
											{group.failed} failing
										</span>
									</Show>
									<Show when={group.passed > 0}>
										<span class="rounded-full bg-success-subtle px-2 py-0.5 text-success-fg">
											{group.passed} passing
										</span>
									</Show>
									<span
										aria-hidden="true"
										class="flex h-1.5 w-14 overflow-hidden rounded-full bg-neutral-muted"
									>
										<span
											class="bg-danger-emphasis"
											style={{
												width: `${(100 * group.failed) / group.items.length}%`,
											}}
										/>
										<span
											class="bg-success-emphasis"
											style={{
												width: `${(100 * group.passed) / group.items.length}%`,
											}}
										/>
									</span>
								</span>
							</span>
						</summary>
						<p class="border-l-2 border-pink-500 bg-pink-500/5 px-3 py-2 text-xs">
							{group.hint}
						</p>
						<For each={group.items}>
							{(item) => {
								const href = github(item.url);
								return (
									<div class="flex items-center justify-between gap-3 border-t border-border-muted px-3 py-2">
										<div class="min-w-0 [overflow-wrap:anywhere]">
											<Show when={href !== "#"} fallback={item.label}>
												<a
													href={href}
													target="_blank"
													rel="noopener noreferrer"
													class="font-medium text-accent-fg hover:underline"
												>
													{item.label} ↗
												</a>
											</Show>
											<p class="text-xs text-fg-muted">{item.detail}</p>
										</div>
										<span
											class={`shrink-0 text-xs font-medium ${failing(item.ci) ? "text-danger-fg" : item.ci === "SUCCESS" ? "text-success-fg" : "text-fg-muted"}`}
										>
											{item.ci}
										</span>
									</div>
								);
							}}
						</For>
					</details>
				)}
			</For>
			<p class="text-xs text-fg-muted">
				Non-draft PRs are grouped by dependency and target version, workflow
				group or matching title. Failed release runs form a separate group. Each
				batch spans at least two repos.
			</p>
		</section>
	);
}
