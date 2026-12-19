export declare const CONTINUATION_PROMPT: string;
export declare const RESUMED_REPLY_HOLD_MS: number;
export declare function holdMsFor(
  prompt: string,
  reply: Readonly<{ holdMs?: number; prefix?: string; text?: string }>,
  slot?: string,
): number | undefined;
