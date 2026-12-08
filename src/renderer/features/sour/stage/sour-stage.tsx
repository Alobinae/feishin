import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { type CSSProperties, useEffect, useMemo, useRef, useState } from 'react';
import { create } from 'zustand';

import styles from './sour-stage.module.css';

import { useItemImageUrl } from '/@/renderer/components/item-image/item-image';
import { ContextMenuController } from '/@/renderer/features/context-menu/context-menu-controller';
import { useGroupPlayStore } from '/@/renderer/features/group-play/store/group-play.store';
import {
    SourVideo,
    useVideoView,
    useVideoWindow,
    VideoBackdrop,
} from '/@/renderer/features/hermes-video/components/music-video-button';
import { useHermesUrl } from '/@/renderer/features/hermes-video/store/hermes-video.store';
import { lyricsQueries } from '/@/renderer/features/lyrics/api/lyrics-api';
import { useWordLyrics, wordCuesFor } from '/@/renderer/features/lyrics/api/word-lyrics';
import { MobileFullscreenPlayerBottomControls } from '/@/renderer/features/player/components/mobile-fullscreen-player-bottom-controls';
import { MobileFullscreenPlayerControls } from '/@/renderer/features/player/components/mobile-fullscreen-player-controls';
import { MobileFullscreenPlayerProgress } from '/@/renderer/features/player/components/mobile-fullscreen-player-progress';
import { SleepTimerButton } from '/@/renderer/features/player/components/sleep-timer-button';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { socialApi } from '/@/renderer/features/sour/api/social-api';
import { avatarUrl } from '/@/renderer/features/sour/api/sour-api';
import { useCustom, useStageBackground } from '/@/renderer/features/sour/components/customize';
import { StageCredits } from '/@/renderer/features/sour/components/extras104';
import { openProfile } from '/@/renderer/features/sour/components/people';
import { favoritesThemeId } from '/@/renderer/features/sour/components/playlist-theme';
import { hue, ProfileAvatar } from '/@/renderer/features/sour/components/profile-bits';
import { isNativeApp } from '/@/renderer/features/sour/mobile/android';
import { deafTo, onTop } from '/@/renderer/features/sour/mobile/on-top';
import { usePhoneStore } from '/@/renderer/features/sour/mobile/phone-store';
import { PhoneVolume } from '/@/renderer/features/sour/mobile/phone-tabs';
import {
    type Ambience,
    AMBIENCES,
    LIGHTNING_EVENT,
    stormy,
    unlockAmbience,
    useAmbience,
} from '/@/renderer/features/sour/stage/ambience';
import {
    clearLoop,
    setLoopPoint,
    setSpeedPreset,
    SPEEDS,
    useLoop,
} from '/@/renderer/features/sour/stage/loop';
import { PeelOff } from '/@/renderer/features/sour/stage/peel-off';
import { usePlayContext } from '/@/renderer/features/sour/stage/play-context';
import { type ReverbKind, REVERBS, useReverb } from '/@/renderer/features/sour/stage/reverb';
import { Scene, SCENES } from '/@/renderer/features/sour/stage/scenes';
import {
    KaraokeLine,
    type Line,
    LyricsTools,
    restoreKaraokeVolume,
    useSharedLyricOffset,
} from '/@/renderer/features/sour/stage/stage-lyrics';
import { useLineTranslations } from '/@/renderer/features/sour/stage/translate';
import {
    type SourLook,
    useMyProfile,
    useSourProfiles,
    useSourStore,
} from '/@/renderer/features/sour/store/sour.store';
import { getReason } from '/@/renderer/features/sour/utils/reasons';
import { VersionPill } from '/@/renderer/features/sour/versions/version-picker';
import { useSongVideo } from '/@/renderer/features/sour/versions/version-video';
import { useOriginalShift } from '/@/renderer/features/sour/versions/versions';
import {
    makeLevels,
    readLevels,
    useLevelSource,
} from '/@/renderer/features/sour/visualizer/levels';
import {
    SourVisualizer,
    VISUALIZER_STYLES,
} from '/@/renderer/features/sour/visualizer/sour-visualizer';
import { useFastAverageColor } from '/@/renderer/hooks';
import { useIsMobile } from '/@/renderer/hooks/use-is-mobile';
import { AppRoute } from '/@/renderer/router/routes';
import { usePlaybackType } from '/@/renderer/store';
import {
    usePlayerSong,
    usePlayerSpeed,
    usePlayerStatus,
    usePlayerStoreBase,
} from '/@/renderer/store/player.store';
import { usePlayerTimestamp } from '/@/renderer/store/timestamp.store';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { Icon } from '/@/shared/components/icon/icon';
import { SegmentedControl } from '/@/shared/components/segmented-control/segmented-control';
import { Select } from '/@/shared/components/select/select';
import { LibraryItem, type SynchronizedLyrics } from '/@/shared/types/domain-types';
import { PlayerType } from '/@/shared/types/types';
import { PlayerStatus } from '/@/shared/types/types';

