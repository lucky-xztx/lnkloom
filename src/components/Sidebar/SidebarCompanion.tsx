import { CornerDownLeft, Pause, Play, RefreshCw, RotateCcw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { formatQuoteMarkdown, getDailyQuoteIndex, writingQuotes } from '../../data/quotes';
import { useEditorStore } from '../../stores/useEditorStore';
import { useSettingsStore } from '../../stores/useSettingsStore';

const sessionSeconds = 25 * 60;
const replies = ['摸到一只墨灵。', '喵。继续写，我在。', '今天也值得好好落笔。', '小憩一下，墨水不会跑。', '下一句，慢慢来。'];
type Mood = 'typing' | 'saved' | 'petted';

function Cat({ reaction, focusing }: { reaction: Mood | null; focusing: boolean }) {
  return <svg viewBox="0 0 64 48" fill="none" aria-hidden="true" className={reaction === 'petted' || reaction === 'saved' ? 'pet-reaction' : undefined}>
    <ellipse cx="33" cy="42" rx="23" ry="3.2" fill="var(--ink-accent-soft)" />
    <path d="M46 39c13 4 17-6 12-11-3-3-8-2-10 1" stroke="var(--ink-fg)" strokeWidth="2.4" strokeLinecap="round" />
    <path d="M13 25 11 7q1-3 4-1l11 8q7-2 13 0l10-8q3-2 4 1l-2 18q2 16-18 16T13 25Z" fill="var(--ink-surface)" stroke="var(--ink-fg)" strokeWidth="2.2" strokeLinejoin="round" />
    <path d="m15 10 8 6-7 4Zm34 0-8 6 7 4Z" fill="var(--ink-accent)" opacity=".36" />
    <path d="M14 27l-5-1m6 5-5 1m39-5 5-1m-6 5 5 1" stroke="var(--ink-fg)" strokeWidth="1.4" strokeLinecap="round" />
    {focusing || reaction === 'petted'
      ? <path d="M21 27q2-4 5 0m12 0q3-4 5 0" stroke="var(--ink-fg)" strokeWidth="1.8" strokeLinecap="round" />
      : <><circle cx="24" cy="26" r="1.9" fill="var(--ink-fg)" /><circle cx="40" cy="26" r="1.9" fill="var(--ink-fg)" /></>}
    <path d="m30 30 2 1.5L34 30m-2 1.5q-2 4-5 1.5m5-1.5q2 4 5 1.5" stroke="var(--ink-accent-ink)" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
  </svg>;
}

function DeskPet({ visible }: { visible: boolean }) {
  const [reaction, setReaction] = useState<Mood | null>(null);
  const [reply, setReply] = useState(0);
  const [seconds, setSeconds] = useState(sessionSeconds);
  const [deadline, setDeadline] = useState<number | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const running = deadline !== null;
  const nextReply = useRef(0);
  const reactionRef = useRef<Mood | null>(null);
  function react(mood: Mood, duration: number) {
    reactionRef.current = mood;
    setReaction(mood);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => { reactionRef.current = null; setReaction(null); }, duration);
  }
  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => {
    if (!visible) return;
    let lastTyping = -Infinity;
    return useEditorStore.subscribe((state, previous) => {
      if (state.documentId !== previous.documentId) return;
      if ((state.feedback !== previous.feedback && /^已(?:另存|导出)/.test(state.feedback ?? '')) ||
        (previous.dirty && !state.dirty && previous.busy && state.content === state.savedContent)) {
        react('saved', 2800);
        return;
      }
      const now = performance.now();
      const edited = state.dirty && (!previous.dirty || state.content !== previous.content || state.richMetrics !== previous.richMetrics);
      if (!edited || now - lastTyping < 350 || (reactionRef.current !== null && reactionRef.current !== 'typing')) return;
      lastTyping = now;
      react('typing', 2200);
    });
  }, [visible]);
  useEffect(() => {
    if (deadline === null) return;
    const tick = () => {
      const remaining = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setSeconds(remaining);
      if (!remaining) {
        setDeadline(null);
        react('saved', 2800);
        useEditorStore.getState().showFeedback('25 分钟专注完成。休息一下吧。');
      }
    };
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [deadline]);
  function toggle() {
    if (deadline !== null) {
      setSeconds(Math.max(1, Math.ceil((deadline - Date.now()) / 1000)));
      setDeadline(null);
    } else {
      const duration = seconds || sessionSeconds;
      setSeconds(duration);
      setDeadline(Date.now() + duration * 1000);
    }
  }
  const label = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
  const caption = reaction === 'petted' ? replies[reply] : running ? '陪你专注这一小段。' : reaction === 'saved' ? '干得好，伸个懒腰。' : reaction === 'typing' ? '墨灵在听键盘声。' : '坐在纸边，陪你写。';
  return <div className="desk-pet" data-mood={reaction ?? (running ? 'focusing' : 'idle')}>
    <div className="companion-heading">
      <strong>墨灵</strong>
      <div className="focus-timer">
        <button type="button" className="timer-toggle" aria-label={running ? '暂停专注计时' : '开始专注计时'} aria-pressed={running} title="25 分钟专注计时" onClick={toggle}>
          {running ? <Pause size={11} /> : <Play size={11} />}<span>{label}</span>
        </button>
        {seconds !== sessionSeconds && <button type="button" className="icon-button" aria-label="重置专注计时" title="重置专注计时" onClick={() => { setDeadline(null); setSeconds(sessionSeconds); }}><RotateCcw size={12} /></button>}
      </div>
    </div>
    <div className="pet-body">
      <button type="button" className="pet-button" aria-label="抚摸墨灵小猫" title="抚摸墨灵小猫" onClick={() => { setReply(nextReply.current++ % replies.length); react('petted', 2600); }}><Cat reaction={reaction} focusing={running} /></button>
      <p aria-live="polite">{caption}</p>
    </div>
  </div>;
}

function DailyQuote() {
  const [index, setIndex] = useState(getDailyQuoteIndex);
  const editingLocked = useEditorStore((state) => state.editingLocked);
  const quote = writingQuotes[index];
  return <section className="daily-quote" aria-label="每日一句">
    <div className="companion-heading"><strong>每日一句</strong><div className="quote-actions">
      <button type="button" className="icon-button" aria-label="换一句" title="换一句" onClick={() => setIndex((value) => (value + 1) % writingQuotes.length)}><RefreshCw size={13} /></button>
      <button type="button" className="icon-button" aria-label="插入引用" title="插入引用" disabled={editingLocked} onClick={() => {
        const editor = useEditorStore.getState();
        if (editor.insertMarkdown(formatQuoteMarkdown(quote))) editor.showFeedback('已插入引用。');
      }}><CornerDownLeft size={14} /></button>
    </div></div>
    <blockquote><p>{quote.text}</p><cite>{quote.author}</cite></blockquote>
  </section>;
}

export function SidebarCompanion({ visible = true }: { visible?: boolean }) {
  const showPet = useSettingsStore((state) => state.settings.showDeskPet);
  const showQuote = useSettingsStore((state) => state.settings.showDailyQuote);
  if (!showPet && !showQuote) return null;
  return <div className="sidebar-companion" aria-label="写作陪伴">
    {showPet && <DeskPet visible={visible} />}
    {showQuote && <DailyQuote />}
  </div>;
}
