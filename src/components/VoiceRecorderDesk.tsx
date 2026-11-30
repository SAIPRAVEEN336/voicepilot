import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  MapPin,
  Mic,
  Pause,
  Play,
  Send,
  Square,
  Volume2,
} from 'lucide-react';
import {
  CIVIC_CATEGORIES,
  FIELD_LIMITS,
  SUPPORTED_LANGUAGES,
  SupportedLanguage,
  URGENCY_LEVELS,
  VoiceAnalysisResult,
} from '../types/grievance';

interface VoiceRecorderDeskProps {
  preferredLanguage: SupportedLanguage | 'Auto';
  onLanguageChange: (lang: SupportedLanguage | 'Auto') => void;
  onSubmitTicket: (
    analysis: VoiceAnalysisResult,
    overrides: { locationText: string; wardCode: string },
  ) => Promise<{ ticketNumber: string } | null>;
  isSignedIn: boolean;
}

const SAMPLE_VOICE_PROMPTS: { label: string; lang: SupportedLanguage; text: string }[] = [
  {
    label: 'Hindi · Water Leak',
    lang: 'Hindi',
    text: 'मेरे मोहल्ले लक्ष्मी नगर गली नंबर 4 में पिछले तीन दिन से पानी की पाइप फटी हुई है और सड़क पर पानी भर गया है।',
  },
  {
    label: 'Hinglish · Streetlights',
    lang: 'Hinglish',
    text: 'Indiranagar 12th Main ke paas teen din se saare streetlights band hain, raat ko chalna bahut unsafe ho gaya hai.',
  },
  {
    label: 'Tamil · Sanitation',
    lang: 'Tamil',
    text: 'அண்ணா நகர் 2வது தெருவில் குப்பை வண்டி 4 நாட்களாக வரவில்லை, தெரு முழுவதும் துர்நாற்றம் வீசுகிறது.',
  },
];

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

