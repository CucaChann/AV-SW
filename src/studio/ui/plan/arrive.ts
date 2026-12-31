/** Moves the focus to the title of a screen that has just opened: it is read aloud, and Tab goes on from there. */
export const arrive = (title: HTMLElement | null) => title?.focus({ preventScroll: true });
