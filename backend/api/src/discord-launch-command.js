// Called only after Discord request signature verification.
export function launchCommandResponse(interaction, inConfiguredScope) {
  if (!inConfiguredScope || interaction?.data?.type !== 1 ||
      interaction?.data?.name !== "launch" ||
      (interaction.data.options !== undefined &&
       (!Array.isArray(interaction.data.options) || interaction.data.options.length !== 0))) {
    return Response.json({
      type: 4,
      data: {content: "Use /launch in a configured Zenith server.", flags: 64, allowed_mentions: {parse: []}},
    });
  }
  return Response.json({type: 12});
}
