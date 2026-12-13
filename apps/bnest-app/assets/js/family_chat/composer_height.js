// The composer height arithmetic now lives with the shared composer keys in
// `chat_keys.js` (both rooms fit their boxes through the one installer);
// this module re-exports it under the path existing imports use.

export {
  composerHeightFor,
  fitComposerInput,
  lengthToPx,
} from "../chat_keys.js";
