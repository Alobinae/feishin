import isElectron from 'is-electron';
import { useSyncExternalStore } from 'react';

// 0.16.3: Sour Player 0.17 is a new desktop app (Tauri instead of Electron) that keeps its data in a new
// place. This keeps a copy of everything the page stores - settings, sign-ins (the server tokens already
// kept in local storage; never passwords), the queue, background pictures - in a file the main process
// writes (main/sour-handoff.ts), so 0.17 starts signed in and set up exactly like this app.
// Saved now and then while the app is open, and the settings again when it closes.

// the IndexedDB stores the app uses: idb-keyval's default (the queue, home background) and Sour's own
// (the Sour Stage background)
const STORES = [
    { db: 'keyval-store', store: 'keyval' },
    { db: 'sour-player', store: 'kv' },
];

// one picture or value bigger than this stays behind (the file is read in one piece by 0.17). A Home
// background can be up to 60 MB
const MAX_VALUE = 64 * 1024 * 1024;

// A picture is turned into text by the browser itself, off the page's own work (a big animated background
// took seconds the other way, with the whole window standing still), and only once: the text is kept for as
// long as the picture stays the same.
const blobText = new Map<string, { sig: string; text: string }>();
const blobToBase64 = (blob: Blob): Promise<string> =>
    new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
            // ("data:<type>;base64,<text>"; an empty picture can come as a bare "data:")
            const url = String(reader.result);
            const comma = url.lastIndexOf(',');
            resolve(comma < 0 ? '' : url.slice(comma + 1));
        };
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
    });
// what a save holds, in short (a picture counts by its size, name and date, not by its content): two saves
// with the same marks hold the same things
let marks: string[] = [];
const blobSig = (blob: Blob) =>
    `${blob.size}|${blob.type}|${blob instanceof File ? `${blob.name}|${blob.lastModified}` : ''}`;

const toBase64 = (bytes: Uint8Array): string => {
    let out = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
        out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    return btoa(out);
};

// IndexedDB values can be pictures (Blob/File), bytes or dates; JSON can't hold those, so they are
// written as tagged objects ({ __sourBlob, type, name }, { __sourBytes }, { __sourDate }) that 0.17 turns back
// (where: which stored value this is, for the kept text of an unchanged picture)
const pack = async (value: unknown, where: string): Promise<unknown> => {
    if (value instanceof Blob) {
        if (value.size > MAX_VALUE) return undefined;
        const sig = blobSig(value);
        marks.push(where, sig);
        let kept = blobText.get(where);
        if (kept?.sig !== sig) {
            kept = { sig, text: await blobToBase64(value) };
            blobText.set(where, kept);
        }
        return {
            __sourBlob: kept.text,
            name: value instanceof File ? value.name : undefined,
            type: value.type,
        };
    }
    if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) {
        const bytes =
            value instanceof ArrayBuffer
                ? new Uint8Array(value)
                : new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
        const text = toBase64(bytes);
        marks.push(where, text);
        return { __sourBytes: text };
    }
    if (value instanceof Date) {
        marks.push(where, value.toISOString());
        return { __sourDate: value.toISOString() };
    }
    if (Array.isArray(value)) return Promise.all(value.map((v, i) => pack(v, `${where}/${i}`)));
    if (value && typeof value === 'object') {
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(value)) out[k] = await pack(v, `${where}/${k}`);
        return out;
    }
    if (typeof value === 'string' && value.length > MAX_VALUE) return undefined;
    marks.push(where, typeof value === 'string' ? value : String(value));
    return value;
};

const readStore = async (db: string, store: string): Promise<Record<string, unknown>> => {
    // only open databases that exist: opening a missing one would create it empty and break the app's
    // own first open of it later
    const known = await indexedDB.databases?.();
    if (!known?.some((d) => d.name === db)) return {};
    const conn = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open(db);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
    try {
        if (!conn.objectStoreNames.contains(store)) return {};
        const [keys, values] = await new Promise<[IDBValidKey[], unknown[]]>((resolve, reject) => {
            const os = conn.transaction(store).objectStore(store);
            const k = os.getAllKeys();
            const v = os.getAll();
            v.onsuccess = () => resolve([k.result, v.result]);
            v.onerror = () => reject(v.error);
        });
        const out: Record<string, unknown> = {};
        for (let i = 0; i < keys.length; i += 1) {
            if (typeof keys[i] !== 'string') continue;
            const packed = await pack(values[i], `${db}/${store}/${keys[i] as string}`);
            if (packed !== undefined) out[keys[i] as string] = packed;
        }
        return out;
    } finally {
        conn.close();
    }
};

