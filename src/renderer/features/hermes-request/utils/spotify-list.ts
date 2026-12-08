// (0.16.2) Spotify playlists with more than 100 songs. Spotify shows apps only the first 100 songs of a
// playlist, so a longer one comes in another way: in the Spotify app on a computer its songs are selected and
// copied (Ctrl+A, Ctrl+C), which puts one song link per line on the clipboard, and that is pasted into the
// request box - in one go or in parts. Hermes Music 3.17.2 takes such a list as ONE request.

const TRACK =
    /(?:open\.spotify\.com\/(?:intl-[a-z-]+\/)?(?:embed\/)?track\/|spotify:track:)([A-Za-z0-9]{22})/gi;

// what Hermes Music takes in one request
export const LIST_MAX = 2000;

export const HOW_TO_PASTE =
    'open the playlist in the Spotify app on a computer, click one of its songs, press Ctrl+A, then Ctrl+C (Cmd on a Mac), and paste here';

export const spotifyTrackIds = (text: string) => [
    ...new Set([...String(text || '').matchAll(TRACK)].map((m) => m[1])),
];

const songs = (n: number) => `${n.toLocaleString('en-US')} ${n === 1 ? 'song' : 'songs'}`;

// the part of the list that goes out in the next request (what stays behind is never a single song: a list
// needs two)
export const nextBatch = (list: string[]) =>
    list.slice(0, list.length === LIST_MAX + 1 ? LIST_MAX - 1 : LIST_MAX);

// Adds pasted songs to the list so far: the list after it, and what to say about the paste. The list may grow
// past what one request takes: it then goes out in parts (see nextBatch), and what is left stays in the list.
export const addToList = (list: string[], pasted: string[]) => {
    const have = new Set(list);
    const fresh = pasted.filter((id) => !have.has(id));
    const known = pasted.length - fresh.length;
    const next = [...list, ...fresh];
    let message: string;
    if (!fresh.length) {
        message =
            pasted.length === 1
                ? 'That song is already in the list.'
                : `Those ${songs(pasted.length)} are already in the list.`;
    } else if (next.length > LIST_MAX) {
        // (the same numbers as the button next to it: 2,001 songs go out as 1,999 and 2)
        const out = nextBatch(next).length;
        message = `The most in one request is ${LIST_MAX.toLocaleString('en-US')}: the first ${out.toLocaleString('en-US')} go out first, the other ${(next.length - out).toLocaleString('en-US')} stay here for the next request.`;
    } else if (list.length) {
        message = `Added ${songs(fresh.length)}${known ? ` (${known.toLocaleString('en-US')} ${known === 1 ? 'was' : 'were'} already in the list)` : ''}. Paste again to add more.`;
    } else {
        message = 'Paste again to add more: Spotify may copy a long playlist in parts.';
    }
    return { list: next, message };
};

export const OLD_HERMES_LIST =
    'Update Hermes Music to request a pasted list: it needs 3.17.2 or newer (in Umbrel: App Store → Hermes Music → Update)';

export const requestList = async (base: string, ids: string[], by?: string, profile?: string) => {
    const res = await fetch(`${base}/api/requests/list`, {
        body: JSON.stringify({ by, ids, profile }),
        headers: { 'content-type': 'application/json' },
        method: 'POST',
    });
    const json = await res.json().catch(() => null);
    if (!res.ok) {
        // a Hermes Music from before pasted lists doesn't know this address
        const old = res.status === 404 && (!json || json.error === 'not found');
        throw new Error(
            old ? OLD_HERMES_LIST : json?.error || `Hermes Music returned ${res.status}`,
        );
    }
    return (json || {}) as { id?: string; queued?: number; status?: string };
};

export interface CutInfo {
    cut?: boolean;
    listed?: number;
    note?: string;
    status: string;
    total?: number;
}

// what Hermes Music before 3.17.2 wrote under a playlist Spotify only showed part of
const OLD_CUT = /Spotify only shows the first 100 songs of a playlist/;

// a request that brought nothing: everything it listed (or the one song) was in the library already
export const nothingNew = (r: CutInfo) =>
    r.status === 'done' && /^(nothing new|0 added|already in the library)/.test(r.note || '');

// The words under a playlist request Spotify only showed the start of, or null. Not cut off like the other
// notes: this is the line that says where the rest of the playlist went and how to get it.
export const cutNotice = (r: CutInfo) => {
    const old = !r.cut && OLD_CUT.test(r.note || '');
    if (!r.cut && !old) return null;
    const listed = r.listed || 100;
    const head =
        r.total && r.total > listed
            ? `Only the first ${listed} of ${r.total.toLocaleString('en-US')} songs.`
            : `Only the first ${listed} songs: this playlist may have more.`;
    return `${head} Spotify shows apps no more than 100 songs of a playlist${
        nothingNew(r) ? ', and it can take hours to show a change to one' : ''
    }. To get them all: ${HOW_TO_PASTE}.`;
};

// a request's note without the part cutNotice says in full
export const shortNote = (r: CutInfo) => {
    if (!r.note || !cutNotice(r)) return r.note;
    return (
        r.note.split(/(?:^| - )(?:first \d+ of \d+ songs: |Spotify only shows )/)[0].trim() ||
        undefined
    );
};
