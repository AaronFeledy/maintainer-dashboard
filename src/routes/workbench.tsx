import { Match, Show, Switch } from "solid-js";
import Activity from "../components/Activity";
import Campaigns from "../components/Campaigns";
import History from "../components/History";
import Today from "../components/Today";
import { busy, snapshot } from "../workbench/feed";
export type View =
	| "today"
	| "campaigns"
	| "history"
	| "pulls"
	| "issues"
	| "releases";
export default function Workbench(props: { view: View }) {
	return (
		<div class="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
			<Show
				when={snapshot()}
				fallback={
					<p class="py-10 text-center text-fg-muted">
						{busy() ? "Loading repository activity…" : "No snapshot loaded."}
					</p>
				}
			>
				{(d) => (
					<Switch>
						<Match when={props.view === "today"}>
							<Today data={d()} />
						</Match>
						<Match when={props.view === "campaigns"}>
							<Campaigns data={d()} />
						</Match>
						<Match when={props.view === "history"}>
							<History data={d()} />
						</Match>
						<Match
							when={
								props.view === "pulls" ||
								props.view === "issues" ||
								props.view === "releases"
							}
						>
							<Activity
								view={props.view as "pulls" | "issues" | "releases"}
								data={d()}
							/>
						</Match>
					</Switch>
				)}
			</Show>
		</div>
	);
}
