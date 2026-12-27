import { GoogleGenAI } from '@google/genai';

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured. Check Settings > Secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

export interface CommentSuggestion {
  text: string;
  angle: string;
}

export async function generateCommentSuggestions(params: {
  niche: string;
  accountHandle: string;
  videoTitle: string;
  context: string;
  tone: string;
  count: number;
}): Promise<CommentSuggestion[]> {
  const ai = getGeminiClient();
  const safeCount = Math.min(Math.max(params.count, 1), 6);

  const prompt = [
    `Generate ${safeCount} authentic, concise, human-sounding TikTok reply or comment drafts for a creator managing ${params.accountHandle} (niche: ${params.niche}).`,
    `Video topic/title: ${params.videoTitle}`,
    params.context ? `Additional context: ${params.context}` : '',
    `Desired tone: ${params.tone}`,
    'Rules: No spammy emoji walls, no hype clichés, no generic bot phrasing, max 160 characters each, suitable for manual human review and posting.',
  ]
    .filter(Boolean)
    .join('\n');

  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    input: prompt,
    system_instruction:
      'You are an editorial social media assistant helping a creator draft thoughtful, authentic comment replies for manual review.',
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            text: { type: 'string', description: 'The draft comment text (<= 160 chars).' },
            angle: { type: 'string', description: 'Short 2-3 word label describing the angle (e.g., Helpful Answer, Follow-up).' },
          },
          required: ['text', 'angle'],
        },
      },
    },
  });

  const raw = interaction.output_text?.trim();
  if (!raw) {
    throw new Error('AI did not return any comment suggestions.');
  }

  const parsed = JSON.parse(raw);
  if (!Array.isArray(parsed)) {
    throw new Error('Unexpected response format from AI model.');
  }

  return parsed
    .filter((item) => item && typeof item.text === 'string')
    .map((item) => ({
      text: item.text.trim(),
      angle: typeof item.angle === 'string' ? item.angle.trim() : 'Draft',
    }));
}
