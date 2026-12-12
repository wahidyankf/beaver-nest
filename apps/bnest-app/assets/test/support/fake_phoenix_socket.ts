// Fake Phoenix socket for the GraphQL client tests.

import { FakeChannel } from "./fake_phoenix_channel";

export class FakeSocket {
  readonly joins: string[] = [];
  readonly channels: FakeChannel[] = [];
  subscriptions = 0;
  private readonly openListeners: Array<() => void> = [];

  onOpen(callback: () => void): void {
    this.openListeners.push(callback);
  }

  connect(): void {}

  disconnect(): void {}

  channel(topic: string): FakeChannel {
    const channel = new FakeChannel(topic, this);
    this.channels.push(channel);
    return channel;
  }

  /** The transport opens, as phoenix does on the first connect and after every drop. */
  open(): void {
    for (const listener of this.openListeners) listener();
  }
}
