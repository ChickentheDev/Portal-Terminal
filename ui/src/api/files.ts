// Wrappers for planned dev3 file-tree commands. Rust is not wired yet.
// `files_list` is lazy: one directory level per call; expand a dir by passing its path.
import { inTauri, invoke } from './transport';
import { mockFilesList } from './mock';
import type { FileEntry } from './types';

export const filesList = (args: { cwd: string; path?: string }): Promise<FileEntry[]> =>
  inTauri() ? invoke('files_list', args) : mockFilesList(args);