const readLocal = (): Record<string, string> => {
    const out: Record<string, string> = {};
    for (let i = 0; i < localStorage.length; i += 1) {
        const key = localStorage.key(i);
        if (key === null) continue;
        const value = localStorage.getItem(key);
        if (value !== null) out[key] = value;
    }
    return out;
};

const send = (data: object) => window.api?.ipc?.send('sour-handoff-write', JSON.stringify(data));

// the marks of the last full save, and how big that save was
let lastSaved = '';
let lastSize = 0;
let busy = false;
export const saveHandoff = async () => {
    if (busy) return;
    busy = true;
    try {
        marks = [];
        const indexed: Record<string, unknown> = {};
        for (const { db, store } of STORES) {
            try {
                indexed[`${db}/${store}`] = await readStore(db, store);
            } catch {
                // a store that can't be read stays behind; the rest still goes
            }
        }
        const local = readLocal();
        // nothing changed since the last one: nothing to write
        const now = `${marks.join('\u0001')}\u0002${JSON.stringify(local)}`;
        // (the kept text of a picture that is gone is let go)
        const here = new Set(marks);
        for (const where of blobText.keys()) if (!here.has(where)) blobText.delete(where);
        marks = [];
        if (now === lastSaved) return;
        const json = JSON.stringify({
            at: new Date().toISOString(),
            format: 'sour-handoff',
            indexedDB: indexed,
            localStorage: local,
            origin: location.origin,
            v: 1,
        });
        lastSaved = now;
        lastSize = json.length;
        // more than the main process takes (two enormous pictures): not sent, and not built again until
        // something changes
        if (json.length > 200_000_000) return;
        window.api?.ipc?.send('sour-handoff-write', json);
        // (no answer at all means the answer can't reach the page, not that the save failed: the note
        // still comes)
        const sent = (sends += 1);
        setTimeout(() => {
            if (sent > answered && !saved) {
                saved = true;
                changed();
            }
        }, 30_000);
    } finally {
        busy = false;
    }
};

// ---------- the one-time note: "your things are saved for 0.17" ----------
// Shown once a copy has really been written, until the person presses Got it.
const TOLD = 'sour-handoff-told';
let saved = false;
let sends = 0;
let answered = 0;
const watchers = new Set<() => void>();
const changed = () => watchers.forEach((fn) => fn());
const wasTold = () => {
    try {
        return localStorage.getItem(TOLD) === '1';
    } catch {
        return true;
    }
};
const watch = (fn: () => void) => {
    watchers.add(fn);
    return () => {
        watchers.delete(fn);
    };
};
export const useHandoffNote = () => {
    const show = useSyncExternalStore(watch, () => saved && !wasTold());
    return {
        dismiss: () => {
            try {
                localStorage.setItem(TOLD, '1');
            } catch {
                // nowhere to remember it: it goes for this run only
                saved = false;
            }
            changed();
        },
        show,
    };
};

if (isElectron() && window.api?.ipc) {
    window.api.ipc.on('sour-handoff-saved', (_event: unknown, ok: unknown) => {
        answered = sends;
        if (ok === true) {
            saved = true;
            changed();
        } else {
            // not written: the next round tries again, and soon
            lastSaved = '';
            lastSize = 0;
        }
    });
    // every 10 minutes; once an hour when the copy is big (a large background picture), as writing it takes
    // a moment each time
    const again = () => {
        void saveHandoff().finally(() => {
            setTimeout(again, (lastSize > 20_000_000 ? 60 : 10) * 60 * 1000);
        });
    };
    setTimeout(again, 8000);
    // closing: there's no time to read IndexedDB, so only the settings go (merged with the last full save)
    window.addEventListener('pagehide', () => {
        send({ at: new Date().toISOString(), localStorage: readLocal(), partial: true });
    });
}
