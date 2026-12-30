// The page global verify-liveview.mjs reads inside the browser: the Phoenix
// app bundle assigns its LiveSocket to window.liveSocket.

export interface LiveSocket {
  connect: () => void;
  disconnect: () => void;
}

declare global {
  var liveSocket: LiveSocket;
}
