import assert from "node:assert/strict";
import test from "node:test";

import { ResumableSessionStore } from "./continuity-contract.mjs";

await test("two clients resume the same ordered state without duplicating a cutover command", () => {
  const store = new ResumableSessionStore();
  const first = store.apply("family-game", "client-a-1", { move: "one" });
  const nearCutover = store.apply("family-game", "client-b-1", { move: "two" });
  const retried = store.apply("family-game", "client-b-1", { move: "two" });
  assert.deepEqual(retried, nearCutover);

  // The retry is not applied again, so the second command keeps sequence 2.
  const cutoverSequence = 2;
  const clientA = store.resume("family-game", first.sequence);
  const clientB = store.resume("family-game", 0);
  assert.equal(clientA.version, cutoverSequence);
  assert.deepEqual(clientA.snapshot, clientB.snapshot);
  assert.deepEqual(
    clientA.events.map(({ sequence }) => sequence),
    [cutoverSequence],
  );
  assert.deepEqual(
    clientB.events.map(({ sequence }) => sequence),
    [1, cutoverSequence],
  );
});

await test("ten clients across three groups preserve ordered state through three release cycles", () => {
  const clientTotal = 10;
  const groupTotal = 3;
  const releaseCycles = 3;
  const store = new ResumableSessionStore();
  const clients = Array.from({ length: clientTotal }, (_, index) => ({
    acknowledged: 0,
    id: `client-${index + 1}`,
    sessionId: `group-${(index % groupTotal) + 1}`,
  }));

  for (let release = 1; release <= releaseCycles; release += 1) {
    for (const client of clients) {
      const commandId = `${client.id}-release-${release}`;
      const event = store.apply(client.sessionId, commandId, { release });
      assert.deepEqual(
        store.apply(client.sessionId, commandId, { release }),
        event,
      );
      client.acknowledged = event.sequence;
    }

    for (const client of clients) {
      const resumed = store.resume(client.sessionId, client.acknowledged);
      assert.deepEqual(
        resumed.events.map(({ sequence }) => sequence),
        Array.from(
          { length: resumed.version - client.acknowledged },
          (_, index) => client.acknowledged + index + 1,
        ),
      );
      assert.equal(resumed.snapshot.at(-1)?.sequence, resumed.version);
      assert.deepEqual(
        resumed.snapshot.map(({ sequence }) => sequence),
        Array.from({ length: resumed.version }, (_, index) => index + 1),
      );
      client.acknowledged = resumed.version;
      assert.equal(
        store.resume(client.sessionId, client.acknowledged).events.length,
        0,
      );
    }
  }
});