export const VoiceRecorderDesk: React.FC<VoiceRecorderDeskProps> = ({
  preferredLanguage,
  onLanguageChange,
  onSubmitTicket,
  isSignedIn,
}) => {
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submittedTicketNo, setSubmittedTicketNo] = useState<string | null>(null);

  const [analysis, setAnalysis] = useState<VoiceAnalysisResult | null>(null);
  const [locationEdit, setLocationEdit] = useState('');
  const [wardEdit, setWardEdit] = useState('');

  const [manualText, setManualText] = useState('');
  const [showManualInput, setShowManualInput] = useState(false);

  const [ttsState, setTtsState] = useState<'idle' | 'loading' | 'playing' | 'ready' | 'error'>('idle');
  const [ttsAudioUrl, setTtsAudioUrl] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const animFrameRef = useRef<number | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const playbackAudioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    return () => {
      cleanupAudioCapture();
      if (ttsAudioUrl) {
        URL.revokeObjectURL(ttsAudioUrl);
      }
      if (playbackAudioRef.current) {
        playbackAudioRef.current.pause();
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const cleanupAudioCapture = () => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (animFrameRef.current) {
      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    analyserRef.current = null;
  };

  const drawWaveform = () => {
    const canvas = canvasRef.current;
    const analyser = analyserRef.current;
    if (!canvas || !analyser) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const bufferLength = analyser.frequencyBinCount;
    const dataArray = new Uint8Array(bufferLength);

    const renderFrame = () => {
      if (!analyserRef.current) return;
      analyser.getByteFrequencyData(dataArray);

      const width = canvas.width;
      const height = canvas.height;
      ctx.clearRect(0, 0, width, height);

      const barCount = 32;
      const step = Math.max(1, Math.floor(bufferLength / barCount));
      const barWidth = Math.max(3, Math.floor((width - (barCount - 1) * 4) / barCount));

      for (let i = 0; i < barCount; i++) {
        const value = dataArray[i * step] || 0;
        const normalized = Math.max(0.12, value / 255);
        const barHeight = Math.max(6, normalized * (height - 8));
        const x = i * (barWidth + 4);
        const y = (height - barHeight) / 2;

        ctx.fillStyle = '#1D4ED8';
        ctx.beginPath();
        ctx.roundRect(x, y, barWidth, barHeight, 2);
        ctx.fill();
      }

      animFrameRef.current = requestAnimationFrame(renderFrame);
    };

    renderFrame();
  };

  const startRecording = async () => {
    setErrorMsg(null);
    setSubmittedTicketNo(null);

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setErrorMsg(
        'Microphone capture is not supported in this browser. Try a regional voice sample below or type your complaint.',
      );
      setShowManualInput(true);
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      const audioCtx = new AudioContext();
      audioCtxRef.current = audioCtx;
      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 128;
      source.connect(analyser);
      analyserRef.current = analyser;

      const preferredMimes = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];
      const chosenMime = preferredMimes.find((m) => MediaRecorder.isTypeSupported(m)) || '';
      const recorder = chosenMime ? new MediaRecorder(stream, { mimeType: chosenMime }) : new MediaRecorder(stream);

      audioChunksRef.current = [];
      recorder.ondataavailable = (evt) => {
        if (evt.data.size > 0) {
          audioChunksRef.current.push(evt.data);
        }
      };

      recorder.onstop = async () => {
        const finalMime = recorder.mimeType || 'audio/webm';
        const blob = new Blob(audioChunksRef.current, { type: finalMime });
        cleanupAudioCapture();

        if (blob.size < 400) {
          setErrorMsg('Recording was too short. Please hold or speak for at least 2 seconds.');
          return;
        }

        const buffer = await blob.arrayBuffer();
        const base64 = arrayBufferToBase64(buffer);
        await analyzeVoicePayload({ audioBase64: base64, mimeType: finalMime });
      };

      mediaRecorderRef.current = recorder;
      recorder.start(250);
      setIsRecording(true);
      setRecordingSeconds(0);

      timerRef.current = window.setInterval(() => {
        setRecordingSeconds((prev) => {
          if (prev >= 58) {
            stopRecording();
            return 60;
          }
          return prev + 1;
        });
      }, 1000);

      requestAnimationFrame(drawWaveform);
    } catch (err) {
      cleanupAudioCapture();
      const msg =
        err instanceof Error && err.name === 'NotAllowedError'
          ? 'Microphone permission was denied. Allow mic access in your browser, or test with a regional voice example below.'
          : 'Could not access your microphone. You can test with a regional voice example below or enter text.';
      setErrorMsg(msg);
      setShowManualInput(true);
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    setIsRecording(false);
  };

  const generateSpokenConfirmationAudio = async (confirmationText: string, language: string) => {
    if (ttsAudioUrl) {
      URL.revokeObjectURL(ttsAudioUrl);
      setTtsAudioUrl(null);
    }
    if (playbackAudioRef.current) {
      playbackAudioRef.current.pause();
    }

    setTtsState('loading');
    try {
      const resp = await fetch('/api/voice/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: confirmationText, language }),
      });
      const data = await resp.json();
      if (!resp.ok || !data.audioBase64) {
        setTtsState('error');
        return;
      }

      const binaryStr = atob(data.audioBase64);
      const len = binaryStr.length;
      const bytes = new Uint8Array(len);
      for (let i = 0; i < len; i++) {
        bytes[i] = binaryStr.charCodeAt(i);
      }
      const wavBlob = new Blob([bytes], { type: 'audio/wav' });
      const url = URL.createObjectURL(wavBlob);
      setTtsAudioUrl(url);

      const audio = new Audio(url);
      playbackAudioRef.current = audio;
      audio.onended = () => setTtsState('ready');
      audio.onerror = () => setTtsState('error');

      try {
        await audio.play();
        setTtsState('playing');
      } catch {
        setTtsState('ready');
      }
    } catch {
      setTtsState('error');
    }
  };

  const togglePlayback = () => {
    if (!playbackAudioRef.current && ttsAudioUrl) {
      const audio = new Audio(ttsAudioUrl);
      playbackAudioRef.current = audio;
      audio.onended = () => setTtsState('ready');
    }

    const audio = playbackAudioRef.current;
    if (!audio) return;

    if (ttsState === 'playing') {
      audio.pause();
      setTtsState('ready');
    } else {
      audio.currentTime = 0;
      audio
        .play()
        .then(() => setTtsState('playing'))
        .catch(() => setTtsState('ready'));
    }
  };

  const analyzeVoicePayload = async (payload: {
    audioBase64?: string;
    mimeType?: string;
    transcriptText?: string;
  }) => {
    setIsAnalyzing(true);
    setErrorMsg(null);
    setSubmittedTicketNo(null);

    try {
      const resp = await fetch('/api/voice/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...payload,
          preferredLanguage,
        }),
      });
      const data = await resp.json();
      if (!resp.ok || !data.analysis) {
        throw new Error(data.error || 'Voice analysis failed.');
      }

      const parsed: VoiceAnalysisResult = data.analysis;
      setAnalysis(parsed);
      setLocationEdit(parsed.locationText);
      setWardEdit(parsed.wardCode);

      void generateSpokenConfirmationAudio(parsed.spokenConfirmation, parsed.detectedLanguage);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to process voice request.');
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleSampleClick = async (sample: { lang: SupportedLanguage; text: string }) => {
    onLanguageChange(sample.lang);
    await analyzeVoicePayload({ transcriptText: sample.text });
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (manualText.trim().length < 5) {
      setErrorMsg('Please enter at least a short sentence describing the civic issue.');
      return;
    }
    await analyzeVoicePayload({ transcriptText: manualText.trim() });
  };

  const handleSaveToDatabase = async () => {
    if (!analysis) return;
    setIsSaving(true);
    setErrorMsg(null);
    try {
      const saved = await onSubmitTicket(analysis, {
        locationText: locationEdit.trim() || analysis.locationText,
        wardCode: wardEdit.trim() || analysis.wardCode,
      });
      if (saved) {
        setSubmittedTicketNo(saved.ticketNumber);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save ticket to Firestore.');
    } finally {
      setIsSaving(false);
    }
  };

  const formatTimer = (sec: number) => {
    const mins = Math.floor(sec / 60);
    const rem = sec % 60;
    return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  };

  return (
    <section aria-label="Voice Grievance Filing Desk" className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
      {/* Left Column: Speak & Capture */}
      <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between gap-6">
        <div className="space-y-5">
          <div className="space-y-2">
            <p className="text-xs font-medium text-blue-700 tracking-wide">
              Public Infrastructure & Civic Services
            </p>
            <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight leading-tight text-balance">
              Report civic issues by speaking. No forms required.
            </h1>
            <p className="text-sm text-slate-600 leading-relaxed">
              Speak naturally in Hindi, Hinglish, Tamil, Telugu, Marathi, Bengali, Kannada, or English.
              JanVaani extracts your ward, department, and urgency, then speaks back a confirmation.
            </p>
          </div>

          {/* Language Selector */}
          <div className="space-y-2">
            <label className="block text-xs font-medium text-slate-500">
              Spoken Language
            </label>
            <div className="flex flex-wrap gap-1.5">
              {(['Auto', ...SUPPORTED_LANGUAGES] as const).map((lang) => {
                const active = preferredLanguage === lang;
                return (
                  <button
                    key={lang}
                    type="button"
                    onClick={() => onLanguageChange(lang)}
                    className={`px-3 py-1.5 min-h-[36px] text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? 'bg-blue-700 text-white'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    {lang}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Primary Microphone CTA */}
          <div className="pt-1 space-y-3">
            <button
              type="button"
              onClick={isRecording ? stopRecording : startRecording}
              disabled={isAnalyzing}
              className={`w-full min-h-[84px] px-6 py-4 rounded-xl flex items-center justify-between gap-4 transition-colors cursor-pointer disabled:opacity-60 ${
                isRecording
                  ? 'bg-red-600 hover:bg-red-700 text-white'
                  : 'bg-blue-700 hover:bg-blue-800 text-white'
              }`}
            >
              <span className="flex items-center gap-3.5 text-left">
                <span className="w-11 h-11 rounded-lg bg-white/15 flex items-center justify-center shrink-0">
                  {isAnalyzing ? (
                    <Loader2 className="w-5 h-5 animate-spin" />
                  ) : isRecording ? (
                    <Square className="w-5 h-5 fill-current" />
                  ) : (
                    <Mic className="w-5 h-5" />
                  )}
                </span>
                <span>
                  <span className="block text-base font-semibold whitespace-nowrap">
                    {isAnalyzing
                      ? 'Transcribing & routing...'
                      : isRecording
                      ? 'Stop & Process Complaint'
                      : 'Tap to Speak Complaint'}
                  </span>
                  <span className="block text-xs text-white/80">
                    {isRecording
                      ? 'Speak your problem and street or landmark'
                      : 'Supports Hindi, Hinglish, regional languages & English'}
                  </span>
                </span>
              </span>
              {isRecording && (
                <span className="font-mono tabular-nums text-sm font-semibold px-2.5 py-1 rounded bg-black/20 shrink-0">
                  {formatTimer(recordingSeconds)}
                </span>
              )}
            </button>

            {isRecording && (
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                <canvas ref={canvasRef} width={360} height={48} className="w-full h-12 block" />
              </div>
            )}
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="flex items-start gap-2.5 p-3.5 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800"
            >
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0 text-red-600" />
              <span>{errorMsg}</span>
            </div>
          )}
        </div>

        {/* Sample Voice Scenarios + Text Fallback */}
        <div className="pt-4 border-t border-slate-200 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500">
              Try a regional voice sample
            </span>
            <button
              type="button"
              onClick={() => setShowManualInput((v) => !v)}
              className="text-xs font-medium text-blue-700 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              {showManualInput ? 'Hide text input' : 'Or type transcript'}
            </button>
          </div>

          <div className="flex flex-wrap gap-2">
            {SAMPLE_VOICE_PROMPTS.map((sample) => (
              <button
                key={sample.label}
                type="button"
                disabled={isAnalyzing || isRecording}
                onClick={() => handleSampleClick(sample)}
                className="px-3 py-2 min-h-[38px] text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              >
                {sample.label}
              </button>
            ))}
          </div>

          {showManualInput && (
            <form onSubmit={handleManualSubmit} className="space-y-2.5 pt-1">
              <textarea
                value={manualText}
                onChange={(e) => setManualText(e.target.value)}
                maxLength={FIELD_LIMITS.transcript.max}
                rows={3}
                placeholder="Type or paste what a citizen would speak (e.g., Mere ward 14 mein bijli ka khamba toota hai)..."
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
              <button
                type="submit"
                disabled={isAnalyzing}
                className="px-4 py-2 min-h-[40px] text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
              >
                Analyze Transcript
              </button>
            </form>
          )}
        </div>
      </div>

      {/* Right Column: Live Structured Ticket & Spoken Confirmation */}
      <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between">
        {isAnalyzing ? (
          <div className="space-y-5 animate-pulse">
            <div className="h-4 w-48 bg-slate-200 rounded" />
            <div className="h-7 w-3/4 bg-slate-200 rounded" />
            <div className="h-20 w-full bg-slate-100 rounded-lg" />
            <div className="grid grid-cols-2 gap-4">
              <div className="h-14 bg-slate-100 rounded-lg" />
              <div className="h-14 bg-slate-100 rounded-lg" />
              <div className="h-14 bg-slate-100 rounded-lg" />
              <div className="h-14 bg-slate-100 rounded-lg" />
            </div>
            <div className="h-24 w-full bg-slate-100 rounded-lg" />
          </div>
        ) : !analysis ? (
          <div className="h-full flex flex-col justify-between gap-6">
            <div className="space-y-2">
              <h2 className="text-lg font-semibold text-slate-900">
                End-to-End Voice Workflow
              </h2>
              <p className="text-sm text-slate-600">
                Record a live voice note or choose a regional example on the left to watch JanVaani
                convert speech into a structured municipal ticket with audio confirmation.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="p-4 rounded-lg border border-slate-200 bg-slate-50/70 space-y-1">
                <p className="text-xs font-semibold text-slate-900">01. Speech Recognition</p>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Transcribes Hindi, Hinglish, and regional Indian languages accurately via Gemini speech models.
                </p>
              </div>
              <div className="p-4 rounded-lg border border-slate-200 bg-slate-50/70 space-y-1">
                <p className="text-xs font-semibold text-slate-900">02. Zero-Form Extraction</p>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Automatically identifies civic category, municipal department, locality, ward, and urgency.
                </p>
              </div>
              <div className="p-4 rounded-lg border border-slate-200 bg-slate-50/70 space-y-1">
                <p className="text-xs font-semibold text-slate-900">03. Spoken Reply</p>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Reads back confirmation in the citizen&apos;s own spoken language for accessible verification.
                </p>
              </div>
              <div className="p-4 rounded-lg border border-slate-200 bg-slate-50/70 space-y-1">
                <p className="text-xs font-semibold text-slate-900">04. Live Ticket Ledger</p>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Persists tickets in Firestore with real-time department updates and resolution tracking.
                </p>
              </div>
            </div>

            <div className="pt-4 border-t border-slate-200 text-xs text-slate-500 flex flex-wrap items-center gap-2">
              <span>Supported Categories:</span>
              <span>{CIVIC_CATEGORIES.join(' · ')}</span>
            </div>
          </div>
        ) : (
          <div className="space-y-5">
            {/* Header & Unboxed Metadata */}
            <div className="space-y-1.5 pb-4 border-b border-slate-200">
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                <span>Detected: {analysis.detectedLanguage}</span>
                <span aria-hidden="true">·</span>
                <span>{analysis.category}</span>
                <span aria-hidden="true">·</span>
                <span
                  className={
                    analysis.urgency === 'Emergency'
                      ? 'text-red-700 font-semibold'
                      : analysis.urgency === 'High'
                      ? 'text-amber-700 font-semibold'
                      : 'text-slate-700 font-medium'
                  }
                >
                  Urgency: {analysis.urgency}
                </span>
              </div>
              <h2 className="text-xl font-bold text-slate-900 tracking-tight">
                {analysis.title}
              </h2>
              <p className="text-sm text-slate-600">{analysis.englishSummary}</p>
            </div>

            {/* Spoken Transcript */}
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-slate-500">Original Spoken Transcript</p>
              <p className="text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-lg p-3.5 leading-relaxed">
                &ldquo;{analysis.transcript}&rdquo;
              </p>
            </div>

            {/* Extracted Structured Fields */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-500">Routed Department</label>
                <select
                  value={analysis.category}
                  onChange={(e) =>
                    setAnalysis({
                      ...analysis,
                      category: e.target.value as VoiceAnalysisResult['category'],
                    })
                  }
                  className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                >
                  {CIVIC_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
                <p className="text-xs text-slate-500 truncate">{analysis.department}</p>
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-500">Urgency Level</label>
                <select
                  value={analysis.urgency}
                  onChange={(e) =>
                    setAnalysis({
                      ...analysis,
                      urgency: e.target.value as VoiceAnalysisResult['urgency'],
                    })
                  }
                  className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                >
                  {URGENCY_LEVELS.map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
                  <MapPin className="w-3.5 h-3.5" />
                  Locality / Landmark
                </label>
                <input
                  type="text"
                  value={locationEdit}
                  onChange={(e) => setLocationEdit(e.target.value)}
                  maxLength={FIELD_LIMITS.locationText.max}
                  placeholder="Enter street, mohalla, or landmark"
                  className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-500">Ward / Zone</label>
                <input
                  type="text"
                  value={wardEdit}
                  onChange={(e) => setWardEdit(e.target.value)}
                  maxLength={FIELD_LIMITS.wardCode.max}
                  placeholder="e.g. Ward 14"
                  className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
            </div>

            {analysis.needsLocationFollowUp && analysis.followUpPrompt && (
              <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3.5 py-2.5">
                {analysis.followUpPrompt}
              </p>
            )}

            {/* Spoken Confirmation Audio Reply */}
            <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                  <Volume2 className="w-4 h-4 text-blue-700" />
                  <span>Spoken Confirmation ({analysis.detectedLanguage})</span>
                </div>
                <p className="text-sm text-slate-800 leading-relaxed">{analysis.spokenConfirmation}</p>
              </div>
              <button
                type="button"
                onClick={togglePlayback}
                disabled={ttsState === 'loading' || ttsState === 'error'}
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              >
                {ttsState === 'loading' ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Generating voice...
                  </>
                ) : ttsState === 'playing' ? (
                  <>
                    <Pause className="w-4 h-4" />
                    Pause Voice
                  </>
                ) : (
                  <>
                    <Play className="w-4 h-4" />
                    {ttsState === 'error' ? 'Audio unavailable' : 'Play Reply'}
                  </>
                )}
              </button>
            </div>

            {/* Submit or Confirmed State */}
            <div className="pt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              {submittedTicketNo ? (
                <div className="flex items-center gap-2.5 text-sm font-semibold text-emerald-700">
                  <CheckCircle2 className="w-5 h-5 shrink-0" />
                  <span>
                    Saved to Firestore · Tracking ID{' '}
                    <span className="font-mono tabular-nums">{submittedTicketNo}</span>
                  </span>
                </div>
              ) : (
                <p className="text-xs text-slate-500">
                  {isSignedIn
                    ? 'Ready to file into your live Firestore civic ledger.'
                    : 'Submitting will ask you to sign in with Google to save your ticket.'}
                </p>
              )}

              <button
                type="button"
                disabled={isSaving || Boolean(submittedTicketNo)}
                onClick={handleSaveToDatabase}
                className="inline-flex items-center justify-center gap-2 px-5 py-3 min-h-[48px] rounded-lg bg-blue-700 hover:bg-blue-800 text-sm font-semibold text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
              >
                {isSaving ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Saving Ticket...
                  </>
                ) : submittedTicketNo ? (
                  'Ticket Submitted'
                ) : (
                  <>
                    <Send className="w-4 h-4" />
                    {isSignedIn ? 'Submit Ticket to Database' : 'Sign In & Submit Ticket'}
                  </>
                )}
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
};
