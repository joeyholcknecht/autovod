import { invoke } from "@tauri-apps/api/core";
import type { Checked, Prepared, Store } from "./transfer.mts";

/** Native storage for transfers. Paths stay on this device and are never sent to peers. */
export const nativeStore: Store = {
  prepare: (path) => invoke<Prepared>("transfer_prepare", { path }),
  frame: async (token, id, index) =>
    new Uint8Array(
      await invoke<ArrayBuffer>("transfer_frame", { token, id, index }),
    ),
  release: (token) => invoke("transfer_release", { token }),
  check: (dir, name, size, sha256) =>
    invoke<Checked>("transfer_check", { dir, name, size, sha256 }),
  open: (dir, id, name, size, sha256) =>
    invoke<number>("transfer_open", { dir, id, name, size, sha256 }),
  write: (frame) => invoke<number>("transfer_write", frame),
  finish: (id) => invoke<string>("transfer_finish", { id }),
  abort: (id, discard) => invoke("transfer_abort", { id, discard }),
};
