import { expect, test } from "bun:test";
import { sortTracks, type TrackSort } from "../src/lib/sort-tracks";

const tracks = [
	{ name: "banana", added_at: "2025-03-01T00:00:00Z" },
	{ name: "Track 10", added_at: null },
	{ name: "Apple", added_at: "2026-01-01T00:00:00Z" },
	{ name: "Track 2", added_at: "2024-01-01T00:00:00Z" },
	{ name: "apple", added_at: "2025-03-01T00:00:00Z" },
];
const names = (sort: TrackSort) => sortTracks(tracks, sort).map((t) => t.name);

test("keeps playlist order by default", () => {
	expect(names("default")).toEqual(["banana", "Track 10", "Apple", "Track 2", "apple"]);
});

test("sorts by name, ignoring case and comparing numbers", () => {
	expect(names("name-asc")).toEqual(["Apple", "apple", "banana", "Track 2", "Track 10"]);
	expect(names("name-desc")).toEqual(["Track 10", "Track 2", "banana", "Apple", "apple"]);
});

test("sorts by added date with undated tracks last in both directions", () => {
	expect(names("added-desc")).toEqual(["Apple", "banana", "apple", "Track 2", "Track 10"]);
	expect(names("added-asc")).toEqual(["Track 2", "banana", "apple", "Apple", "Track 10"]);
});
