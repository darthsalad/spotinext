import type { PlaylistTrack } from "@/types/spotify";

export const TRACK_SORTS = [
	{ value: "default", label: "Playlist order" },
	{ value: "added-desc", label: "Newest added" },
	{ value: "added-asc", label: "Oldest added" },
	{ value: "name-asc", label: "Name A–Z" },
	{ value: "name-desc", label: "Name Z–A" },
] as const;

export type TrackSort = (typeof TRACK_SORTS)[number]["value"];

const collator = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });

/** Returns a sorted copy; ties keep playlist order and tracks without an added date go last. */
export function sortTracks<T extends Pick<PlaylistTrack, "name" | "added_at">>(tracks: T[], sort: TrackSort): T[] {
	if (sort === "default") return tracks;
	const direction = sort.endsWith("-desc") ? -1 : 1;
	if (sort.startsWith("name")) {
		return [...tracks].sort((a, b) => direction * collator.compare(a.name, b.name));
	}
	const time = (t: T) => (t.added_at ? Date.parse(t.added_at) : NaN);
	return [...tracks].sort((a, b) => {
		const [x, y] = [time(a), time(b)];
		if (Number.isNaN(x) || Number.isNaN(y)) return Number(Number.isNaN(x)) - Number(Number.isNaN(y));
		return direction * (x - y);
	});
}
