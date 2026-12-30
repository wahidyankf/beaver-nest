// The browser environment filter lives in the ts-test-support library, which both E2E suites share. The Playwright
// config imports it through this re-export, so the config keeps one local path.
export { browserEnvironment } from "../../../../libs/ts-test-support/src/e2e/browser-environment.mts";
