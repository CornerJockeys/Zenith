import { describe, expect, it } from 'vitest';
import { commandDefinitions } from '../src/discord/commands.js';

function queueChoiceValues(): string[] {
  const queue = commandDefinitions.find((command) => command.name === 'queue') as any;
  const join = queue?.options?.find((option: any) => option.name === 'join');
  const queueOption = join?.options?.find((option: any) => option.name === 'queue');
  return (queueOption?.choices ?? []).map((choice: any) => String(choice.value));
}

describe('Discord command definitions', () => {
  it('exposes queue, checkin, and player commands', () => {
    expect(commandDefinitions.map((command) => command.name)).toEqual(['queue', 'checkin', 'player']);
  });

  it('uses configured MLE queue keys', () => {
    expect(queueChoiceValues()).toEqual(['AL', 'CL', 'ML', 'Casual']);
  });

  it('makes player name required and autocomplete-enabled', () => {
    const player = commandDefinitions.find((command) => command.name === 'player') as any;
    const name = player?.options?.find((option: any) => option.name === 'name');

    expect(name?.required).toBe(true);
    expect(name?.autocomplete).toBe(true);
  });
});
