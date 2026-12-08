import { setPlaylistOffline } from '/@/renderer/features/sour/mobile/offline';
import { usePhoneStore } from '/@/renderer/features/sour/mobile/phone-store';
import { useSourStore } from '/@/renderer/features/sour/store/sour.store';

// (0.16.2) a deleted playlist leaves nothing behind: its pin in the sidebar (it opened a page that no longer
// exists) and its "keep offline" mark (which kept the offline songs from ever being tidied again)
export const forgetPlaylists = (ids: string[], serverId: string) => {
    const sour = useSourStore.getState();
    if (sour.pins.some((p) => p.kind === 'playlist' && ids.includes(p.id))) {
        sour.set({ pins: sour.pins.filter((p) => !(p.kind === 'playlist' && ids.includes(p.id))) });
    }
    const offline = usePhoneStore.getState().offlinePlaylists;
    for (const id of ids) if (offline[id]) void setPlaylistOffline(id, serverId, false);
};
