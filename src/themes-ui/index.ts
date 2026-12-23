/**
 * Custom theme manager (A32): list, preview, create, import / export (.ntmtheme.xml), duplicate
 * (settings only for game themes), delete, and apply themes to holes. Themes are 'backdrop' assets
 * in the user's library (src/core/themes-custom).
 */
export { openThemeManager, mountThemeManager, type ThemeManagerOptions, type ThemeManagerHandle } from './manager';
export { openThemeEditor, bandWindow, type ThemeEditorOptions } from './editor';
export * from './model';
