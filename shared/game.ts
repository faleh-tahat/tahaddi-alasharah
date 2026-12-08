// Types and constants shared by the server and both screens.
export const MIN_TEAMS = 2;
export const MAX_TEAMS = 8;
export const ANSWERS_PER_QUESTION = 10;
export const LIST_POINTS = 55;
export const DEFAULT_SECONDS = 30;

export type TeamId = number;
export type Difficulty = 'سهل' | 'متوسط' | 'صعب';
export const difficulties: Difficulty[] = ['سهل', 'متوسط', 'صعب'];
export type QuestionKind = 'ranked' | 'list';
export const kindLabels: Record<QuestionKind, string> = { ranked: 'ترتيب حقيقي', list: 'قائمة عامة' };
export type AbilityKind = 'double' | 'five' | 'sweep';
export const abilityKinds: AbilityKind[] = ['double', 'five', 'sweep'];
export const abilityInfo: Record<AbilityKind, { label: string; limit: number; rule: string }> = {
  double: { label: 'هات جوابين', limit: 2, rule: 'إجابتان صحيحتان متتاليتان في الدور نفسه.' },
  five: { label: 'هات 5', limit: 5, rule: 'حتى 5 إجابات صحيحة متتالية.' },
  sweep: { label: 'هات السؤال', limit: ANSWERS_PER_QUESTION, rule: 'الإجابات العشر كلها. تُفعّل قبل كشف أي إجابة.' }
};

export type Phase = 'waiting' | 'setup' | 'ready' | 'active' | 'roundEnd' | 'final';
export type EffectKind = 'correct' | 'wrong' | 'turn' | 'round' | 'victory' | 'timeout' | 'ability';
export type Settings = {
  teams: string[]; rounds: number; categories: number[]; difficulty: Difficulty | 'الكل';
  timer: boolean; seconds: number; sound: boolean; starter: TeamId; golden: boolean;
};
export type Answer = { id: string; rank: number; points: number; text: string; aliases: string[]; note?: string };
export type Source = { title: string; url?: string };
export type Question = {
  id: string; text: string; categoryId: number; category: string; kind: QuestionKind; difficulty: Difficulty;
  criterion: string; reason: string; sources: Source[]; answers: Answer[];
};
export type QuestionSummary = Pick<Question, 'id' | 'text' | 'category' | 'difficulty' | 'kind'>;
export type Slot = { id: string; rank: number; points: number; text?: string; owner?: TeamId };
/** Per-attempt countdown. `endsAt` is a server timestamp while running, null while paused. */
export type Timer = { remaining: number; endsAt: number | null; duration: number };
export type ActiveAbility = { kind: AbilityKind; team: TeamId; count: number; limit: number };
export type AbilityOutcome = 'active' | 'completed' | 'failed' | 'stopped';
/** One use of an ability. Each team may use each ability once per match. */
export type AbilityUse = { kind: AbilityKind; team: TeamId; round: number; count: number; limit: number; outcome: AbilityOutcome };
export const abilityUsed = (uses: AbilityUse[], kind: AbilityKind, team: TeamId) => uses.some(use => use.kind === kind && use.team === team);
export type Effect = { kind: EffectKind; at: number; version: number; rank?: number; team?: TeamId; points?: number; ability?: AbilityKind };
export type TeamView = { name: string; score: number; roundPoints: number; standing: number };
export type PublicState = {
  id: string; number: number; version: number; phase: Phase; connected: boolean; now: number;
  teams: TeamView[]; active: TeamId; round: number; total: number; completed: number; found: number; misses: number;
  golden: boolean; question?: { text: string; category: string; kind: QuestionKind }; slots: Slot[]; timer?: Timer;
  sound: boolean; effect?: Effect; ability?: ActiveAbility; abilities: AbilityUse[];
  winner?: TeamId | 'tie';
};
export type JudgeState = PublicState & { settings: Settings; privateQuestion?: Question; used: string[]; canUndo: boolean };
export type Action =
  | { type: 'configure'; settings: Settings }
  | { type: 'begin' | 'start' | 'wrong' | 'endRound' | 'pause' | 'resume' | 'restartTimer' | 'undo' | 'restartRound' | 'finish' | 'newGame' }
  | { type: 'next' | 'choose'; questionId?: string }
  | { type: 'correct'; answerId: string }
  | { type: 'switch'; team?: TeamId }
  | { type: 'ability'; ability: AbilityKind }
  | { type: 'sound'; enabled: boolean };
export type Command = { id: string; version: number; action: Action };
export type Result = { ok: true } | { ok: false; error: string };
export type CategoryInfo = { id: number; name: string; available: number };
export type Meta = { categories: CategoryInfo[]; available: number; total: number };

export const rankedPoints = (rank: number) => (11 - rank) * 10;
export const defaultPoints = (kind: QuestionKind, rank: number) => kind === 'ranked' ? rankedPoints(rank) : LIST_POINTS;
export const teamName = (index: number) => 'الفريق ' + ['الأول', 'الثاني', 'الثالث', 'الرابع', 'الخامس', 'السادس', 'السابع', 'الثامن'][index];
export const defaults: Settings = {
  teams: [teamName(0), teamName(1)], rounds: 5, categories: [], difficulty: 'الكل',
  timer: false, seconds: DEFAULT_SECONDS, sound: true, starter: 0, golden: false
};
export const noQuestionsMessage = 'لا توجد أسئلة حاليًا. أضف الأسئلة من لوحة الإدارة للبدء.';
