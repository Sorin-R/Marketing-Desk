/**
 * Waits for an answer, but never longer than the signal allows.
 * Google's library passes the signal on through requests that nothing holds. When Node.js cleans up its memory in the middle of a long wait,
 * the signal gets lost, and the library would wait for ever. So the signal is heard here too.
 */
export async function heed<T>(signal: AbortSignal, work: PromiseLike<T>): Promise<T> {
  let stop!: () => void;
  const stopped = new Promise<never>((_, no) => {
    stop = () => no(signal.reason);
    if (signal.aborted) stop();
    else signal.addEventListener("abort", stop, { once: true });
  });
  try {
    return await Promise.race([work, stopped]);
  } finally {
    signal.removeEventListener("abort", stop);
  }
}
