// The request shapes the worker harness and its cache double share: the event request a page or worker sends, and
// how a request maps to the pathname the fixture server answers.

export const ORIGIN = "https://bnest.test";

export interface EventRequest {
  url: string;
  method: string;
  mode: RequestMode;
  credentials: RequestCredentials;
}

export type Input = RequestInfo | URL | EventRequest;

export function isRequestLike(input: Input): input is Request | EventRequest {
  return typeof input === "object" && "url" in input && "method" in input;
}

export function pathnameOf(input: Input): string {
  const url = isRequestLike(input) ? input.url : String(input);
  return new URL(url, ORIGIN).pathname;
}
