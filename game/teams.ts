// A team joining, with the hand it starts with.
import type { Settings } from './settings.ts';
import type { Team } from './types.ts';

/** One each, so a team can find itself on the big screen. They come round again when all are taken. */
const EMOJI = (
  '🦌 ⛄ 🎄 ⭐ 🐧 🎁 🔔 🍪 🧦 🕯️ 🦉 🧤 🍭 🛷 🥧 🐻 🎉 ☕ 🎈 🦊 🧣 🍊 🌰 🐦 🎅 🧝 🦃 🍮 ❄️ 🎻'
).split(' ');

/** Two teams called Tinsel become "Tinsel" and "Tinsel 2". */
function freeName(teams: Team[], wanted: string): string {
  const taken = new Set(teams.map((team) => team.name.toLowerCase()));
  let name = wanted;
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${wanted} ${n}`;
  return name;
}

/** The same whether it joins at the start or halfway: no points and a starting hand of jokers. */
export function newTeam(
  teams: Team[],
  joining: Pick<Team, 'id' | 'name' | 'people' | 'tokenHash'>,
  settings: Settings,
): Team {
  return {
    ...joining,
    name: freeName(teams, joining.name),
    emoji:
      EMOJI.find((emoji) => !teams.some((team) => team.emoji === emoji)) ??
      EMOJI[teams.length % EMOJI.length] ??
      '🎄',
    score: 0,
    roundStart: 0,
    jokers: { ...settings.startingJokers },
  };
}
