import type { APIResponse } from "@playwright/test";

// The last image response a scenario requested, whichever image route served
// it. A scenario runs one step after another in its worker.
let imageResponse: APIResponse | undefined;

export function setRequestedImageResponse(response: APIResponse): void {
  imageResponse = response;
}

export function requestedImageResponse(): APIResponse {
  if (imageResponse === undefined) {
    throw new Error("The scenario has not requested an image.");
  }

  return imageResponse;
}
