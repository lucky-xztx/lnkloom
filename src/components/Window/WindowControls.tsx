import { Copy, Maximize2, Minimize2, Minus, Square, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { isDesktop, windowActions } from '../../bridge/tauri';
import { useEditorStore } from '../../stores/useEditorStore';

export function useWindowMaximized(): boolean {
  const [maximized, setMaximized] = useState(false);
  useEffect(() => {
    if (!isDesktop) return;
    let mounted = true;
    let frame = 0;
    let revision = 0;
    function refresh() {
      const current = ++revision;
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        void windowActions.isMaximized().then((value) => {
          if (mounted && current === revision) setMaximized(value);
        }).catch(() => {});
      });
    }
    refresh();
    const listener = windowActions.onResized(refresh).then((unlisten) => {
      if (mounted) refresh();
      return unlisten;
    }).catch(() => undefined);
    return () => {
      mounted = false;
      window.cancelAnimationFrame(frame);
      void listener.then((unlisten) => unlisten?.());
    };
  }, []);
  return maximized;
}

const controls = {
  minimize: windowActions.minimize,
  maximize: windowActions.toggleMaximize,
  close: windowActions.close,
};

function handleAction(action: keyof typeof controls) {
  void controls[action]().catch(() => {
    useEditorStore.getState().showNotice('窗口操作未完成，请重试。');
  });
}

export function WindowControls({ platform, maximized }: { platform: 'windows' | 'macos'; maximized: boolean }) {
  if (!isDesktop) return null;
  const mac = platform === 'macos';
  const maximizeLabel = maximized ? '还原窗口' : '最大化窗口';
  const MaximizeIcon = mac ? (maximized ? Minimize2 : Maximize2) : (maximized ? Copy : Square);
  const minimize = <button key="minimize" type="button" className="window-control-btn window-control-minimize" aria-label="最小化窗口" title="最小化窗口"
    onClick={() => handleAction('minimize')}><Minus size={mac ? 9 : 14} aria-hidden="true" /></button>;
  const maximize = <button key="maximize" type="button" className="window-control-btn window-control-maximize" aria-label={maximizeLabel} title={maximizeLabel}
    onClick={() => handleAction('maximize')}><MaximizeIcon size={mac ? 8 : 12} aria-hidden="true" /></button>;
  const close = <button key="close" type="button" className="window-control-btn window-control-close" aria-label="关闭窗口" title="关闭窗口"
    onClick={() => handleAction('close')}><X size={mac ? 9 : 15} aria-hidden="true" /></button>;

  return <div role="group" aria-label="窗口控制" data-tauri-drag-region="false" className={mac ? 'window-controls traffic-lights' : 'window-controls'}>
    {mac ? [close, minimize, maximize] : <><span className="window-divider" aria-hidden="true" />{minimize}{maximize}{close}</>}
  </div>;
}
