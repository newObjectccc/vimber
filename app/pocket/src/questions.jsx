/** @jsxImportSource preact */
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { Check, ChevronRight, Clock3, LoaderCircle, MessageCircleQuestion, Monitor } from 'lucide-preact';
import { tr, feedback } from './i18n.js';
import { names } from './view.js';
import { Sheet } from './sheet.jsx';
import './questions.css';

function useRemaining(expires) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!expires) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [expires]);
  return expires ? Math.max(0, Math.ceil((expires - now) / 1000)) : null;
}

function Question({ q, index, total, value, onAnswer, disabled }) {
  const input = useRef(null), focusRequested = useRef(false);
  const free = value.other || !q.choices.length;
  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    if (focusRequested.current) {
      el.focus({ preventScroll: true });
      focusRequested.current = false;
    }
    // Android and iOS resize the visual viewport after an input gains
    // focus. Keep it above the sticky submit button as the keyboard opens.
    const visible = () => {
      if (document.activeElement === el) el.scrollIntoView({ block: 'nearest' });
    };
    const observer = new ResizeObserver(visible);
    observer.observe(el.closest('.sheetBody'));
    el.addEventListener('focus', visible);
    return () => { observer.disconnect(); el.removeEventListener('focus', visible); };
  }, [free]);
  const choose = i => {
    const picks = !q.multi ? [i] : value.picks.includes(i) ? value.picks.filter(n => n !== i) :
      [...value.picks, i].sort((a, b) => a - b);
    onAnswer({ picks, other: false });
  };
  return <fieldset disabled={disabled}>
    <legend>{total > 1 && <small>{tr('Question {0} of {1}', index + 1, total)}</small>}
      <span dir="auto">{q.title}</span>
    </legend>
    {q.multi && <p>{tr('Select all that apply')}</p>}
    {q.choices.map((c, i) => {
      const selected = value.picks.includes(i);
      return <label key={i} class={'questionChoice' + (selected ? ' picked' : '')}>
        <input type={q.multi ? 'checkbox' : 'radio'} name={'q' + index} checked={selected} onChange={() => choose(i)}/>
        <span><b dir="auto">{c.label}</b>{c.description && <small dir="auto">{c.description}</small>}</span>
      </label>;
    })}
    {q.custom && <div class={'questionChoice customAnswer' + (free ? ' picked' : '')}>
      {!!q.choices.length && <label>
        <input name={'q' + index} type="radio" checked={free} onChange={() => {
          focusRequested.current = true;
          onAnswer({ picks: [], other: true });
        }}/>
        <b>{tr('Write my own answer')}</b>
      </label>}
      {free && <input ref={input} class="answerText" type="text" value={value.text} maxLength={512} dir="auto"
        placeholder={tr('Your answer')} aria-label={q.title}
        onInput={e => onAnswer({ text: e.currentTarget.value })}/>}
    </div>}
  </fieldset>;
}

function AnswerForm({ form, agent, panel, setPanel, client, s }) {
  // Local to a single request, separate from message drafts and attachments.
  // Closing the sheet keeps the input. A different token remounts this form.
  const [answers, setAnswers] = useState(() => form.questions.map(() => ({ picks: [], text: '', other: false })));
  const [error, setError] = useState('');
  const seconds = useRemaining(form.expires);
  const expired = seconds === 0;
  const saving = s.pending?.token === form.token;
  const problem = s.questionError?.token === form.token ? s.questionError : null;
  const locked = expired || !!s.pending || problem?.uncertain || s.issues[s.id]?.uncertain;
  const count = form.questions.length;
  const single = count === 1;
  const complete = answers.filter((a, i) => a.picks.length ||
    (a.other || !form.questions[i].choices.length) && a.text.trim()).length;
  const next = single && form.remaining > 1;
  const title = next ? tr('{0} questions left', form.remaining) : single ? tr('Answer {0}', agent) : tr('{0} questions', count);
  const submit = () => {
    const rows = answers.map(({ picks, text }) => picks.length ? { picks } : { picks, text: text.trim() });
    const ok = client.answer(form.token, rows);
    setError(ok ? '' : tr('This question is no longer available. Refresh the session.'));
  };
  const time = seconds !== null && <small class="answerTime"><Clock3 size={14}/>{tr('{0}s', seconds)}</small>;
  const label = saving ? tr('Submitting answer…') : next ? tr('Submit this answer') :
    single ? tr('Submit answer') : tr('Submit all answers');
  const action = <div class="answerAction">
    {expired ? <p role="alert">{tr('Time is up. Continue on your Mac.')}</p> :
      (error || problem?.message) && <p role="alert">{error || feedback(problem.message)}</p>}
    {expired || problem?.uncertain ? <button class="soft block" onClick={client.refresh}>{tr('Refresh')}</button> :
      <button class="primary block" onClick={submit} disabled={locked || complete !== count}>
        {saving ? <LoaderCircle class="spin" size={18}/> : <Check size={18}/>}{label}
        {!single && !saving && <span>{complete}/{count}</span>}
      </button>}
  </div>;
  // Close the modal before removing its trigger. Android WebView 124 can
  // crash restoring focus to a detached button when the answer arrives.
  return <>
    {panel?.questions === form.token && <Sheet title={title} close={() => setPanel(null)} className="answerSheet" footer={action}>
      {(next || time) && <div class="answerIntro">{next && <p>{tr('Submit one answer at a time. The next question will appear in this session.')}</p>}{time}</div>}
      {form.questions.map((q, i) => <Question key={i} q={q} index={i} total={count}
        value={answers[i]} disabled={locked} onAnswer={change => {
          setError('');
          setAnswers(old => old.map((a, j) => i === j ? { ...a, ...change } : a));
        }}/>)}
    </Sheet>}
    <button class="questionBar" onClick={() => setPanel({ questions: form.token })}>
      <MessageCircleQuestion size={21}/>
      <span><b>{expired ? tr('Time is up. Continue on your Mac.') : title}{time}</b>
        <span dir="auto">{form.questions[0].title}</span></span>
      <strong>{tr('Answer')}<ChevronRight size={17}/></strong>
    </button>
  </>;
}

export function QuestionBar(props) {
  const { s, card, client } = props;
  if (s.question) return <AnswerForm key={s.question.token} form={s.question} agent={names[card.agent]} {...props}/>;
  return s.questionError?.unavailable ? <div class="questionBar">
    <Monitor size={19}/><span>{tr('Can’t verify this question. Check the original session on your Mac.')}</span>
    <button class="textButton" onClick={client.refresh}>{tr('Retry')}</button>
  </div> : <div class="questionBar" role="status">
    <LoaderCircle size={18} class="spin"/>{tr('Checking for questions…')}
  </div>;
}
