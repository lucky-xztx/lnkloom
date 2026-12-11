import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import { useEffect, useState } from 'react';
import { desktop } from '../../bridge/tauri';
import { useEditorStore } from '../../stores/useEditorStore';
import { getCachedImagePreview, setCachedImagePreview } from '../../utils/imageCache';
import { draftImageSrc, isRasterDataUrl, remoteImageSrc } from '../../utils/pasteSanitizer';

export function ImageView({ node, selected }: NodeViewProps) {
  const path = useEditorStore((state) => state.path);
  const { src, alt, title } = node.attrs as { src: string; alt?: string; title?: string };
  const scope = draftImageSrc.test(src) ? null : path;
  const key = JSON.stringify([scope, src]);
  const inline = isRasterDataUrl(src) || /^https:\/\//i.test(src) ? src : null;
  const cached = inline ?? (remoteImageSrc.test(src) ? null : getCachedImagePreview(scope, src));
  const [loaded, setLoaded] = useState<{ key: string; url: string | null } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const url = failed === key ? null : cached ?? (loaded?.key === key ? loaded.url : null);
  const pending = !url && !cached && !remoteImageSrc.test(src) && failed !== key && loaded?.key !== key;

  useEffect(() => {
    if (cached || remoteImageSrc.test(src)) return;
    let cancelled = false;
    void desktop.readLocalImage(scope, src).then((value) => {
      if (cancelled) return;
      if (isRasterDataUrl(value)) { setCachedImagePreview(scope, src, value); setLoaded({ key, url: value }); }
      else setLoaded({ key, url: null });
    }).catch(() => { if (!cancelled) setLoaded({ key, url: null }); });
    return () => { cancelled = true; };
  }, [cached, key, scope, src]);

  return <NodeViewWrapper as="span" className="document-image" data-selected={selected} contentEditable={false}>
    {url ? <img src={url} alt={alt ?? ''} title={title ?? undefined} referrerPolicy="no-referrer" decoding="async" onError={() => setFailed(key)} />
      : <span className="image-placeholder" title={src.length < 512 ? src : undefined}>{pending ? '正在读取图片…' : '图片暂不可显示'}{alt ? ` · ${alt}` : ''}</span>}
  </NodeViewWrapper>;
}
