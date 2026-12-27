/**
 * Whether a path names a file: no page of the shop does, but scanners ask
 * for them (`/wp-login.php`, `/.env`). Answered without asking the backend.
 */
export const isFilePath = (path: string): boolean => /\.[a-z0-9]+$/i.test(path);
