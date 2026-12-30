// Fake Phoenix socket for the GraphQL client tests.

import { FakeChannel } from "./fake_phoenix_channel";

export class FakeSocket {
  public readonly joins: string[] = [];
  public readonly channels: FakeChannel[] = [];
  public subscriptions = 0;
  /** How often the client asked the socket to connect. */
  public connects = 0;
  /** How often the client asked the socket to disconnect. */
  public disconnects = 0;
  private readonly openListeners: (() => void)[] = [];
  private readonly closeListeners: (() => void)[] = [];

  public onOpen(listener: () => void): void {
    this.openListeners.push(listener);
  }

  public onClose(listener: () => void): void {
    this.closeListeners.push(listener);
  }

  public connect(): void {
    this.connects += 1;
  }

  public disconnect(): void {
    this.disconnects += 1;
  }

  public channel(topic: string): FakeChannel {
    const channel = new FakeChannel(topic, this);
    this.channels.push(channel);
    return channel;
  }

  /** The transport closes, as phoenix reports a dropped connection and each failed attempt after it. */
  public drop(): void {
    for (const listener of this.closeListeners) {
      listener();
    }
  }

  /** The transport opens, as phoenix does on the first connect and after every drop. */
  public open(): void {
    for (const listener of this.openListeners) {
      listener();
    }
  }
}
