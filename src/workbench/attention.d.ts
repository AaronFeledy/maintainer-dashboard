import type { Snapshot, Profile, Ranked, Weights } from "./types";
export type { Ranked, Profile, Weights } from "./types";
export const defaults: Weights;
export const profiles: Record<Profile, string>;
export function profileFor(name: string): Profile;
export function rank(
	data: Snapshot,
	options?: {
		weights?: Partial<Weights>;
		since?: string;
		profiles?: Record<string, string>;
	},
): Ranked[];
export function firstOrder(a: Ranked, b: Ranked): number;
