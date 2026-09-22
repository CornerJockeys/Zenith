import type { ChatInputCommandInteraction } from 'discord.js';

async function fetchImage(url: string): Promise<Buffer | null> {
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(5_000),
      headers: { accept: 'image/*' },
    });
    if (!response.ok) return null;
    return Buffer.from(await response.arrayBuffer());
  } catch {
    return null;
  }
}

export async function resolveDiscordAvatar(
  interaction: ChatInputCommandInteraction,
  discordId: string | null,
): Promise<Buffer | null> {
  if (!discordId) return null;

  if (interaction.guild) {
    try {
      const member = await interaction.guild.members.fetch(discordId);
      if (member.avatar || member.user.avatar) {
        return fetchImage(member.displayAvatarURL({ extension: 'png', size: 512 }));
      }
    } catch {
      // Fall through to the global user profile.
    }
  }

  try {
    const user = await interaction.client.users.fetch(discordId);
    if (!user.avatar) return null;
    return fetchImage(user.displayAvatarURL({ extension: 'png', size: 512 }));
  } catch {
    return null;
  }
}
