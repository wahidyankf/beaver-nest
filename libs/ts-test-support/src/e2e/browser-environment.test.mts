import assert from "node:assert/strict";
import test from "node:test";
import { browserEnvironment } from "./browser-environment.mts";

const SECRET_LENGTH = 64;
const secret = "a".repeat(SECRET_LENGTH);

await test("gives browsers every variable except the test-control secret", () => {
  const environment = {
    BNEST_TEST_CONTROL_SECRET: secret,
    HOME: "/synthetic/e2e-runner",
    PATH: "/usr/bin",
    UNSET: undefined,
  };

  assert.deepEqual(browserEnvironment(environment), {
    HOME: "/synthetic/e2e-runner",
    PATH: "/usr/bin",
  });
});

await test("leaves the process environment unchanged so the server and steps keep the secret", () => {
  const environment = { BNEST_TEST_CONTROL_SECRET: secret, PATH: "/usr/bin" };

  browserEnvironment(environment);

  assert.equal(environment.BNEST_TEST_CONTROL_SECRET, secret);
});
