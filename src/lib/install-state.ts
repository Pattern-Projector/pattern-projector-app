/**
 * The browser's install prompt, kept until the Install button uses it. Set in main.ts when the
 * browser offers it; here so the library's buttons can read it without importing the app's entry.
 */
export const installState: { prompt: any } = { prompt: null };
