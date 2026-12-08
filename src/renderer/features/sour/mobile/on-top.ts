// (0.16.2) Is a sheet, a menu or a pop-over open right now? Used by the phone's Back (it closes that first) and
// by Now Playing (Escape then belongs to the thing on top). Only what can be seen counts: Mantine keeps a
// dialog's root, and some pop-overs, in the page while they are closed.
const ON_TOP =
    '.mantine-Modal-content, .mantine-Drawer-content, [class*="context-menu-module-content"], .mantine-Popover-dropdown, .mantine-Menu-dropdown';

// the one on top (the last one opened comes last in the page)
export const onTop = (): HTMLElement | null => {
    let top: HTMLElement | null = null;
    for (const el of document.querySelectorAll<HTMLElement>(ON_TOP)) {
        const box = el.getBoundingClientRect();
        if (box.width > 0 && box.height > 0) top = el;
    }
    return top;
};

export const somethingOnTop = (): boolean => !!onTop();

// Would the thing on top miss an Escape that starts at this element? Sheets, dialogs and menus hear the key
// anywhere in the window. A pop-over (the sleep timer) only hears it when it starts inside the pop-over, or on
// the box that owns it (a select marks itself while its list is open).
export const deafTo = (top: HTMLElement, from: Element | null): boolean =>
    top.classList.contains('mantine-Popover-dropdown') &&
    !top.contains(from) &&
    from?.getAttribute?.('data-mantine-stop-propagation') !== 'true';
