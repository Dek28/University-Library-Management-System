import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { MessageCircle, Send, X } from 'lucide-react';
import clsx from 'clsx';
import { aiApi } from '../api/endpoints';
import { Button, IconButton, Input } from './ui';

/** The server accepts at most this many messages per question. */
const HISTORY_LIMIT = 10;

/**
 * Floating library assistant. The conversation lives only in this component, so
 * it disappears on sign-out or reload. The browser talks to our API, never to
 * Gemini, so no AI key is ever shipped to the client.
 */
export default function ChatAssistant() {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [messages, setMessages] = useState([]);
  const endRef = useRef(null);

  const { data: status } = useQuery({
    queryKey: ['ai-status'],
    queryFn: aiApi.status,
    staleTime: Infinity,
    retry: false,
  });

  const ask = useMutation({
    mutationFn: aiApi.chat,
    onSuccess: ({ reply }) => setMessages((list) => [...list, { role: 'assistant', text: reply }]),
    // Give the question back so it can be retried.
    onError: (error, history) => {
      setMessages((list) => list.slice(0, -1));
      setDraft(history[history.length - 1].text);
    },
  });

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
  }, [messages, ask.isPending, open]);

  // Hidden until the server says a Gemini key is configured.
  if (!status?.enabled) return null;

  const send = (event) => {
    event.preventDefault();
    const text = draft.trim();
    if (!text || ask.isPending) return;
    const next = [...messages, { role: 'user', text }];
    setMessages(next);
    setDraft('');
    ask.mutate(next.slice(-HISTORY_LIMIT).map((m) => ({ ...m, text: m.text.slice(0, 4000) })));
  };

  // Server errors are hidden in production, so show a plain sentence for them.
  const errorText = ask.error && (ask.error.status >= 500
    ? 'The assistant is unavailable right now. Please try again later.'
    : ask.error.errors?.[0]?.message || ask.error.message);

  return (
    <div className="fixed bottom-4 right-4 z-40 flex flex-col items-end gap-3 print:hidden">
      {open && (
        <section
          aria-label="Library assistant"
          className="flex h-[min(520px,calc(100vh-7rem))] w-[min(380px,calc(100vw-2rem))] flex-col overflow-hidden rounded-xl border border-line-strong bg-panel shadow-pop"
          onKeyDown={(event) => event.key === 'Escape' && setOpen(false)}
        >
          <header className="flex items-center justify-between border-b border-line px-4 py-2.5">
            <h2 className="text-md font-semibold text-slate-900">Library assistant</h2>
            <IconButton icon={X} label="Close assistant" tone="muted" onClick={() => setOpen(false)} />
          </header>

          <div className="flex-1 space-y-2 overflow-y-auto p-3" aria-live="polite">
            {messages.length === 0 && (
              <p className="text-sm text-slate-500">
                Ask about books, your loans and fines, or opening hours. For example:
                “Is Things Fall Apart available?” Answers are written by AI, so check
                important details with a librarian.
                <span lang="so" className="mt-2 block">Waxaad sidoo kale su’aalaha ku weydiin kartaa Af-Soomaali.</span>
              </p>
            )}
            {messages.map((message, index) => (
              <p
                key={index}
                className={clsx(
                  'w-fit max-w-[85%] whitespace-pre-wrap break-words rounded-lg px-3 py-2 text-sm',
                  message.role === 'user' ? 'ml-auto bg-action text-on-solid' : 'bg-slate-100 text-slate-800',
                )}
              >
                {message.text}
              </p>
            ))}
            {ask.isPending && <p className="text-sm text-slate-500">Thinking…</p>}
            {errorText && <p role="alert" className="text-sm text-red-600">{errorText}</p>}
            <div ref={endRef} />
          </div>

          <form onSubmit={send} className="flex gap-2 border-t border-line p-3">
            <Input
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder="Ask a question"
              aria-label="Your question"
              maxLength={1000}
              autoFocus
              wrapperClassName="flex-1"
            />
            <Button type="submit" aria-label="Send" disabled={!draft.trim() || ask.isPending}>
              <Send className="h-4 w-4" aria-hidden="true" />
            </Button>
          </form>
        </section>
      )}

      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-label={open ? 'Close library assistant' : 'Open library assistant'}
        className="flex h-12 w-12 items-center justify-center rounded-full bg-action text-on-solid shadow-pop hover:bg-action-hover"
      >
        <MessageCircle className="h-5 w-5" aria-hidden="true" />
      </button>
    </div>
  );
}
