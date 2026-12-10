// Dictation for notes using the browser's Web Speech API (no server, no API key).
// Hidden when the browser has no speech recognition (e.g. Firefox).
import React, { useEffect, useRef, useState } from "react";
import { Mic, Square } from "lucide-react";
import { toast } from "sonner";

const SR = typeof window !== "undefined" ? (window.SpeechRecognition || window.webkitSpeechRecognition) : null;

const LANGS = [{ code: "en-IN", label: "English" }, { code: "hi-IN", label: "हिन्दी" }];
const KEY = "sf.voiceLang";
const readLang = () => { try { const v = localStorage.getItem(KEY); return LANGS.some((l) => l.code === v) ? v : null; } catch { return null; } };

export default function VoiceNoteButton({ onText, lang: defaultLang = "en-IN" }) {
  const [lang, setLangState] = useState(() => readLang() || defaultLang);
  const setLang = (v) => { setLangState(v); try { localStorage.setItem(KEY, v); } catch { /* ignore */ } };
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState("");
  const recRef = useRef(null);

  useEffect(() => () => { try { recRef.current?.abort(); } catch { /* ignore */ } }, []);
  if (!SR) return null;

  const start = () => {
    const rec = new SR();
    rec.lang = lang;
    rec.continuous = true;
    rec.interimResults = true;
    rec.onresult = (ev) => {
      let live = "";
      for (let i = ev.resultIndex; i < ev.results.length; i += 1) {
        const text = ev.results[i][0].transcript;
        if (ev.results[i].isFinal) onText(text.trim());
        else live += text;
      }
      setInterim(live);
    };
    rec.onerror = (ev) => {
      const msg = ev.error === "not-allowed" ? "Microphone permission denied." : ev.error === "no-speech" ? "No speech heard." : `Voice error: ${ev.error}`;
      toast.error(msg);
    };
    rec.onend = () => { setListening(false); setInterim(""); };
    recRef.current = rec;
    try { rec.start(); setListening(true); } catch { toast.error("Could not start the microphone."); }
  };
  const stop = () => { try { recRef.current?.stop(); } catch { /* ignore */ } };

  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        onClick={listening ? stop : start}
        aria-pressed={listening}
        title={listening ? "Stop dictation" : `Dictate a note (${lang})`}
        className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-sm font-medium transition ${listening ? "border-red-400 bg-red-500/10 text-red-500" : "border-slate-300/40 text-slate-500 hover:text-[#00b5ad]"}`}
      >
        {listening ? <Square className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
        {listening ? "Stop" : "Voice"}
      </button>
      <select
        value={lang}
        onChange={(e) => setLang(e.target.value)}
        disabled={listening}
        aria-label="Dictation language"
        className="rounded-lg border border-slate-300/40 bg-transparent px-2 py-1.5 text-xs text-slate-500"
      >
        {LANGS.map((l) => <option key={l.code} value={l.code} className="text-slate-900">{l.label}</option>)}
      </select>
      {listening && <span className="max-w-[16rem] truncate text-xs text-slate-400">{interim || "Listening…"}</span>}
    </div>
  );
}
