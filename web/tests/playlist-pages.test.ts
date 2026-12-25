import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";

const keys = ["window", "localStorage", "fetch"] as const;
const originals = new Map(keys.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
const define = (key: string, value: unknown) =>
	Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });

let spotify: typeof import("../src/lib/spotify");
let total = 0;
let failAt: number | null = null;
let offsets: number[] = [];
let active = 0;
let peak = 0;

beforeAll(async () => {
	const tokens = JSON.stringify({ accessToken: "a", refreshToken: "r", expiresAt: Date.now() + 3_600_000 });
	define("window", { location: { origin: "https://spotinext.test" } });
	define("localStorage", { getItem: () => tokens, setItem: () => {}, removeItem: () => {} });
	define("fetch", async (url: string) => {
		const offset = Number(new URL(url).searchParams.get("offset"));
		offsets.push(offset);
		peak = Math.max(peak, ++active);
		// later pages answer first, so ordering can't depend on arrival
		await Bun.sleep(Math.max(1, 12 - offset / 50));
		active--;
		if (offset === failAt) return Response.json({ error: { message: "boom" } }, { status: 500 });
		const ids = Array.from({ length: Math.max(0, Math.min(50, total - offset)) }, (_, i) => offset + i);
		return Response.json({
			total,
			next: offset + 50 < total ? "next" : null,
			items: ids.map((id) => ({ added_at: null, item: { type: "track", id: `t${id}`, name: `${id}` } })),
		});
	});
	spotify = await import("../src/lib/spotify");
});

beforeEach(() => {
	offsets = [];
	failAt = null;
	active = peak = 0;
});

afterAll(() => {
	for (const [key, descriptor] of originals) {
		if (descriptor) Object.defineProperty(globalThis, key, descriptor);
		else Reflect.deleteProperty(globalThis, key);
	}
});

const expectedIds = (n: number) => Array.from({ length: n }, (_, i) => `t${i}`);

test("loads every page once, in playlist order, at most four at a time", async () => {
	total = 520;
	const tracks = await spotify.getAllPlaylistTracks("p");
	expect(tracks.map((t) => t.id)).toEqual(expectedIds(520));
	expect(offsets.toSorted((a, b) => a - b)).toEqual(Array.from({ length: 11 }, (_, i) => i * 50));
	expect(peak).toBe(4);
});

test("reuses loaded pages and reports progress", async () => {
	total = 230;
	const loaded = [await spotify.getPlaylistTracks("p"), await spotify.getPlaylistTracks("p", 50)];
	offsets = [];
	const progress: number[] = [];
	const pages = await spotify.getAllPlaylistPages("p", { loaded, onProgress: (n) => progress.push(n) });
	expect(pages.flatMap((p) => p.tracks).map((t) => t.id)).toEqual(expectedIds(230));
	expect(offsets.toSorted((a, b) => a - b)).toEqual([100, 150, 200]);
	expect(progress.at(-1)).toBe(230);
});

test("handles empty playlists", async () => {
	total = 0;
	expect(await spotify.getAllPlaylistTracks("p")).toEqual([]);
	expect(offsets).toEqual([0]);
});

test("stops requesting pages after a failure or an abort", async () => {
	total = 2000;
	failAt = 100;
	await expect(spotify.getAllPlaylistTracks("p")).rejects.toThrow("boom");
	await Bun.sleep(30);
	expect(offsets.length).toBeLessThan(15);

	failAt = null;
	offsets = [];
	const controller = new AbortController();
	const run = spotify.getAllPlaylistPages("p", { signal: controller.signal, onProgress: () => controller.abort() });
	await expect(run).rejects.toThrow();
	expect(offsets).toEqual([0]);
});
