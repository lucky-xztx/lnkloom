import { useEffect, useState } from 'react';
import { ai, isDesktop, type AiKeyStatus } from '../../bridge/tauri';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { aiDefaults, aiPresets, type AiLayoutPreset, type AiProvider } from '../../types/settings';
import '../../styles/ai-layout.css';

export function AiSettings() {
  const settings = useSettingsStore((state) => state.settings);
  const update = useSettingsStore((state) => state.update);
  return <>
    <label className="ai-field"><span>接口协议</span>
      <select value={settings.aiProvider} onChange={(event) => void update({ aiProvider: event.currentTarget.value as AiProvider, aiBaseUrl: '', aiModel: '' })}>
        {Object.entries(aiDefaults).map(([id, defaults]) => <option key={id} value={id}>{defaults.name}</option>)}
      </select>
    </label>
    <ConnectionFields key={settings.aiProvider} />
    <label className="ai-field"><span>首选排版方案</span>
      <select value={settings.aiDefaultPreset} onChange={(event) => void update({ aiDefaultPreset: event.currentTarget.value as AiLayoutPreset })}>
        {Object.entries(aiPresets).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select>
    </label>
    <label className="ai-field"><span>默认排版要求</span>
      <textarea key={settings.aiCustomPrompt} defaultValue={settings.aiCustomPrompt} rows={2} maxLength={1000} placeholder="例如：保留原有小节顺序。"
        onBlur={(event) => void update({ aiCustomPrompt: event.currentTarget.value })} />
    </label>
  </>;
}

function ConnectionFields() {
  const { aiProvider: provider, aiBaseUrl, aiModel } = useSettingsStore((state) => state.settings);
  const update = useSettingsStore((state) => state.update);
  const defaults = aiDefaults[provider];
  const [key, setKey] = useState('');
  const [status, setStatus] = useState<AiKeyStatus>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    if (!isDesktop) return;
    let live = true;
    setStatus(undefined);
    void ai.keyStatus({ provider, baseUrl: aiBaseUrl }).then((value) => { if (live) setStatus(value); })
      .catch(() => { /* Settings remain usable if status cannot be read. */ });
    return () => { live = false; };
  }, [provider, aiBaseUrl]);

  async function execute(action: 'save' | 'clear' | 'test') {
    const connection = { provider, baseUrl: aiBaseUrl, model: aiModel };
    const destination = aiBaseUrl || defaults.baseUrl;
    if (action === 'test' && !window.confirm(`将向 ${destination} 发送一条测试消息，不包含文档内容，可能产生费用。继续？`)) return;
    if (action === 'clear' && !window.confirm('清除当前协议的本地 API 密钥？')) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      if (action === 'test') {
        await ai.test(connection, key.trim() || undefined);
        setMessage('连接测试通过。');
      } else {
        setStatus(await ai.saveKey({ provider, baseUrl: aiBaseUrl }, action === 'clear' ? '' : key.trim()));
        setKey('');
        setMessage(action === 'clear' ? '已清除本地密钥。' : '已保存并绑定到当前接口。');
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setBusy(false);
    }
  }
  return <>
    <label className="ai-field"><span>接口地址（Base URL）</span>
      <input key={`${provider}:${aiBaseUrl}`} defaultValue={aiBaseUrl} placeholder={defaults.baseUrl} maxLength={2048} spellCheck={false}
        disabled={busy} onBlur={(event) => { if (event.currentTarget.value !== aiBaseUrl) { setKey(''); void update({ aiBaseUrl: event.currentTarget.value }); } }} />
      <small>仅 HTTPS；本机模型允许明确的环回 HTTP 地址。切换接口不会把已保存的密钥传给新地址。</small>
    </label>
    <label className="ai-field"><span>模型</span>
      <input key={`${provider}:${aiModel}`} defaultValue={aiModel} placeholder={defaults.model} maxLength={200} spellCheck={false}
        disabled={busy} onBlur={(event) => { if (event.currentTarget.value !== aiModel) void update({ aiModel: event.currentTarget.value }); }} />
    </label>
    <label className="ai-field"><span>API 密钥</span>
      <input type="password" autoComplete="off" maxLength={4096} value={key} disabled={!isDesktop || busy} placeholder={status?.masked || '输入密钥'}
        onChange={(event) => setKey(event.currentTarget.value)} />
      <small>{!isDesktop ? '浏览器预览不保存密钥或访问 AI 服务。' : status?.configured ? '当前接口已有密钥。密钥单独保存在本机配置目录，未加密。' : '当前接口没有可用的已保存密钥。密钥单独保存在本机配置目录，未加密。'}</small>
    </label>
    <div className="ai-actions">
      <button type="button" className="subtle-button" disabled={!isDesktop || busy || !key.trim()} onClick={() => void execute('save')}>保存密钥</button>
      <button type="button" className="subtle-button" disabled={!isDesktop || busy} onClick={() => void execute('clear')}>清除密钥</button>
      <button type="button" className="subtle-button" disabled={!isDesktop || busy || (!key.trim() && !status?.configured)} onClick={() => void execute('test')}>测试连接</button>
    </div>
    {(busy || message || error) && <p className="ai-message" role={error ? 'alert' : 'status'}>{error || (busy ? '处理中…' : message)}</p>}
  </>;
}
