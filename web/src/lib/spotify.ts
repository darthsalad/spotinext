import { AuthError, getAccessToken, logout } from "@/lib/auth";
import type { Artist, CurrentlyPlaying, Page, Playlist, PlaylistTrack, Track, User } from "@/types/spotify";

const API = "https://api.spotify.com/v1";

export class ApiError extends Error {
	constructor(public status: number, message: string) {
		super(message);
	}
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function api<T>(path: string, attempt = 0): Promise<T | null> {
	const token = await getAccessToken(attempt > 0);
	const res = await fetch(`${API}${path}`, { headers: { Authorization: `Bearer ${token}` } });

	if (res.status === 204) return null;
	if (res.status === 401 && attempt === 0) return api<T>(path, 1);
	if (res.status === 401) {
		logout("session_expired");
		throw new AuthError("Session expired");
	}
	if (res.status === 429 && attempt < 3) {
		await sleep(Number(res.headers.get("Retry-After") ?? "1") * 1000);
		return api<T>(path, attempt + 1);
	}
	if (!res.ok) {
		const data = await res.json().catch(() => null);
		throw new ApiError(res.status, data?.error?.message ?? `Spotify request failed (${res.status})`);
	}
	return res.json() as Promise<T>;
}

export const getProfile = () => api<User>("/me") as Promise<User>;

export const getCurrentlyPlaying = () =>
	api<CurrentlyPlaying>("/me/player/currently-playing?additional_types=episode");

export const getArtist = (id: string) => api<Artist>(`/artists/${id}`) as Promise<Artist>;

export type TimeRange = "short_term" | "medium_term" | "long_term";

export const getTopArtists = (range: TimeRange, limit = 10) =>
	api<Page<Artist>>(`/me/top/artists?limit=${limit}&time_range=${range}`) as Promise<Page<Artist>>;

export const getTopTracks = (range: TimeRange, limit = 10) =>
	api<Page<Track>>(`/me/top/tracks?limit=${limit}&time_range=${range}`) as Promise<Page<Track>>;

export const getPlaylists = (offset = 0, limit = 50) =>
	api<Page<Playlist>>(`/me/playlists?limit=${limit}&offset=${offset}`) as Promise<Page<Playlist>>;

export const playlistTotal = (p: Playlist) => p.items?.total ?? p.tracks?.total ?? 0;

type PlaylistItem = { added_at?: string | null; item?: Track | null; track?: Track | null };

const PAGE_SIZE = 50;
// more than this at once risks Spotify's rate limit
const PAGE_CONCURRENCY = 4;

// Only what the Track type needs; full responses are several times larger.
const ARTIST_FIELDS = "id,name,external_urls";
const TRACK_FIELDS =
	"type,id,name,duration_ms,explicit,track_number,disc_number,is_local,external_ids,external_urls," +
	`artists(${ARTIST_FIELDS}),album(id,name,images,release_date,total_tracks,artists(${ARTIST_FIELDS}))`;
const PAGE_FIELDS = `total,next,items(added_at,item(${TRACK_FIELDS}),track(${TRACK_FIELDS}))`;

/** One page of a playlist's tracks; skips local files, episodes and removed tracks. */
export async function getPlaylistTracks(id: string, offset = 0) {
	const page = (await api<Page<PlaylistItem>>(
		`/playlists/${id}/items?limit=${PAGE_SIZE}&offset=${offset}&additional_types=track&fields=${encodeURIComponent(PAGE_FIELDS)}`
	)) as Page<PlaylistItem>;
	const tracks = page.items
		// `track` was renamed to `item` in February 2026; accept either
		.map((i) => ({ track: i.item ?? i.track, added_at: i.added_at ?? null }))
		.filter((i): i is { track: Track; added_at: string | null } =>
			!!i.track && i.track.type === "track" && !i.track.is_local && !!i.track.id)
		.map(({ track, added_at }): PlaylistTrack => ({ ...track, added_at }));
	return { tracks, total: page.total, nextOffset: page.next ? offset + PAGE_SIZE : null };
}

export type PlaylistPage = Awaited<ReturnType<typeof getPlaylistTracks>>;

type LoadAllOptions = {
	/** pages fetched earlier, in order from the start of the playlist */
	loaded?: PlaylistPage[];
	signal?: AbortSignal;
	onProgress?: (tracks: number) => void;
};

/** Every page of a playlist in order, fetching a few at a time. */
export async function getAllPlaylistPages(id: string, { loaded = [], signal, onProgress }: LoadAllOptions = {}) {
	const pages = [...loaded];
	let count = 0;
	const add = (index: number, page: PlaylistPage) => {
		pages[index] = page;
		count += page.tracks.length;
		onProgress?.(count);
	};
	const load = async (index: number) => {
		signal?.throwIfAborted();
		const page = await getPlaylistTracks(id, index * PAGE_SIZE);
		signal?.throwIfAborted();
		add(index, page);
	};

	loaded.forEach((page, i) => add(i, page));
	if (!pages.length) await load(0);

	const pageCount = Math.ceil(pages[0].total / PAGE_SIZE);
	let next = pages.length;
	const worker = async () => {
		while (next < pageCount) {
			try {
				await load(next++);
			} catch (e) {
				next = pageCount; // stop the other workers too
				throw e;
			}
		}
	};
	await Promise.all(Array.from({ length: PAGE_CONCURRENCY }, worker));

	// the playlist grew while loading
	while (pages.at(-1)!.nextOffset !== null) await load(pages.length);
	return pages;
}

/** All tracks of a playlist, in playlist order. */
export async function getAllPlaylistTracks(id: string, signal?: AbortSignal) {
	return (await getAllPlaylistPages(id, { signal })).flatMap((p) => p.tracks);
}
