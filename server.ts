import 'dotenv/config';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import express, { type Request, type Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const IS_PRODUCTION = process.env.NODE_ENV === 'production';

const ALLOWED_AUDIO_MIMES = new Set([
  'audio/webm',
  'audio/mp4',
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/ogg',
  'audio/aac',
  'audio/x-m4a',
]);

const CIVIC_CATEGORIES = [
  'Water & Drainage',
  'Streetlights & Power',
  'Roads & Potholes',
  'Sanitation & Waste',
  'Public Transport',
  'Civic Documents',
];

const URGENCY_LEVELS = ['Normal', 'High', 'Emergency'];

function getGeminiClient(apiVersion?: string): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  return new GoogleGenAI({
    apiKey,
    ...(apiVersion ? { apiVersion } : {}),
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function normalizeAudioMime(rawMime?: string): string {
  if (!rawMime || typeof rawMime !== 'string') return 'audio/webm';
  const base = rawMime.split(';')[0].trim().toLowerCase();
  if (ALLOWED_AUDIO_MIMES.has(base)) return base;
  return 'audio/webm';
}

async function withGeminiRetry<T>(fn: () => Promise<T>, maxAttempts = 3): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isTransient = msg.includes('503') || msg.includes('UNAVAILABLE') || msg.includes('429');
      if (!isTransient || attempt === maxAttempts) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, 600 * attempt));
    }
  }
  throw lastError;
}

