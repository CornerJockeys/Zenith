import { describe, expect, it } from 'vitest';
import { commandDefinitions } from '../src/discord/commands.js';

function queueChoiceValues() {
  const queue = commandDefinitions.find((command) => command.name === 'queue');
  const join = queue?.options?.find((option) => option.name === 'join');
  const queueOption = join && 'options' in join
    ? join.options?.find((option) => option.name === 'queue')
    : undefined;
  return queueOption && 'choices' in queueOption
    ? queueOption.choices?.map((choice) => choice.value)
    : [];
}

describe('Discord command definitions', () => {
  it('exposes queue and checkin commands', () => {
    expect(commandDefinitions.map((command) => command.name)).toEqual(['queue', 'checkin']);
  });

  it('uses configured MLE queue keys', () => {
    expect(queueChoiceValues()).toEqual(['AL', 'CL', 'ML', 'Casual']);
  });
});
