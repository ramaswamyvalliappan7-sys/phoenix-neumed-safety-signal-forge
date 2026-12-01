// The application version, taken from package.json at build time (vite.config.ts `define`), so
// the number is written in one place only. It is used for the Backup_File header (task 21.1).
declare const __APP_VERSION__: string;

export const APP_VERSION: string = __APP_VERSION__;
