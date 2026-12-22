import React, { useState } from 'react';
import { Loader2, Play, Send } from 'lucide-react';
import type { ChatMessage, Lecture } from '../types';
import { formatTimestamp } from '../lib/sm2';
import { MathText } from './MathText';

interface LectureChatProps {
  lecture: Lecture;
  onJumpToTimestamp: (seconds: number) => void;
}

export function LectureChat({ lecture, onJumpToTimestamp }: LectureChatProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const starters = [
    'Summarize the key takeaway in 3 sentences.',
    `Explain ${lecture.keyTerms[0] || 'the main concept'} from this lecture.`,
    'What common mistake does the speaker warn about?',
  ];

  const sendQuestion = async (text: string) => {
    const q = text.trim();
    if (!q || loading) return;
    setInput('');
    setError('');
    const userMsg: ChatMessage = { id: `u_${Date.now()}`, role: 'user', content: q };
    setMessages((prev) => [...prev, userMsg]);
    setLoading(true);
    try {
      const res = await fetch('/api/lecture/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lectureId: lecture.id,
          question: q,
          segments: lecture.segments,
          history: messages.slice(-4).map((m) => ({ role: m.role, content: m.content })),
          language: lecture.language,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Chat request failed.');
      setMessages((prev) => [
        ...prev,
        {
          id: `a_${Date.now()}`,
          role: 'assistant',
          content: data.answer || 'No answer returned.',
          citations: Array.isArray(data.citations) ? data.citations : [],
          grounded: data.grounded !== false,
        },
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach lecture chat.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="bg-white border border-[#E4E7EC] rounded-xl flex flex-col h-[520px]">
      <div className="px-5 py-4 border-b border-[#E4E7EC]">
        <h3 className="font-display text-lg font-semibold text-[#101828]">Chat with the lecture</h3>
        <p className="text-xs text-[#667085] mt-0.5">
          Answers are retrieved strictly from this lecture’s transcript using semantic embeddings with clickable timestamps.
        </p>
      </div>

      <div className="flex-1 overflow-y-auto p-5 space-y-4">
        {messages.length === 0 && (
          <div className="space-y-3 py-4">
            <p className="text-sm text-[#475467]">Ask anything covered in this video:</p>
            <div className="flex flex-col gap-2 items-start">
              {starters.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => void sendQuestion(s)}
                  className="text-left text-sm text-[#0F4C5C] bg-[#EBF3F5] hover:bg-[#DCE9EC] px-3.5 py-2 rounded-lg transition-colors"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((m) => (
          <div
            key={m.id}
            className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}
          >
            <div
              className={`max-w-[85%] rounded-xl px-4 py-3 text-sm leading-relaxed ${
                m.role === 'user'
                  ? 'bg-[#0F4C5C] text-white'
                  : 'bg-[#F7F8FA] text-[#101828] border border-[#E4E7EC]'
              }`}
            >
              <MathText text={m.content} className="whitespace-pre-line" />
              {m.role === 'assistant' && m.grounded === false && (
                <p className="mt-2 text-xs text-[#B45309]">
                  Not directly covered in this lecture transcript.
                </p>
              )}
              {m.citations && m.citations.length > 0 && (
                <div className="mt-3 pt-2.5 border-t border-[#E4E7EC] flex flex-wrap gap-2">
                  {m.citations.map((c, idx) => (
                    <button
                      key={`${c.timestampSec}_${idx}`}
                      type="button"
                      onClick={() => onJumpToTimestamp(c.timestampSec)}
                      className="inline-flex items-center gap-1 text-xs font-mono tabular-nums text-[#0F4C5C] hover:underline"
                      title={c.excerpt}
                    >
                      <Play className="w-3 h-3" />
                      [{formatTimestamp(c.timestampSec)}] {c.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        ))}

        {loading && (
          <div className="flex items-center gap-2 text-xs text-[#667085]">
            <Loader2 className="w-4 h-4 animate-spin" />
            Searching transcript embeddings & citing timestamps...
          </div>
        )}
        {error && <p className="text-xs text-[#B91C1C]">{error}</p>}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void sendQuestion(input);
        }}
        className="p-3 border-t border-[#E4E7EC] flex items-center gap-2"
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask about a concept or example in this lecture..."
          className="flex-1 px-3.5 py-2 text-sm border border-[#E4E7EC] rounded-lg focus:outline-none focus:border-[#0F4C5C]"
        />
        <button
          type="submit"
          disabled={loading || !input.trim()}
          className="p-2.5 bg-[#0F4C5C] text-white rounded-lg hover:bg-[#0B3A47] disabled:opacity-50 transition-colors"
          aria-label="Send question"
        >
          <Send className="w-4 h-4" />
        </button>
      </form>
    </div>
  );
}
