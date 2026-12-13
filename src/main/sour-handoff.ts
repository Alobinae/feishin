import { app, ipcMain } from 'electron';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs';
import path from 'path';

import log from './logger';

import { CITRUS_BUILD } from '/@/shared/citrus';

// 0.16.3: from 0.17 on, the desktop app is a new app (Tauri instead of Electron) that keeps its data in a
// new place. So that nobody has to sign in or set things up again, this version keeps a copy of what the
// page stores (settings, sign-ins, queue, background pictures; see renderer features/sour/updates/handoff.ts)
// in a file the 0.17 app reads on its first start:
//   %APPDATA%\sour-apps-handoff\sour-player.json   (citrus-player.json for Citrus Player)
// (~/.config/sour-apps-handoff on Linux, ~/Library/Application Support/sour-apps-handoff on macOS).
// Saved passwords are NOT in it: they stay encrypted in this app's settings file.
export const HANDOFF_FILE = path.join(
    app.getPath('appData'),
    'sour-apps-handoff',
    CITRUS_BUILD ? 'citrus-player.json' : 'sour-player.json',
);

interface Handoff {
    at?: string;
    indexedDB?: Record<string, unknown>;
    localStorage?: Record<string, string>;
    partial?: boolean;
}

const readOld = (): Handoff | null => {
    try {
        return JSON.parse(readFileSync(HANDOFF_FILE, 'utf8')) as Handoff;
    } catch {
        return null;
    }
};

ipcMain.on('sour-handoff-write', (event, json: unknown) => {
    // the page is told how a full save went (it shows "your things are saved" once, and tries again sooner
    // after a save that didn't work); not while closing, when there is no page left to tell
    let tell = false;
    const answer = (ok: boolean) => {
        if (!tell) return;
        try {
            if (!event.sender.isDestroyed()) event.sender.send('sour-handoff-saved', ok);
        } catch {
            // the window went away meanwhile
        }
    };
    if (typeof json !== 'string') return;
    if (json.length > 200_000_000) {
        tell = true;
        return answer(false);
    }
    try {
        let data = JSON.parse(json) as Handoff;
        tell = !data.partial;
        // a quick save while the app closes carries only the settings: keep the pictures and queue
        // from the last full save
        if (data.partial) {
            const old = readOld();
            if (old) data = { ...old, at: data.at, localStorage: data.localStorage };
            delete data.partial;
        }
        // (only this account on the computer may read it: the copy holds the sign-ins the app keeps)
        mkdirSync(path.dirname(HANDOFF_FILE), { mode: 0o700, recursive: true });
        const tmp = `${HANDOFF_FILE}.tmp`;
        writeFileSync(
            tmp,
            JSON.stringify({
                ...data,
                appVersion: app.getVersion(),
                userData: app.getPath('userData'),
            }),
            { mode: 0o600 },
        );
        renameSync(tmp, HANDOFF_FILE);
        answer(true);
    } catch (error) {
        log.warn(`Could not save the handoff file: ${String(error)}`);
        answer(false);
    }
});
