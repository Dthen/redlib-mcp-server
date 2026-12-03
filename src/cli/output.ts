/**
 * Output completion. `writeAttempted` is set before the first byte so a later
 * failure can never append a replacement document. The write callback (not the
 * boolean return) proves completion; when `write()` reports backpressure we
 * additionally wait for `drain`. Each stream gets one permanent no-op error sink
 * so an EPIPE that arrives after a write settles cannot become unhandled.
 */
const guardedStreams = new WeakSet<NodeJS.WritableStream>();

export class OutputWriter {
  writeAttempted = false;
  abortedPending = false;
  private pendingFinish: ((error?: Error | null) => void) | undefined;

  constructor(private readonly stream: NodeJS.WritableStream) {
    if (!guardedStreams.has(stream)) {
      stream.on("error", () => {});
      guardedStreams.add(stream);
    }
  }

  /** Abandon an in-flight write without waiting for the peer to drain. */
  abortPending(): boolean {
    const finish = this.pendingFinish;
    if (!finish) return false;
    this.abortedPending = true;
    finish(new Error("interrupted"));
    return true;
  }

  async write(text: string): Promise<void> {
    if (this.abortedPending) throw new Error("interrupted");
    this.writeAttempted = true;
    const stream = this.stream;
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      let callbackDone = false;
      let drainDone = false;
      const onDrain = (): void => {
        drainDone = true;
        finish();
      };
      const finish = (error?: Error | null): void => {
        if (settled) return;
        if (error) {
          settled = true;
          if (this.pendingFinish === finish) this.pendingFinish = undefined;
          stream.removeListener("error", onError);
          stream.removeListener("drain", onDrain);
          reject(error);
          return;
        }
        if (!callbackDone || !drainDone) return;
        settled = true;
        if (this.pendingFinish === finish) this.pendingFinish = undefined;
        stream.removeListener("error", onError);
        stream.removeListener("drain", onDrain);
        resolve();
      };
      const onError = (error: Error): void => finish(error);
      this.pendingFinish = finish;
      stream.once("error", onError);
      try {
        const accepted = stream.write(text, (error?: Error | null) => {
          callbackDone = true;
          finish(error);
        });
        if (settled) return;
        if (accepted) {
          drainDone = true;
          finish();
        } else {
          stream.once("drain", onDrain);
        }
      } catch (error) {
        finish(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }
}
