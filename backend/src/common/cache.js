const store = new Map();

export function cached(key, ttlMs, load) {
  const item = store.get(key);
  if (item && item.expires > Date.now()) return item.promise;
  const promise = Promise.resolve().then(load);
  store.set(key, { expires: Date.now() + ttlMs, promise });
  promise.catch(() => store.delete(key));
  return promise;
}
