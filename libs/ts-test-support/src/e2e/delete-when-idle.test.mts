import assert from "node:assert/strict";
import test from "node:test";
import { deleteWhenIdle } from "./delete-when-idle.mts";
import type { BusyWait, DeletingClient } from "./delete-when-idle.mts";
import { TestingControlError } from "./testing-control-error.mts";

const instanceId = "a1b2c3d4e5f6g7h8";
const HTTP_CONFLICT = 409;
const INTERVAL_MS = 250;

function busy(): Error {
  return new TestingControlError(
    "instance_busy",
    HTTP_CONFLICT,
    "a scheduler task is running",
    null,
  );
}

// A client that refuses the first `refusals` deletes with the given error, then accepts.
function clientRefusing(
  refusals: number,
  error: () => Error = busy,
): { client: DeletingClient; deletes: string[] } {
  const deletes: string[] = [];
  let remaining = refusals;
  const client: DeletingClient = {
    deleteInstance: async (id) => {
      deletes.push(id);
      if (remaining > 0) {
        remaining -= 1;
        throw error();
      }
    },
  };
  return { client, deletes };
}

function recordingWait(attempts: number): { wait: BusyWait; waits: number[] } {
  const waits: number[] = [];
  const wait: BusyWait = {
    attempts,
    intervalMs: INTERVAL_MS,
    sleep: async (ms: number) => {
      waits.push(ms);
    },
  };
  return { wait, waits };
}

await test("a delete waits while the server reports a running scheduler task, then succeeds", async () => {
  const refusals = 2;
  const attempts = 5;
  const { client, deletes } = clientRefusing(refusals);
  const { wait, waits } = recordingWait(attempts);

  await deleteWhenIdle(client, instanceId, wait);

  assert.deepEqual(deletes, [instanceId, instanceId, instanceId]);
  assert.deepEqual(waits, [INTERVAL_MS, INTERVAL_MS]);
});

await test("a delete stops waiting after the bounded attempts and rethrows the last refusal", async () => {
  const refusals = 100;
  const attempts = 3;
  const { client, deletes } = clientRefusing(refusals);
  const { wait } = recordingWait(attempts);

  await assert.rejects(
    deleteWhenIdle(client, instanceId, wait),
    /instance_busy/u,
  );

  assert.equal(deletes.length, attempts);
});

await test("a delete does not wait for a failure that is not a busy refusal", async () => {
  const attempts = 5;
  const { client, deletes } = clientRefusing(
    1,
    () => new Error("delete failed"),
  );
  const { wait, waits } = recordingWait(attempts);

  await assert.rejects(
    deleteWhenIdle(client, instanceId, wait),
    /delete failed/u,
  );

  assert.deepEqual(waits, []);
  assert.equal(deletes.length, 1);
});