export const useStage = create<{ open: boolean }>(() => ({ open: false }));

export const useStageOpen = () => useStage((s) => s.open);

const PlayContextWatcher = () => {
    const song = usePlayerSong();
    const last = useRef<string | undefined>(undefined);
    useEffect(() => {
        const before = last.current;
        last.current = song?._uniqueId;
        if (!song) return;
        const queue = usePlayerStoreBase.getState().getQueue().items;
        if (before && queue.some((q) => q._uniqueId === before)) return; // same queue as before
        // a playlist was just started from somewhere (its card, the sidebar, a right-click...)
        if (Date.now() - usePlayContext.getState().at < 15000) return;
        const match = window.location.hash.match(/\/playlists\/([^/?#]+)/);
        // started from your Favorites page: your own Favorites theme
        const fav = /\/favorites/.test(window.location.hash) && favoritesThemeId();
        usePlayContext.setState({
            at: 0,
            playlistId: match ? decodeURIComponent(match[1]) : fav || null,
        });
    }, [song]);
    return null;
};

export const toggleStage = (open = !useStage.getState().open) => {
    useStage.setState({ open });
    document.documentElement.classList.toggle('sour-stage-open', open);
};
// dev builds only: for local tests
if (import.meta.env.DEV) (window as any).__sourStage = { toggleStage };

const LRC = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?]/g;

// lyrics from the shared lyrics query, as timed lines (or plain lines without times)
const hapticsOn = () => usePhoneStore.getState().settings.haptics && isNativeApp();

export const toLines = (lyrics: unknown): { lines: Line[]; synced: boolean } => {
    if (Array.isArray(lyrics)) {
        const lines = (lyrics as SynchronizedLyrics)
            .filter((l) => typeof l?.startMs === 'number')
            .map((l) => ({
                cues: l.cueLines?.flatMap((c) =>
                    (c.words ?? []).map((w) => ({
                        endMs: w.endMs,
                        startMs: w.startMs,
                        text: w.text,
                    })),
                ),
                startMs: l.startMs,
                text: l.text,
            }));
        return { lines, synced: true };
    }
    if (typeof lyrics !== 'string' || !lyrics.trim()) return { lines: [], synced: false };
    const timed: Line[] = [];
    for (const raw of lyrics.split(/\r?\n/)) {
        const stamps = [...raw.matchAll(LRC)];
        const text = raw.replace(LRC, '').trim();
        for (const m of stamps) {
            const ms =
                Number(m[1]) * 60000 + Number(m[2]) * 1000 + Number((m[3] || '0').padEnd(3, '0'));
            timed.push({ startMs: ms, text });
        }
    }
    if (timed.length) return { lines: timed.sort((a, b) => a.startMs - b.startMs), synced: true };
    return {
        lines: lyrics
            .split(/\r?\n/)
            .filter((l) => l.trim())
            .map((text) => ({ startMs: -1, text })),
        synced: false,
    };
};

const fmt = (s: number) => {
    const v = Math.max(0, Math.floor(s));
    return `${Math.floor(v / 60)}:${String(v % 60).padStart(2, '0')}`;
};

const StageView = () => {
    const song = usePlayerSong();
    const status = usePlayerStatus();
    const timestamp = usePlayerTimestamp();
    const speed = usePlayerSpeed();
    const look = useSourStore((s) => s.look);
    const setLook = useSourStore((s) => s.setLook);
    const me = useSourStore((s) => s.me);
    const myProfile = useMyProfile().data;
    const perks = myProfile?.perks ?? [];
    // a perk look someone doesn't have (once their profile is known) shows as the lemon bars
    const perkStyle = VISUALIZER_STYLES.find((v) => v.id === look.visualizer)?.perk;
    const visualizer =
        perkStyle && myProfile && !perks.includes(perkStyle) ? 'bars' : look.visualizer;
    const profiles = useSourProfiles().data ?? [];
    const hermes = useHermesUrl();
    const group = useGroupPlayStore((s) => s.state);
    const loop = useLoop();
    const [flipped, setFlipped] = useState(false);
    // phones: the Stage is the full screen player too (its controls, and lyrics that can be hidden)
    const phone = useIsMobile();
    // Stormy night: lightning flickers in the Stage, as bright as the strike is close (the thunder follows)
    const ambience = useAmbience((s) => s.kind);
    const reverb = useReverb((s) => s.kind);
    const playbackType = usePlaybackType();
    const [flash, setFlash] = useState({ n: 0, power: 0.6, x: 70 });
    useEffect(() => {
        const on = (e: Event) => {
            const d = (e as CustomEvent<{ power?: number; x?: number }>).detail ?? {};
            setFlash((f) => ({ n: f.n + 1, power: d.power ?? 0.6, x: d.x ?? 70 }));
        };
        window.addEventListener(LIGHTNING_EVENT, on);
        return () => window.removeEventListener(LIGHTNING_EVENT, on);
    }, []);
    // the computer app: the Stage starts under the window's own title bar, so the window can still be
    // dragged, minimised and closed while it's open (it used to cover the bar)
    const [barBottom, setBarBottom] = useState(0);
    useEffect(() => {
        if (phone) {
            setBarBottom(0);
            return undefined;
        }
        const measure = () => {
            const bar = document.querySelector('[class*="window-bar-module-window-bar"]');
            const bottom = bar ? Math.round(bar.getBoundingClientRect().bottom) : 0;
            setBarBottom(bottom > 0 && bottom < 80 ? bottom : 0);
        };
        measure();
        window.addEventListener('resize', measure);
        return () => window.removeEventListener('resize', measure);
    }, [phone]);
    const [phoneLyrics, setPhoneLyrics] = useState(true);
    const touch = useRef<null | { x: number; y: number }>(null);
    const controls = usePlayer();
    const [soulPlay, setSoulPlay] = useState(false);
    // playing from a playlist with its own background picture (playlist Theme): that picture is
    // the Stage's backdrop instead of the blurred cover
    const contextPlaylist = usePlayContext((s) => s.playlistId);
    const themes = useQuery({
        enabled: !!hermes && !!contextPlaylist,
        queryFn: async () => {
            const res = await fetch(`${hermes}/api/playlist-themes`);
            const json = res.ok ? await res.json() : [];
            return (Array.isArray(json) ? json : []) as {
                focusX?: number;
                focusY?: number;
                id: string;
                image: number;
                zoom?: number;
            }[];
        },
        queryKey: ['sour-playlist-themes', hermes],
        retry: false,
        staleTime: 60000,
    }).data;
    const themed = themes?.find((t) => t.id === contextPlaylist && t.image);
    const stageBg = useStageBackground();
    const backdrop = themed
        ? `${hermes}/api/playlist-themes/${encodeURIComponent(themed.id)}/image?v=${themed.image}`
        : stageBg; // or your own picture (Sour Studio > Customize)
    const [tilt, setTilt] = useState({ x: 0, y: 0 });
    // Cover or Video: the song's music video (from Hermes Music) in place of the cover
    const view = useVideoView((s) => s.view);
    const videoBlur = useVideoView((s) => s.blur);
    const { data: stageVideo } = useSongVideo(song);
    const showVideo = view === 'video' && !!stageVideo && !!song;
    // "Behind": the music video plays behind the cover and lyrics (blurred or sharp)
    const behind = view === 'behind' && !!stageVideo && !!song;
    const stageLayout = useCustom().stageLayout;
    // one video at a time: the small window closes while the Stage shows it
    useEffect(() => {
        if (showVideo || behind) useVideoWindow.setState({ floating: false });
    }, [behind, showVideo]);
    const coverWrap = useRef<HTMLDivElement>(null);
    const lyricsBox = useRef<HTMLDivElement>(null);
    const playing = status === PlayerStatus.PLAYING;

    const cover = useItemImageUrl({
        id: song?.imageId || undefined,
        itemType: LibraryItem.SONG,
        type: 'fullScreenPlayer',
    });
    const { background } = useFastAverageColor({
        algorithm: 'dominant',
        src: cover || null,
        srcLoaded: true,
    });
    const color = background || 'rgb(60, 50, 20)';

    const { data, isFetched: lyricsFetched } = useQuery(
        lyricsQueries.songLyrics(
            {
                options: { enabled: !!song?.id },
                query: { songId: song?.id || '' },
                serverId: song?._serverId || '',
            },
            song,
        ),
    );
    const sourness = useQuery({
        enabled: !!hermes && !!song?.id,
        queryFn: () => socialApi.sourness(hermes, song?.id || ''),
        queryKey: ['sour-sourness', hermes, song?.id],
        retry: false,
    }).data;
    const notes = useQuery({
        enabled: !!hermes && !!song?.id,
        queryFn: () => socialApi.notes(hermes, song?.id || ''),
        queryKey: ['sour-song-notes', hermes, song?.id],
        retry: false,
    }).data;
    const selected = data?.selected as null | undefined | { lyrics?: unknown };
    // word-by-word timing from Hermes Music (its timed lines when the song has none of its own)
    const wordQuery = useWordLyrics(song);
    const wordLines = wordQuery.data;
    const { lines, synced } = useMemo(() => {
        const base = toLines(selected?.lyrics);
        if (!wordLines) return base;
        if (!base.synced) {
            return {
                lines: wordLines.map((w) => ({
                    cues: w.words.map(([startMs, endMs, text]) => ({ endMs, startMs, text })),
                    startMs: w.start,
                    text: w.text,
                })),
                synced: true,
            };
        }
        if (base.lines.some((l) => l.cues?.length)) return base;
        const cues = wordCuesFor(base.lines, wordLines);
        if (!cues) return base;
        return {
            lines: base.lines.map((l, i) => (cues[i]?.length ? { ...l, cues: cues[i] } : l)),
            synced: true,
        };
    }, [selected, wordLines]);
    // the lyrics' own offset plus the fix saved for this song on Hermes Music
    const sharedOffset = useSharedLyricOffset(song ?? undefined);
    // (0.15) a version of the song: the lyrics are timed to the original
    const version = useOriginalShift(song);
    const offset =
        (data?.selectedOffsetMs ?? 0) +
        sharedOffset -
        (version.inStep ? Math.round(version.shift * 1000) : 0);
    // karaoke stays off by itself for songs without lyrics
    const noLyrics = lyricsFetched && !wordQuery.isLoading && lines.length === 0;
    const nowMs = timestamp * 1000 + offset;
    let current = -1;
    if (synced)
        for (let i = 0; i < lines.length; i++) if (lines[i].startMs <= nowMs + 150) current = i;

    useEffect(() => {
        setFlipped(false);
    }, [song?._uniqueId]);

    // a new song: the old cover peels off the new one (not when it's the same cover)
    const [peel, setPeel] = useState<null | { id: string; src: string }>(null);
    const shown = useRef<{ id?: string; src?: null | string }>({});
    useEffect(() => {
        const before = shown.current;
        shown.current = { id: song?._uniqueId, src: cover };
        if (!song || !before.id || before.id === song._uniqueId) return;
        if (before.src && before.src !== cover && !look.stageVinyl && !look.reducedMotion) {
            setPeel({ id: song._uniqueId, src: before.src });
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [song?._uniqueId, cover]);

    // keep the sung line in the middle
    useEffect(() => {
        const box = lyricsBox.current;
        const el = box?.querySelector<HTMLElement>(`[data-line="${current}"]`);
        if (box && el)
            box.scrollTo({
                behavior: 'smooth',
                top: el.offsetTop - box.clientHeight / 2 + el.clientHeight / 2,
            });
    }, [current]);

    // the cover gives a little bump on every beat
    useLevelSource();
    useEffect(() => {
        const levels = makeLevels();
        let frame = 0;
        let pulse = 0;
        let shown = -1;
        let last = 0;
        let lastBuzz = 0;
        const tick = (now: number) => {
            frame = requestAnimationFrame(tick);
            if (now - last < 33) return;
            last = now;
            readLevels(levels, now);
            pulse = levels.beat ? 1 : pulse * 0.78;
            if (pulse < 0.01) pulse = 0;
            // phones: feel the beat (Settings > Phone)
            if (levels.beat && hapticsOn() && now - lastBuzz > 220) {
                lastBuzz = now;
                navigator.vibrate?.(18);
            }
            if (coverWrap.current && Math.abs(pulse - shown) > 0.02) {
                shown = pulse;
                coverWrap.current.style.setProperty('--beat', pulse.toFixed(2));
            }
        };
        frame = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(frame);
    }, []);

    useEffect(() => {
        // (0.16.2) Escape belongs to whatever is on top: a sheet or menu opened from here closes first (on
        // phones Back sends one Escape, and it closed the sheet and Now Playing together). What is on top, and
        // whether it hears this key, is judged as the key arrives: by the time it has gone round, that thing
        // may already be gone (a select's list has closed, and its box no longer says that it owned one). A
        // pop-over that can't hear this key doesn't count - Now Playing closes, as it always did
        const taken = (e: KeyboardEvent) => {
            const top = onTop();
            return !!top && !deafTo(top, e.target as Element | null);
        };
        let held: boolean | null = null;
        const before = (e: KeyboardEvent) => {
            if (e.key === 'Escape') held = taken(e);
        };
        const onKey = (e: KeyboardEvent) => {
            if (e.key !== 'Escape') return;
            const theirs = held ?? taken(e);
            held = null;
            if (theirs) return;
            toggleStage(false);
        };
        window.addEventListener('keydown', before, true);
        window.addEventListener('keydown', onKey);
        return () => {
            window.removeEventListener('keydown', before, true);
            window.removeEventListener('keydown', onKey);
        };
    }, []);

    const duration = (song?.duration || 0) / 1000;
    const remaining = duration - timestamp;
    const player = usePlayerStoreBase.getState();
    const queue = player.getQueue().items;
    const at = queue.findIndex((x) => x._uniqueId === song?._uniqueId);
    const next = at >= 0 ? queue[at + 1] : undefined;
    const groupSong = group && !group.ended ? group.queue[group.index] : undefined;
    const addedBy = groupSong && groupSong.id === song?.id ? groupSong.by : null;
    const why = getReason(song?.id) ?? (addedBy ? `Added by ${addedBy} in ${group?.name}` : null);
    const sameSong = profiles.filter(
        (p) => p.id !== me?.id && p.online && p.listening?.id === song?.id,
    );
    const fans = profiles
        .map((p) => ({ p, plays: p.stats?.topSongs.find((t) => t.id === song?.id)?.plays ?? 0 }))
        .filter((x) => x.plays > 0)
        .sort((a, b) => b.plays - a.plays)
        .slice(0, 5);
    const orbit = (
        group && !group.ended
            ? group.members.map((m) => ({ id: m.profile, name: m.name }))
            : sameSong.map((p) => ({ id: p.id, name: p.name }))
    ).map((m) => {
        const prof = profiles.find((p) => p.id === m.id);
        return {
            color: `hsl(${hue(m.name)} 60% 50%)`,
            image: prof ? avatarUrl(hermes, prof) : null,
            name: m.name,
        };
    });
    const speedId = SPEEDS.find((s) => Math.abs(s.speed - speed) < 0.01)?.id ?? 'normal';
    const subtitle = synced && current >= 0 ? lines[current]?.text : undefined;

    const translated = useLineTranslations(song, lines);
    return (
        <div
            className={clsx(styles.stage, {
                [styles.phone]: phone,
                [styles.phoneNoLyrics]: phone && !phoneLyrics,
            })}
            data-stage-layout={stageLayout}
            style={
                {
                    '--stage-color': color,
                    ...(barBottom ? { top: barBottom } : {}),
                } as CSSProperties
            }
        >
            {behind && stageVideo ? (
                <VideoBackdrop blur={videoBlur} key={stageVideo.videoId} video={stageVideo} />
            ) : backdrop ? (
                <div
                    className={styles.backdrop}
                    style={{
                        backgroundImage: `url("${backdrop}")`,
                        backgroundPosition: `${themed?.focusX ?? 50}% ${themed?.focusY ?? 50}%`,
                        transform:
                            (themed?.zoom ?? 100) > 100
                                ? `scale(${(themed?.zoom ?? 100) / 100})`
                                : undefined,
                        transformOrigin: `${themed?.focusX ?? 50}% ${themed?.focusY ?? 50}%`,
                    }}
                />
            ) : (
                cover && <StageGlow src={cover} />
            )}
            <Scene className={styles.scene} scene={look.stageScene} />
            {flash.n > 0 && stormy(ambience) && (
                <div
                    className={styles.lightning}
                    key={flash.n}
                    style={{ '--power': flash.power, '--x': `${flash.x}%` } as CSSProperties}
                />
            )}
            <div className={styles.toolbar}>
                {phone && (
                    <button
                        aria-label="Close the Sour Stage"
                        className={styles.tool}
                        onClick={() => toggleStage(false)}
                        type="button"
                    >
                        <Icon icon="arrowDownS" />
                    </button>
                )}
                <SegmentedControl
                    aria-label="Cover or video"
                    data={[
                        { label: 'Cover', value: 'cover' },
                        { disabled: !stageVideo, label: 'Video', value: 'video' },
                        { disabled: !stageVideo, label: 'Behind', value: 'behind' },
                    ]}
                    onChange={(v) =>
                        useVideoView.setState({ view: v as 'behind' | 'cover' | 'video' })
                    }
                    size="xs"
                    value={showVideo ? 'video' : behind ? 'behind' : 'cover'}
                />
                {behind && (
                    <button
                        className={clsx(styles.tool, { [styles.on]: videoBlur })}
                        onClick={() => useVideoView.setState({ blur: !videoBlur })}
                        title="Blur the video behind (or show it sharp)"
                        type="button"
                    >
                        Blur
                    </button>
                )}
                <Select
                    aria-label="Scene"
                    data={SCENES.map((s) => ({ label: s.label, value: s.id }))}
                    onChange={(v) => v && setLook({ stageScene: v as SourLook['stageScene'] })}
                    size={phone ? 'xs' : 'sm'}
                    value={look.stageScene}
                    w={phone ? 130 : 160}
                />
                <Select
                    aria-label="Visualizer"
                    data={VISUALIZER_STYLES.filter((v) => !v.perk || perks.includes(v.perk)).map(
                        (v) => ({ label: v.label, value: v.id }),
                    )}
                    onChange={(v) => v && setLook({ visualizer: v as SourLook['visualizer'] })}
                    size={phone ? 'xs' : 'sm'}
                    value={visualizer}
                    w={phone ? 130 : 150}
                />
                <SegmentedControl
                    data={[
                        { label: 'Centred', value: 'centered' },
                        { label: 'Huge', value: 'huge' },
                        { label: 'Karaoke', value: 'karaoke' },
                    ]}
                    onChange={(v) => setLook({ lyricStyle: v as SourLook['lyricStyle'] })}
                    size="xs"
                    value={look.lyricStyle}
                />
                {/* lyrics text size */}
                <button
                    className={styles.tool}
                    onClick={() =>
                        setLook({ lyricScale: Math.max(0.7, (look.lyricScale ?? 1) - 0.1) })
                    }
                    title="Smaller lyrics"
                    type="button"
                >
                    A-
                </button>
                <button
                    className={styles.tool}
                    onClick={() =>
                        setLook({ lyricScale: Math.min(1.8, (look.lyricScale ?? 1) + 0.1) })
                    }
                    title="Bigger lyrics"
                    type="button"
                >
                    A+
                </button>
                {visualizer === 'soul' && (
                    <button
                        className={clsx(styles.tool, { [styles.on]: soulPlay })}
                        onClick={() => setSoulPlay((on) => !on)}
                        title={
                            soulPlay
                                ? 'Let the SOUL dodge by itself'
                                : 'Play as the SOUL (arrow keys or WASD; hits do nothing)'
                        }
                        type="button"
                    >
                        <Icon icon="favorite" />
                    </button>
                )}
                <button
                    className={clsx(styles.tool, { [styles.on]: look.stageVinyl })}
                    onClick={() => setLook({ stageVinyl: !look.stageVinyl })}
                    title="Spinning vinyl"
                    type="button"
                >
                    <Icon icon="disc" />
                </button>
                {phone && <SleepTimerButton />}
                {!phone && (
                    <button
                        aria-label="Close the Sour Stage"
                        className={styles.tool}
                        onClick={() => toggleStage(false)}
                        title="Close (Esc)"
                        type="button"
                    >
                        <Icon icon="x" />
                    </button>
                )}
            </div>

            {showVideo && stageVideo && song && (
                <div className={styles['video-main']}>
                    <div className={styles['video-box']}>
                        <SourVideo
                            artist={song.artistName}
                            key={stageVideo.videoId}
                            subtitle={subtitle}
                            title={song.name}
                            variant="stage"
                            video={stageVideo}
                        />
                    </div>
                    <div className={styles.titles}>
                        <VersionPill className={styles['stage-pill']} />
                        <div className={styles.title}>{song.name}</div>
                        <div className={styles.artist}>{song.artistName}</div>
                    </div>
                </div>
            )}
            <StageCredits />
            <div className={styles.main} style={showVideo ? { display: 'none' } : undefined}>
                <div className={styles.left}>
                    <div
                        className={styles.coverWrap}
                        onMouseLeave={() => setTilt({ x: 0, y: 0 })}
                        onMouseMove={(e) => {
                            const r = e.currentTarget.getBoundingClientRect();
                            setTilt({
                                x: ((e.clientX - r.left) / r.width - 0.5) * 12,
                                y: ((e.clientY - r.top) / r.height - 0.5) * -12,
                            });
                        }}
                        // phones: swipe the cover left/right to skip, down to close, up for the queue
                        onTouchEnd={(e) => {
                            if (!phone || !touch.current) return;
                            const t = e.changedTouches[0];
                            const dx = t.clientX - touch.current.x;
                            const dy = t.clientY - touch.current.y;
                            touch.current = null;
                            if (Math.max(Math.abs(dx), Math.abs(dy)) < 50) return;
                            if (Math.abs(dx) > Math.abs(dy)) {
                                if (dx < 0) controls.mediaNext(false);
                                else controls.mediaPrevious(false);
                            } else if (dy > 0) toggleStage(false);
                            else {
                                toggleStage(false);
                                window.location.hash = AppRoute.NOW_PLAYING;
                            }
                        }}
                        onTouchStart={(e) => {
                            touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
                        }}
                        ref={coverWrap}
                    >
                        <button
                            aria-label={flipped ? 'Show the cover' : 'Show the song details'}
                            className={clsx(styles.card, { [styles.flipped]: flipped })}
                            onClick={() => setFlipped((f) => !f)}
                            style={
                                look.stageVinyl || flipped
                                    ? undefined
                                    : { transform: `rotateY(${tilt.x}deg) rotateX(${tilt.y}deg)` }
                            }
                            type="button"
                        >
                            <div
                                className={clsx(styles.front, {
                                    [styles.spinning]: look.stageVinyl && playing,
                                    [styles.vinyl]: look.stageVinyl,
                                })}
                            >
                                {cover ? (
                                    <img alt="" src={cover} />
                                ) : (
                                    <Icon icon="itemSong" size="xl" />
                                )}
                                {look.stageVinyl && <span className={styles.hole} />}
                            </div>
                            {peel && peel.id === song?._uniqueId && !flipped && (
                                <PeelOff
                                    key={peel.id}
                                    onDone={() => setPeel(null)}
                                    src={peel.src}
                                />
                            )}
                            <div className={styles.back}>
                                <div className={styles.backTitle}>{song?.name}</div>
                                <div>{song?.artistName}</div>
                                <div className={styles.muted}>{song?.album}</div>
                                <dl className={styles.facts}>
                                    {!!song?.releaseYear && (
                                        <>
                                            <dt>Year</dt>
                                            <dd>{song.releaseYear}</dd>
                                        </>
                                    )}
                                    {!!song?.trackNumber && (
                                        <>
                                            <dt>Track</dt>
                                            <dd>
                                                {song.trackNumber}
                                                {song.discNumber > 1
                                                    ? ` (disc ${song.discNumber})`
                                                    : ''}
                                            </dd>
                                        </>
                                    )}
                                    {!!song?.genres?.length && (
                                        <>
                                            <dt>Genre</dt>
                                            <dd>{song.genres.map((g) => g.name).join(', ')}</dd>
                                        </>
                                    )}
                                    {!!song?.bpm && (
                                        <>
                                            <dt>Tempo</dt>
                                            <dd>{song.bpm} bpm</dd>
                                        </>
                                    )}
                                    <dt>Your plays</dt>
                                    <dd>{song?.playCount ? song.playCount : 'New to you'}</dd>
                                    {sourness && sourness.score !== null && (
                                        <>
                                            <dt>Sourness</dt>
                                            <dd title="How often the group skips it on the radio">
                                                {sourness.score}%{' '}
                                                {sourness.score < 15
                                                    ? '(loved)'
                                                    : sourness.score > 50
                                                      ? '(often skipped)'
                                                      : ''}
                                            </dd>
                                        </>
                                    )}
                                    {addedBy && (
                                        <>
                                            <dt>Added by</dt>
                                            <dd>{addedBy}</dd>
                                        </>
                                    )}
                                </dl>
                                {fans.length > 0 && (
                                    <div className={styles.fans}>
                                        Friends who play it a lot:{' '}
                                        {fans.map((f) => `${f.p.name} (${f.plays})`).join(', ')}
                                    </div>
                                )}
                                {!!notes?.length && (
                                    <div className={styles.fans}>
                                        {notes.slice(0, 3).map((n) => (
                                            <div key={n.id}>
                                                📌 <b>{n.fromName}:</b> {n.text}
                                            </div>
                                        ))}
                                    </div>
                                )}
                                <div className={styles.muted}>Click to flip back</div>
                            </div>
                        </button>
                    </div>
                    <div className={styles.titles}>
                        <VersionPill className={styles['stage-pill']} />
                        <div className={styles.title}>{song?.name ?? 'Nothing playing'}</div>
                        <div className={styles.artist}>{song?.artistName}</div>
                        {why && <div className={styles.why}>{why}</div>}
                    </div>
                    {phone && (
                        <div className={styles.phoneControls}>
                            <MobileFullscreenPlayerProgress currentSong={song} />
                            <MobileFullscreenPlayerControls currentSong={song} />
                            <PhoneVolume />
                        </div>
                    )}
                    <div className={styles.loopRow}>
                        <SegmentedControl
                            data={SPEEDS.map((s) => ({ label: s.label, value: s.id }))}
                            onChange={setSpeedPreset}
                            size="xs"
                            value={speedId}
                        />
                        <SegmentedControl
                            data={AMBIENCES.map((a) => ({ label: a.label, value: a.id }))}
                            onChange={(v) => {
                                unlockAmbience();
                                useAmbience.setState({ kind: v as Ambience });
                            }}
                            size="xs"
                            value={ambience}
                        />
                        <SegmentedControl
                            data={REVERBS.map((r) => ({ label: r.label, value: r.id }))}
                            disabled={playbackType !== PlayerType.WEB}
                            onChange={(v) => useReverb.setState({ kind: v as ReverbKind })}
                            size="xs"
                            title={
                                playbackType !== PlayerType.WEB
                                    ? 'Reverb needs the built-in player (Settings > Playback > Audio player)'
                                    : 'Reverb'
                            }
                            value={reverb}
                        />
                        <button
                            className={clsx(styles.tool, { [styles.on]: loop.a !== null })}
                            onClick={() => setLoopPoint('a')}
                            title="Loop from here (A)"
                            type="button"
                        >
                            A
                        </button>
                        <button
                            className={clsx(styles.tool, { [styles.on]: loop.b !== null })}
                            onClick={() => setLoopPoint('b')}
                            title="Loop until here (B)"
                            type="button"
                        >
                            B
                        </button>
                        {(loop.a !== null || loop.b !== null) && (
                            <button
                                className={styles.tool}
                                onClick={clearLoop}
                                title="Stop looping"
                                type="button"
                            >
                                <Icon icon="x" />
                            </button>
                        )}
                        {loop.a !== null && (
                            <span className={styles.muted}>
                                {fmt(loop.a)} {loop.b !== null ? `- ${fmt(loop.b)}` : '- pick B'}
                            </span>
                        )}
                    </div>
                </div>

                <div className={styles.lyricsColumn}>
                    {translated.isError && (
                        <div className={styles.translation}>{translated.error.message}</div>
                    )}
                    <LyricsTools
                        karaoke={look.lyricStyle === 'karaoke'}
                        noLyrics={noLyrics}
                        offsetMs={offset}
                        song={song}
                        version={version}
                    />
                    <div
                        className={clsx(styles.lyrics, styles[look.lyricStyle])}
                        ref={lyricsBox}
                        style={{ zoom: look.lyricScale ?? 1 }}
                    >
                        {lines.length === 0 && (
                            <div className={styles.noLyrics}>No lyrics for this song</div>
                        )}
                        {look.lyricStyle === 'huge' && synced ? (
                            <div className={styles.hugeLine}>
                                <KaraokeLine
                                    line={lines[Math.max(0, current)] ?? { startMs: 0, text: '' }}
                                    next={lines[current + 1]}
                                    offsetMs={offset}
                                />
                            </div>
                        ) : (
                            lines.map((line, i) => (
                                <div
                                    className={clsx(styles.line, {
                                        [styles.current]: i === current,
                                        [styles.past]: synced && i < current,
                                    })}
                                    data-line={i}
                                    key={`${i}-${line.startMs}`}
                                >
                                    {synced && i === current ? (
                                        <KaraokeLine
                                            line={line}
                                            next={lines[i + 1]}
                                            offsetMs={offset}
                                        />
                                    ) : (
                                        line.text || '♪'
                                    )}
                                    {translated.data?.[i] && line.text && (
                                        <div className={styles.translation}>
                                            {translated.data[i]}
                                        </div>
                                    )}
                                </div>
                            ))
                        )}
                    </div>
                </div>
            </div>

            <div className={styles.bottom}>
                <div
                    className={clsx(styles.viz, {
                        [styles.vizTall]: visualizer === 'soul' || visualizer === 'lightning',
                    })}
                >
                    <SourVisualizer
                        colors={[color]}
                        coverUrl={cover}
                        people={orbit}
                        soulPlay={soulPlay}
                        style={visualizer}
                    />
                </div>
                {phone && (
                    <MobileFullscreenPlayerBottomControls
                        isLyricsActive={phoneLyrics}
                        isQueueActive={false}
                        onToggleContextMenu={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            if (!song) return;
                            ContextMenuController.call({
                                cmd: { items: [song], type: LibraryItem.SONG },
                                event: e,
                            });
                        }}
                        onToggleLyrics={() => setPhoneLyrics((on) => !on)}
                        onToggleQueue={() => {
                            toggleStage(false);
                            window.location.hash = AppRoute.NOW_PLAYING;
                        }}
                    />
                )}
                <div className={styles.info}>
                    {sameSong.length > 0 && (
                        <span className={styles.friends}>
                            {sameSong.slice(0, 5).map((p) => (
                                <button
                                    className={styles.friend}
                                    key={p.id}
                                    onClick={() => openProfile(p)}
                                    title={`${p.name} is playing this too`}
                                    type="button"
                                >
                                    <ProfileAvatar profile={p} size={26} />
                                </button>
                            ))}
                            <span className={styles.muted}>also listening</span>
                        </span>
                    )}
                    {next && remaining > 0 && remaining <= 15 && (
                        <span className={styles.countdown}>
                            Next: {next.name} in {fmt(remaining)}
                        </span>
                    )}
                </div>
            </div>
        </div>
    );
};

export const SourStage = () => {
    const open = useStage((s) => s.open);
    useEffect(() => {
        restoreKaraokeVolume(); // in case the app was closed in the middle of karaoke
    }, []);
    return (
        <>
            <PlayContextWatcher />
            {open && <StageView />}
        </>
    );
};

export const SourStageButton = () => (
    <ActionIcon
        icon="sparkles"
        iconProps={{ size: 'lg' }}
        onClick={(e) => {
            e.stopPropagation();
            toggleStage();
        }}
        size="sm"
        tooltip={{ label: 'Sour Stage: full screen now playing (Ctrl+Alt+V)', openDelay: 0 }}
        variant="subtle"
    />
);

// the cover, 24 by 24 pixels, stretched over the Stage: a soft glow that costs nothing to draw (a canvas
// can show a picture from the music server even when it can't read its pixels)
const StageGlow = ({ src }: { src: string }) => {
    const ref = useRef<HTMLCanvasElement>(null);
    useEffect(() => {
        const img = new Image();
        img.onload = () => {
            const ctx = ref.current?.getContext('2d');
            if (!ctx) return;
            ctx.clearRect(0, 0, 24, 24);
            ctx.drawImage(img, 0, 0, 24, 24);
        };
        img.src = src;
        return () => {
            img.onload = null;
        };
    }, [src]);
    return <canvas aria-hidden className={styles.glow} height={24} ref={ref} width={24} />;
};
