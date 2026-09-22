import type { Message } from 'discord.js';

const SEAL_TRIGGER = /\bseal\b/i;

export function shouldChompForSeal(content: string): boolean {
  return SEAL_TRIGGER.test(content);
}

export async function handleSealReply(message: Message): Promise<boolean> {
  if (!message.inGuild() || message.author.bot || !shouldChompForSeal(message.content)) {
    return false;
  }

  await message.reply({
    content: 'CHOMP CHOMP',
    allowedMentions: { repliedUser: false },
  });
  return true;
}
