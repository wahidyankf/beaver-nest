// Unit coverage for the photo side of `js/family_chat/composer.js`: a
// photo-only draft queues with its ids and blobs, an unready photo refuses
// without touching the draft, and a refused queue restores both. The
// refusal is the guard behind the mount's bounded wait for in-flight
// uploads (`mount_attach_draft.js`): a member who presses Send while an
// upload is still flying is waited for there and queues with the photo,
// so this refusal now covers only an upload that failed or timed out.

import { describe, expect, it } from "vitest";
import { createComposer } from "../../../js/family_chat/composer.js";
import { createReplyTarget } from "../../../js/family_chat/reply_target.js";
import { asDouble } from "../../support/boundary";

type SentMessage = {
  body: string;
  replyToMessageId?: string;
  attachmentIds?: string[];
  attachmentBlobs?: unknown[];
};

type ComposerWithResult = {
  composer: ReturnType<typeof createComposer>;
  sent: SentMessage[];
};

function composerWith(sendResult: string | null): ComposerWithResult {
  const sent: SentMessage[] = [];
  const composer = createComposer({
    outbox: {
      send: (body: string, opts: Omit<SentMessage, "body"> = {}) => {
        sent.push({ body, ...opts });
        return Promise.resolve(sendResult);
      },
    },
    state: { remediationMessage: asDouble<string | null>(null) },
    replyTarget: createReplyTarget(),
  });
  return { composer, sent };
}

const readyAttachment = {
  attachmentId: "a".repeat(32),
  blob: { kind: "photo-blob" },
  ready: true,
};

describe("createComposer: photo attachments", () => {
  it("queues a photo-only draft with its attachment ids and blobs", async () => {
    const { composer, sent } = composerWith("client-id");
    const withPhotos = asDouble<{
      setAttachments(attachments: (typeof readyAttachment)[]): void;
    }>(composer);
    withPhotos.setAttachments([readyAttachment]);
    composer.type("   ");

    const result = await composer.submit();

    expect(result.queued).toBe(true);
    expect(sent).toEqual([
      {
        body: "",
        attachmentIds: ["a".repeat(32)],
        attachmentBlobs: [{ kind: "photo-blob" }],
      },
    ]);
  });
});

describe("createComposer: photo refusals", () => {
  it("refuses a draft whose photo is not ready, keeping text and photo", async () => {
    const { composer, sent } = composerWith("client-id");
    const withPhotos = asDouble<{
      setAttachments(attachments: unknown[]): void;
      draftAttachments(): unknown[];
    }>(composer);
    withPhotos.setAttachments([{ ...readyAttachment, ready: false }]);
    composer.type("Look");

    const result = await composer.submit();

    expect(result.queued).toBe(false);
    expect(result.remediation).toBe(
      "A photo could not be saved yet. Try again or remove it.",
    );
    expect(sent).toEqual([]);
    expect(composer.draft()).toBe("Look");
    expect(withPhotos.draftAttachments()).toHaveLength(1);
  });

  it("restores the photos when the outbox refuses the queue", async () => {
    const { composer } = composerWith(null);
    const withPhotos = asDouble<{
      setAttachments(attachments: (typeof readyAttachment)[]): void;
      draftAttachments(): unknown[];
    }>(composer);
    withPhotos.setAttachments([readyAttachment]);

    const result = await composer.submit();

    expect(result.queued).toBe(false);
    expect(withPhotos.draftAttachments()).toEqual([readyAttachment]);
  });
});