function formatGeminiErrorMessage(error: unknown, fallback: string): string {
  const raw = error instanceof Error ? error.message : String(error ?? '');
  try {
    const parsed = JSON.parse(raw);
    const nested = parsed?.error?.message;
    if (typeof nested === 'string' && nested.trim()) {
      return nested.trim();
    }
  } catch {
    // Non-JSON message
  }
  return raw || fallback;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '15mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true, service: 'janvaani-api' });
  });

  app.post('/api/voice/analyze', async (req: Request, res: Response) => {
    try {
      const { audioBase64, mimeType, transcriptText, preferredLanguage } = req.body ?? {};
      const ai = getGeminiClient();

      let rawTranscript = typeof transcriptText === 'string' ? transcriptText.trim() : '';

      if (typeof audioBase64 === 'string' && audioBase64.length > 0) {
        if (audioBase64.length > 14_000_000) {
          res.status(400).json({ error: 'Audio clip is too large. Please keep recordings under 60 seconds.' });
          return;
        }
        const safeMime = normalizeAudioMime(mimeType);
        const langContext =
          typeof preferredLanguage === 'string' && preferredLanguage !== 'Auto'
            ? `The citizen likely spoke in ${preferredLanguage}. `
            : '';

        const transcribeAi = getGeminiClient('v1beta');
        const transcribeParts = [
          {
            inlineData: {
              mimeType: safeMime,
              data: audioBase64,
            },
          },
          {
            text: `${langContext}Transcribe this Indian citizen's spoken civic complaint accurately in its original spoken language or script (Hindi, Hinglish, Tamil, Telugu, Marathi, Bengali, Kannada, or English). Return only the verbatim transcript without commentary. Preserve local street, ward, and landmark names faithfully.`,
          },
        ];

        try {
          const transcriptionResp = await withGeminiRetry(() =>
            transcribeAi.models.generateContent({
              model: 'gemini-3.5-transcribe',
              contents: { parts: transcribeParts },
            }),
          );
          rawTranscript = (transcriptionResp.text ?? '').trim();
        } catch (transcribeErr) {
          const errStr = transcribeErr instanceof Error ? transcribeErr.message : String(transcribeErr);
          const canFallback =
            errStr.includes('503') ||
            errStr.includes('UNAVAILABLE') ||
            errStr.includes('429') ||
            errStr.includes('404');
          if (!canFallback) {
            throw transcribeErr;
          }
          const multimodalResp = await withGeminiRetry(() =>
            ai.models.generateContent({
              model: 'gemini-4-hydrogen',
              contents: { parts: transcribeParts },
              config: { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } },
            }),
          );
          rawTranscript = (multimodalResp.text ?? '').trim();
        }
      }

      if (!rawTranscript || rawTranscript.length < 3) {
        res.status(400).json({
          error: 'Could not detect clear speech in the recording. Please speak clearly and try again.',
        });
        return;
      }

      const structuredPrompt = [
        `Citizen spoken transcript: "${rawTranscript}"`,
        preferredLanguage && preferredLanguage !== 'Auto'
          ? `User language preference: ${preferredLanguage}`
          : 'Detect the spoken language automatically.',
        'Extract a complete Indian municipal civic grievance ticket from this spoken complaint.',
        'Map the issue to one of the exact categories and an appropriate Indian municipal department (such as Jal Board, Municipal Electricity Wing, Public Works Department (PWD), Municipal Sanitation Cell, State Transport Authority, or Civic Seva Kendra).',
        'Write spokenConfirmation in the EXACT SAME language and conversational register the citizen spoke (e.g., polite Hindi in Devanagari if they spoke Hindi, Hinglish if they spoke Hinglish, Tamil if Tamil, English if English). Keep spokenConfirmation to 2 clear sentences confirming the issue, location, and routed department.',
        'If no street, ward, landmark, or locality was mentioned, set needsLocationFollowUp to true, locationText to "Location needed — tap to add or speak landmark", and provide a short followUpPrompt in the citizen\'s language asking for their gali, mohalla, or ward.',
      ].join('\n');

      const extractionResp = await withGeminiRetry(() =>
        ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: structuredPrompt,
          config: {
            systemInstruction:
              'You are JanVaani, an empathetic Indian municipal civic intake engine. Return strictly valid JSON matching the schema.',
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                detectedLanguage: {
                  type: Type.STRING,
                  description: 'Detected spoken language, e.g. Hindi, Hinglish, Tamil, Telugu, Marathi, Bengali, Kannada, or English.',
                },
                transcript: {
                  type: Type.STRING,
                  description: 'Cleaned transcript of what the citizen spoke in the original language.',
                },
                title: {
                  type: Type.STRING,
                  description: 'Concise 4 to 8 word title of the civic issue.',
                },
                englishSummary: {
                  type: Type.STRING,
                  description: 'One-sentence English summary for municipal dispatch officers.',
                },
                category: {
                  type: Type.STRING,
                  enum: CIVIC_CATEGORIES,
                  description: 'Exact civic category.',
                },
                department: {
                  type: Type.STRING,
                  description: 'Appropriate Indian municipal department name.',
                },
                locationText: {
                  type: Type.STRING,
                  description: 'Extracted street, mohalla, ward, or nearby landmark.',
                },
                wardCode: {
                  type: Type.STRING,
                  description: 'Ward number or zone name if mentioned, otherwise General Ward.',
                },
                urgency: {
                  type: Type.STRING,
                  enum: URGENCY_LEVELS,
                  description: 'Normal, High (multi-day outage/flooding), or Emergency (live wire, burst main, hazard).',
                },
                spokenConfirmation: {
                  type: Type.STRING,
                  description: '2-sentence spoken confirmation reply in the citizen\'s spoken language.',
                },
                needsLocationFollowUp: {
                  type: Type.BOOLEAN,
                  description: 'True if locality/landmark is missing from the speech.',
                },
                followUpPrompt: {
                  type: Type.STRING,
                  description: 'Short question in the citizen\'s language asking for location if missing, else empty string.',
                },
              },
              required: [
                'detectedLanguage',
                'transcript',
                'title',
                'englishSummary',
                'category',
                'department',
                'locationText',
                'wardCode',
                'urgency',
                'spokenConfirmation',
                'needsLocationFollowUp',
                'followUpPrompt',
              ],
            },
          },
        }),
      );

      const jsonText = (extractionResp.text ?? '{}').trim();
      const parsed = JSON.parse(jsonText);

      res.json({
        analysis: {
          detectedLanguage: String(parsed.detectedLanguage || 'Hindi').slice(0, 40),
          transcript: String(parsed.transcript || rawTranscript).slice(0, 2000),
          title: String(parsed.title || 'Civic Service Request').slice(0, 160),
          englishSummary: String(parsed.englishSummary || rawTranscript).slice(0, 500),
          category: CIVIC_CATEGORIES.includes(parsed.category) ? parsed.category : 'Roads & Potholes',
          department: String(parsed.department || 'Municipal Corporation Desk').slice(0, 120),
          locationText: String(parsed.locationText || 'Location needed').slice(0, 200),
          wardCode: String(parsed.wardCode || 'General Ward').slice(0, 40),
          urgency: URGENCY_LEVELS.includes(parsed.urgency) ? parsed.urgency : 'Normal',
          spokenConfirmation: String(parsed.spokenConfirmation || 'Aapki shikayat darj karne ke liye taiyar hai.').slice(0, 1000),
          needsLocationFollowUp: Boolean(parsed.needsLocationFollowUp),
          followUpPrompt: String(parsed.followUpPrompt || '').slice(0, 300),
        },
      });
    } catch (error) {
      console.error('Error in /api/voice/analyze:', error);
      res.status(500).json({ error: formatGeminiErrorMessage(error, 'Failed to process voice complaint.') });
    }
  });

  app.post('/api/voice/tts', async (req: Request, res: Response) => {
    try {
      const { text } = req.body ?? {};
      if (typeof text !== 'string' || text.trim().length < 2) {
        res.status(400).json({ error: 'Text is required for speech synthesis.' });
        return;
      }

      const clippedText = text.trim().slice(0, 800);
      const ai = getGeminiClient('v1beta');

      const ttsResponse = await withGeminiRetry(() =>
        ai.models.generateContent({
          model: 'gemini-3.8-flash-lite-tts',
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text: `Say in a warm, clear, respectful civic helpdesk tone: ${clippedText}`,
                },
              ],
            },
          ],
          config: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName: 'Kore' },
              },
            },
          },
        }),
      );

      const base64Audio = ttsResponse.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (!base64Audio) {
        res.status(502).json({ error: 'Voice synthesis returned no audio.' });
        return;
      }

      res.json({
        audioBase64: base64Audio,
        mimeType: 'audio/wav',
      });
    } catch (error) {
      console.error('Error in /api/voice/tts:', error);
      res.status(500).json({ error: formatGeminiErrorMessage(error, 'Failed to generate spoken confirmation.') });
    }
  });

  if (IS_PRODUCTION) {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`JanVaani server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start JanVaani server:', err);
  process.exit(1);
});
