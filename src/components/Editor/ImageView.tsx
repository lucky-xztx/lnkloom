import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import { useEffect, useState } from 'react';
import { desktop } from '../../bridge/tauri';
import { useEditorStore } from '../../stores/useEditorStore';
import { getCachedImagePreview, setCachedImagePreview } from '../../utils/imageCache';
import { draftImageSrc, isRasterDataUrl, normalizeRelativeImageSrc, remoteImageSrc, safeImageWidth } from '../../utils/pasteSanitizer';

export function ImageView({ node, selected }: NodeViewProps) {
  const path = useEditorStore((state) => state.path);
  const { src = '', alt, title, width } = node.attrs as { src: string | null; alt?: string; title?: string; width?: string };
  const source = src ?? '';
  const dimension = safeImageWidth(width ?? '');
  const draft = draftImageSrc.test(source);
  const localSrc = draft ? source : normalizeRelativeImageSrc(source);
  const scope = draft ? null : path;
  const key = JSON.stringify([scope, source]);
  const inline = isRasterDataUrl(source) || /^https:\/\//i.test(source) ? source : null;
  const cached = inline ?? (localSrc ? getCachedImagePreview(scope, localSrc) : null);
  const [loaded, setLoaded] = useState<{ key: string; url: string | null } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const url = failed === key ? null : cached ?? (loaded?.key === key ? loaded.url : null);
  const pending = !url && !cached && !!localSrc && failed !== key && loaded?.key !== key;

  useEffect(() => {
    if (cached || !localSrc || remoteImageSrc.test(source)) return;
    let cancelled = false;
    void desktop.readLocalImage(scope, localSrc).then((value) => {
      if (cancelled) return;
      if (isRasterDataUrl(value)) { setCachedImagePreview(scope, localSrc, value); setLoaded({ key, url: value }); }
      else setLoaded({ key, url: null });
    }).catch(() => { if (!cancelled) setLoaded({ key, url: null }); });
    return () => { cancelled = true; };
  }, [cached, key, scope, source, localSrc]);

  return <NodeViewWrapper as="span" className="document-image" data-selected={selected} contentEditable={false} style={dimension ? { width: dimension } : undefined}>
    {url ? <img src={url} alt={alt ?? ''} title={title ?? undefined} style={dimension ? { width: '100%' } : undefined} referrerPolicy="no-referrer" decoding="async" onError={() => setFailed(key)} />
      : <span className="image-placeholder" title={source.length < 512 ? source : undefined}>{pending ? '正在读取图片…' : '图片暂不可显示'}{alt ? ` · ${alt}` : ''}</span>}
  </NodeViewWrapper>;
}
