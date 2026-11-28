import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import type { z } from 'zod';
import { AppError } from './errors';

// The one place that calls Claude. Each installation supplies its own credentials in the
// server's environment; nothing is sent anywhere unless they are set and an administrator
// has switched AI on for the organisation.

export const AI_MODEL = process.env.TUFFY_AI_MODEL || 'claude-opus-5-5';

/** True when this server has credentials for the Claude API. */
export function aiConfigured(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
}

export type ModelCall = <T>(request: { system: string; user: string; schema: z.ZodType<T> }) => Promise<T>;

/**
 * Asks Claude for an answer in a fixed shape. The model gets no tools: it can only return
 * data, which the caller stores as proposals for a person to accept or reject.
 */
const callClaude: ModelCall = async ({ system, user, schema }) => {
  try {
    const client = new Anthropic();
    const response = await client.beta.messages.create({
      model: AI_MODEL,
      max_tokens: 16000,
      // If the model declines a request, let the API retry it on a fallback model.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system,
      messages: [{ role: 'user', content: user }],
      output_config: { effort: 'medium', format: zodOutputFormat(schema) },
    });
    if (response.stop_reason === 'refusal') throw new AppError('error.aiRefused', 422);
    if (response.stop_reason === 'max_tokens') throw new AppError('error.aiTooLong', 422);
    const text = response.content.map((block) => (block.type === 'text' ? block.text : '')).join('');
    return schema.parse(JSON.parse(text));
  } catch (err) {
    if (err instanceof AppError) throw err;
    if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) throw new AppError('error.aiCredentials', 502);
    if (err instanceof Anthropic.RateLimitError) throw new AppError('error.aiBusy', 503);
    if (err instanceof Anthropic.BadRequestError) {
      console.error(err);
      throw new AppError('error.aiRejected', 502);
    }
    if (err instanceof Anthropic.APIError) {
      console.error(err);
      throw new AppError('error.aiUnavailable', 503);
    }
    // The answer did not have the shape we asked for.
    console.error(err);
    throw new AppError('error.aiUnreadable', 502);
  }
};

let model: ModelCall = callClaude;

export function askModel<T>(request: { system: string; user: string; schema: z.ZodType<T> }): Promise<T> {
  return model(request);
}

/** Tests replace the model with a stand-in, so they never call the API. */
export function setModelForTests(stub: ModelCall | null): void {
  model = stub ?? callClaude;
}
