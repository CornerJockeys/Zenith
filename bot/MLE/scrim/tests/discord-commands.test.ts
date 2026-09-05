import { describe, expect, it } from 'vitest';
import { commandDefinitions } from '../src/discord/commands.js';

function queueChoiceValues(): string[] {
  const queue = commandDefinitions.find((command) => command.name === 'queue') as any;
  const join = queue?.options?.find((option: any) => option.name === 'join');
  const queueOption = join?.options?.find((option: any) => option.name === 'queue');
  return (queueOption?.choices ?? []).map((choice: any) => String(choice.value));
}

describe('Discord command definitions', () => {
  it('exposes queue and checkin commands', () => {
    expect(commandDefinitions.map((command) => command.name)).toEqual(['queue', 'checkin']);
  });

  it('uses configured MLE queue keys', () => {
    expect(queueChoiceValues()).toEqual(['AL', 'CL', 'ML', 'Casual']);
  });
});
