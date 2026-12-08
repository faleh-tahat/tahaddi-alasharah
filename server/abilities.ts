// Special abilities. Each team may use each ability once per match.
import {
  abilityInfo, abilityKinds, abilityUsed,
  type AbilityKind, type AbilityOutcome, type AbilityUse, type ActiveAbility, type TeamId
} from '../shared/game';

export type AbilityLedger = AbilityUse[];
export const emptyLedger = (): AbilityLedger => [];

/** Converts the earlier one-per-match shape ({ double: use | null, … }) into the per-team list. */
export function upgradeLedger(value: unknown): AbilityLedger {
  if (Array.isArray(value)) return value as AbilityLedger;
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value as Record<string, Omit<AbilityUse, 'kind'> | null>)
    .flatMap(([kind, use]) => use && abilityKinds.includes(kind as AbilityKind) ? [{ ...use, kind: kind as AbilityKind }] : []);
}

/** Returns an Arabic error message when the ability cannot be activated, otherwise undefined. */
export function activationError(kind: AbilityKind, team: TeamId, ledger: AbilityLedger, active: ActiveAbility | undefined, found: number) {
  if (!abilityKinds.includes(kind)) return 'ميزة غير معروفة.';
  if (active) return 'لا يمكن تفعيل ميزتين في الوقت نفسه.';
  if (abilityUsed(ledger, kind, team)) return 'استخدم هذا الفريق ميزة «' + abilityInfo[kind].label + '» في هذه المباراة.';
  if (kind === 'sweep' && found > 0) return 'تُفعّل «هات السؤال» قبل كشف أي إجابة في السؤال.';
  return undefined;
}

export function activate(kind: AbilityKind, team: TeamId, round: number, found: number, ledger: AbilityLedger): ActiveAbility {
  const limit = kind === 'sweep' ? abilityInfo.sweep.limit - found : abilityInfo[kind].limit;
  ledger.push({ kind, team, round, count: 0, limit, outcome: 'active' });
  return { kind, team, count: 0, limit };
}

const entry = (ability: ActiveAbility, ledger: AbilityLedger) =>
  ledger.findLast(use => use.kind === ability.kind && use.team === ability.team);

/** Records a correct answer. Returns true when the ability has reached its limit and the turn should move on. */
export function progress(ability: ActiveAbility, ledger: AbilityLedger) {
  ability.count++;
  const use = entry(ability, ledger);
  if (use) use.count = ability.count;
  return ability.count >= ability.limit;
}

export function conclude(ability: ActiveAbility, ledger: AbilityLedger, outcome: Exclude<AbilityOutcome, 'active'>) {
  const use = entry(ability, ledger);
  if (use) {
    use.count = ability.count;
    use.outcome = outcome;
  }
}
