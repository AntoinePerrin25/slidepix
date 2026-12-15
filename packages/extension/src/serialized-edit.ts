const queues = new Map<string, Promise<unknown>>();

/** Run replacements for one document one at a time. Different documents stay independent. */
export function enqueueDocumentEdit<T>(key: string, work: () => Promise<T>): Promise<T> {
  const previous = queues.get(key) ?? Promise.resolve();
  const run = previous.catch(() => undefined).then(work);
  queues.set(key, run);
  return run.finally(() => {
    if (queues.get(key) === run) queues.delete(key);
  });
}
