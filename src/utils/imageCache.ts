const cache = new Map<string, string>();
const maxChars = 32 * 1024 * 1024;
let size = 0;
const keyFor = (path: string | null, src: string) => JSON.stringify([path, src]);

export function getCachedImagePreview(path: string | null, src: string): string | undefined {
  const key = keyFor(path, src);
  const value = cache.get(key);
  if (value !== undefined) { cache.delete(key); cache.set(key, value); }
  return value;
}

export function setCachedImagePreview(path: string | null, src: string, value: string): void {
  if (value.length > maxChars) return;
  const key = keyFor(path, src);
  size -= cache.get(key)?.length ?? 0;
  cache.delete(key);
  cache.set(key, value);
  size += value.length;
  for (const [oldKey, oldValue] of cache) {
    if (size <= maxChars && cache.size <= 48) break;
    size -= oldValue.length;
    cache.delete(oldKey);
  }
}

export function promoteCachedImagePreviews(target: string, mapping: Record<string, string>, source: string | null = null): void {
  for (const [draft, relative] of Object.entries(mapping)) {
    const url = getCachedImagePreview(draft.startsWith('inkloom-draft://') ? null : source, draft);
    if (url) setCachedImagePreview(target, relative, url);
  }
}
