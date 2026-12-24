import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT } from '../config.ts';

/** What kind of work a chat is: decides the specialist or side (image → ChatGPT, long → GPT 6.2 Sol). */
export type Kind = 'general' | 'code' | 'image' | 'screens' | 'logo' | 'long';
export const KINDS: Kind[] = ['general', 'code', 'image', 'screens', 'logo', 'long'];

/** At or above this, the judge fixes the chat's model on what it has seen (tuned on labelled messages). */
export const DECIDE_AT = 0.15;

export interface Verdict {
  /** 1 quick … 4 hardest. */
  tier: 1 | 2 | 3 | 4;
  /** Probability of each tier, 1–4. */
  tierProbs: [number, number, number, number];
  kind: Kind;
  kindProbs: Record<Kind, number>;
  /** Probability that what's been said so far is enough to fix the chat's model now. */
  decide: number;
  ms: number;
}

/**
 * The questions Clef answers about a chat's opening messages. Tuned on a
 * private set of labelled messages, so measure on your own before changing them.
 */
export const QUESTIONS = {
  tier: {
    type: 'score',
    instructions:
      'How demanding is the work this chat asks for, for a capable AI assistant? Judge the whole job, not the length of the message.',
    criteria: [
      'Quick: a fact, a lookup, a one-line action or a tiny fix.',
      'Normal: an everyday task with a clear ask, such as an email, a cover letter, a summary, a plan, an explanation, weighing up a few options, a small feature, a new picture from a description, a logo, or checking one long document.',
      'Hard: careful multi-step reasoning or a substantial specified build: debugging, a detailed design, screens, a course, a code review, editing a photo or drawing a layout to a brief, turning hours of material into decisions, analysis across several sources.',
      'Hardest: broad or loosely specified work to do in one go (build a whole app from a brief or a rough idea, rebuild-level briefs of a whole codebase), or a change that cuts across a whole system where mistakes are costly, such as security, permissions or how data is stored.',
    ],
  },
  kind: {
    type: 'choice',
    instructions: 'What sort of work is it?',
    criteria: {
      general:
        'Anything not below: questions, writing (including CVs and letters), planning, advice, money, home, chat.',
      code: 'Writing, fixing, reviewing or debugging software.',
      image: 'Making or editing a picture, photo, card or floor plan.',
      screens: 'Designing app or web screens and user interfaces.',
      logo: 'Designing a logo, app icon or brand mark.',
      long: 'Mainly reading a long document, many files or a large amount of data.',
    },
  },
  decide: {
    type: 'noul',
    instructions:
      'Does this message alone say clearly what the whole job is, so its size will not change? Yes for a clear, self-contained ask (a question, a task, a brief). No for a vague or conversational opener, a follow-up that refers to something earlier, or a small check or fix that often leads to bigger work.',
  },
} as const;

function token(): string | undefined {
  if (process.env.CLOUDFLARE_AI_TOKEN) return process.env.CLOUDFLARE_AI_TOKEN;
  const file = join(REPO_ROOT, 'secrets', 'cloudflare-ai-token');
  return existsSync(file) ? readFileSync(file, 'utf8').trim() : undefined;
}

/** Whether the judge can run (a token and an account). */
export const judgeReady = () => !!token() && !!process.env.CLOUDFLARE_ACCOUNT_ID;

/**
 * The tier from the judge's probabilities: the most likely one, except that hard and hardest together above half
 * make it hard. Hard only: a general "this level and above" rule demoted real hardest work.
 */
export function tierFromProbs(p: Verdict['tierProbs']): Verdict['tier'] {
  const best = (p.indexOf(Math.max(...p)) + 1) as Verdict['tier'];
  return best < 3 && p[2] + p[3] > 0.5 ? 3 : best;
}

/** Asks Clef about a chat's first messages (oldest first). */
export async function judge(messages: string[], signal?: AbortSignal): Promise<Verdict> {
  const t = token();
  const account = process.env.CLOUDFLARE_ACCOUNT_ID;
  if (!t || !account) throw new Error('The judge has no Cloudflare token or account.');
  const started = Date.now();
  const res = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${account}/ai/run/@cf/cloudflare/clef`,
    {
      method: 'POST',
      headers: { authorization: `Bearer ${t}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'clef',
        state: { messages: messages.map((m) => m.slice(0, 4000)) },
        questions: QUESTIONS,
      }),
      signal: signal ?? AbortSignal.timeout(5000),
    },
  );
  const body = (await res.json()) as {
    success: boolean;
    errors?: { message: string }[];
    result?: {
      answers: {
        tier: { probabilities: Record<string, number> };
        kind: { choice: Kind; probabilities: Record<Kind, number> };
        decide: { noul: number };
      };
    };
  };
  if (!body.success || !body.result)
    throw new Error(body.errors?.[0]?.message ?? `The judge failed (${res.status})`);
  const a = body.result.answers;
  const tierProbs = [0, 1, 2, 3].map(
    (i) => a.tier.probabilities[String(i)] ?? 0,
  ) as Verdict['tierProbs'];
  return {
    tier: tierFromProbs(tierProbs),
    tierProbs,
    kind: a.kind.choice,
    kindProbs: a.kind.probabilities,
    decide: a.decide.noul,
    ms: Date.now() - started,
  };
}
