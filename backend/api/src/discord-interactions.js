const textEncoder = new TextEncoder();

function hexToBytes(value) {
  const normalized = String(value ?? "").trim();
  if (!normalized || normalized.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(normalized)) {
    throw new Error("invalid_hex");
  }

  const output = new Uint8Array(normalized.length / 2);
  for (let index = 0; index < normalized.length; index += 2) {
    output[index / 2] = Number.parseInt(normalized.slice(index, index + 2), 16);
  }
  return output;
}

async function verifyDiscordRequest(request, publicKeyHex) {
  const signature = request.headers.get("x-signature-ed25519");
  const timestamp = request.headers.get("x-signature-timestamp");
  const publicKey = String(publicKeyHex ?? "").trim();

  if (!signature || !timestamp || !publicKey) return null;

  const body = await request.text();
  try {
    const importedKey = await crypto.subtle.importKey(
      "raw",
      hexToBytes(publicKey),
      { name: "Ed25519" },
      false,
      ["verify"],
    );

    const valid = await crypto.subtle.verify(
      { name: "Ed25519" },
      importedKey,
      hexToBytes(signature),
      textEncoder.encode(timestamp + body),
    );

    return valid ? body : null;
  } catch (error) {
    console.error("Discord signature verification failed", error);
    return null;
  }
}

function interactionMessage(content, { ephemeral = true, components = [] } = {}) {
  return Response.json({
    type: 4,
    data: {
      content,
      components,
      ...(ephemeral ? { flags: 64 } : {}),
    },
  });
}

function interactionPong() {
  return Response.json({ type: 1 });
}

export async function handleDiscordInteraction(request, env) {
  const rawBody = await verifyDiscordRequest(request, env?.DISCORD_PUBLIC_KEY);
  if (!rawBody) {
    return new Response("Invalid request signature.", { status: 401 });
  }

  let interaction;
  try {
    interaction = JSON.parse(rawBody);
  } catch {
    return new Response("Invalid JSON.", { status: 400 });
  }

  if (interaction?.type === 1) {
    return interactionPong();
  }

  try {
    if (interaction?.type === 3) {
      return interactionMessage("That Zenith control is not wired yet.");
    }

    if (interaction?.type === 5) {
      return interactionMessage("That Zenith form is not wired yet.");
    }

    if (interaction?.type !== 2) {
      return interactionMessage("That Discord interaction type is not supported yet.");
    }

    switch (interaction?.data?.name) {
      default:
        return interactionMessage("That Zenith command is not wired yet.");
    }
  } catch (error) {
    console.error("Zenith Discord interaction failed", error);
    return interactionMessage("Zenith hit an internal error while processing that action.");
  }
}
