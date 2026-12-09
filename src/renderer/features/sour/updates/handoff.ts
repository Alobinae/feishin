import isElectron from 'is-electron';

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

// one picture or value bigger than this stays behind (the file is read in one piece by 0.17)
const MAX_VALUE = 40 * 1024 * 1024;

const toBase64 = (bytes: Uint8Array): string => {
    let out = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
        out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    return btoa(out);
};

// IndexedDB values can be pictures (Blob/File), bytes or dates; JSON can't hold those, so they are
// written as tagged objects ({ __sourBlob, type, name }, { __sourBytes }, { __sourDate }) that 0.17 turns back
const pack = async (value: unknown): Promise<unknown> => {
    if (value instanceof Blob) {
        if (value.size > MAX_VALUE) return undefined;
        const bytes = new Uint8Array(await value.arrayBuffer());
        return {
            __sourBlob: toBase64(bytes),
            name: value instanceof File ? value.name : undefined,
            type: value.type,
        };
    }
    if (value instanceof ArrayBuffer) return { __sourBytes: toBase64(new Uint8Array(value)) };
    if (ArrayBuffer.isView(value)) {
        return {
            __sourBytes: toBase64(new Uint8Array(value.buffer, value.byteOffset, value.byteLength)),
        };
    }
    if (value instanceof Date) return { __sourDate: value.toISOString() };
    if (Array.isArray(value)) return Promise.all(value.map(pack));
    if (value && typeof value === 'object') {
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(value)) out[k] = await pack(v);
        return out;
    }
    if (typeof value === 'string' && value.length > MAX_VALUE) return undefined;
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
            const packed = await pack(values[i]);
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

let busy = false;
export const saveHandoff = async () => {
    if (busy) return;
    busy = true;
    try {
        const indexed: Record<string, unknown> = {};
        for (const { db, store } of STORES) {
            try {
                indexed[`${db}/${store}`] = await readStore(db, store);
            } catch {
                // a store that can't be read stays behind; the rest still goes
            }
        }
        send({
            at: new Date().toISOString(),
            format: 'sour-handoff',
            indexedDB: indexed,
            localStorage: readLocal(),
            origin: location.origin,
            v: 1,
        });
    } finally {
        busy = false;
    }
};

if (isElectron() && window.api?.ipc) {
    setTimeout(() => void saveHandoff(), 8000);
    setInterval(() => void saveHandoff(), 10 * 60 * 1000);
    // closing: there's no time to read IndexedDB, so only the settings go (merged with the last full save)
    window.addEventListener('pagehide', () => {
        send({ at: new Date().toISOString(), localStorage: readLocal(), partial: true });
    });
}
