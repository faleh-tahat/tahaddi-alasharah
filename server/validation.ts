import { z } from 'zod';
import { abilityKinds, MAX_TEAMS, MIN_TEAMS, type AbilityKind } from '../shared/game';

const team = z.number().int().min(0).max(MAX_TEAMS - 1);
const answerId = z.string().regex(/^r(?:[1-9]|10)$/);
const questionId = z.string().regex(/^[a-z0-9-]{1,60}$/);
const name = z.string().trim().min(1).max(35).regex(/^[^\p{Cc}\p{Cf}]+$/u);
const settings = z.object({
  teams: z.array(name).min(MIN_TEAMS).max(MAX_TEAMS)
    .refine(names => new Set(names).size === names.length, 'أسماء الفرق يجب أن تكون مختلفة.'),
  rounds: z.number().int().min(1).max(30),
  categories: z.array(z.number().int().positive()).max(200),
  difficulty: z.enum(['الكل', 'سهل', 'متوسط', 'صعب']),
  timer: z.boolean(), seconds: z.number().int().min(5).max(600), sound: z.boolean(), starter: team, golden: z.boolean()
});
export const idSchema = z.string().regex(/^[A-Za-z0-9_-]{12}$/);
export const tokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const questionIdSchema = questionId;
export const pairSchema = z.object({ invite: tokenSchema, pin: z.string().regex(/^\d{8}$/) });
export const commandSchema = z.object({
  id: z.uuid(), version: z.number().int().nonnegative(),
  action: z.discriminatedUnion('type', [
    z.object({ type: z.literal('configure'), settings }),
    z.object({ type: z.enum(['begin', 'start', 'wrong', 'endRound', 'pause', 'resume', 'restartTimer', 'undo', 'restartRound', 'finish', 'newGame']) }),
    z.object({ type: z.enum(['next', 'choose']), questionId: questionId.optional() }),
    z.object({ type: z.literal('correct'), answerId }),
    z.object({ type: z.literal('switch'), team: team.optional() }),
    z.object({ type: z.literal('ability'), ability: z.enum(abilityKinds as [AbilityKind, ...AbilityKind[]]) }),
    z.object({ type: z.literal('sound'), enabled: z.boolean() })
  ])
});
