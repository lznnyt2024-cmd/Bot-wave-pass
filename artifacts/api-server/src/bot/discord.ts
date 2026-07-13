import {
  Client,
  GatewayIntentBits,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  AttachmentBuilder,
  Events,
  type TextChannel,
  type Interaction,
} from "discord.js";
import { createBilling } from "./abacatepay";
import { registerPayment } from "./store";
import { logger } from "../lib/logger";

const GUILD_ID = process.env["DISCORD_GUILD_ID"]!;
const ROLE_ID = process.env["DISCORD_ROLE_ID"]!;
const CHANNEL_ID = process.env["DISCORD_CHANNEL_ID"]!;
const PRODUCT_NAME = process.env["PRODUCT_NAME"] ?? "Produto";
const PRODUCT_PRICE = process.env["PRODUCT_PRICE"] ?? "0";

const BUY_BUTTON_ID = "buy_wave_pass";

export const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers],
});

function buildSalesEmbed(): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle(`🌊 ${PRODUCT_NAME}`)
    .setDescription(
      [
        `Adquira agora o **${PRODUCT_NAME}** e tenha acesso exclusivo!`,
        "",
        `💰 **Valor:** R$ ${Number(PRODUCT_PRICE).toFixed(2).replace(".", ",")}`,
        `⚡ **Pagamento:** Pix (aprovação instantânea)`,
        "",
        "Clique em **Comprar** para gerar seu Pix na hora.",
      ].join("\n"),
    )
    .setFooter({ text: "Pagamento seguro via AbacatePay • Pix instantâneo" })
    .setTimestamp();
}

function buildBuyButton(): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(BUY_BUTTON_ID)
      .setLabel("🛒 Comprar")
      .setStyle(ButtonStyle.Primary),
  );
}

async function sendOrUpdateSalesEmbed(): Promise<void> {
  try {
    const channel = await client.channels.fetch(CHANNEL_ID);
    if (!channel || !channel.isTextBased()) {
      logger.error({ CHANNEL_ID }, "Canal não encontrado ou não é texto");
      return;
    }

    const textChannel = channel as TextChannel;
    const messages = await textChannel.messages.fetch({ limit: 10 });

    // Procura mensagem anterior do bot para atualizar
    const existing = messages.find(
      (m) => m.author.id === client.user?.id && m.embeds.length > 0,
    );

    const embed = buildSalesEmbed();
    const row = buildBuyButton();

    if (existing) {
      await existing.edit({ embeds: [embed], components: [row] });
      logger.info("Embed de vendas atualizado");
    } else {
      await textChannel.send({ embeds: [embed], components: [row] });
      logger.info("Embed de vendas enviado");
    }
  } catch (err) {
    logger.error({ err }, "Erro ao enviar embed de vendas");
  }
}

async function handleBuyButton(interaction: Interaction): Promise<void> {
  if (!interaction.isButton() || interaction.customId !== BUY_BUTTON_ID) return;

  await interaction.deferReply({ ephemeral: true });

  try {
    const { billingId, pixCode, billingUrl, qrCodeBuffer } =
      await createBilling(interaction.user.id);

    registerPayment(billingId, interaction.user.id);

    const attachment = new AttachmentBuilder(qrCodeBuffer, {
      name: "qrcode.png",
    });

    const replyEmbed = new EmbedBuilder()
      .setColor(0x00c853)
      .setTitle("✅ Pix gerado!")
      .setDescription(
        [
          `**Produto:** ${PRODUCT_NAME}`,
          `**Valor:** R$ ${Number(PRODUCT_PRICE).toFixed(2).replace(".", ",")}`,
          "",
          pixCode
            ? [
                "📋 **Pix Copia e Cola:**",
                `\`\`\`${pixCode}\`\`\``,
              ].join("\n")
            : `🔗 **Link de pagamento:** ${billingUrl}`,
          "",
          "📸 **QR Code abaixo** — escaneie com seu banco.",
          "",
          "⏳ Após o pagamento, seu cargo será atribuído automaticamente.",
        ].join("\n"),
      )
      .setImage("attachment://qrcode.png")
      .setFooter({ text: "Este Pix expira em 30 minutos" });

    await interaction.editReply({ embeds: [replyEmbed], files: [attachment] });
    logger.info({ billingId, userId: interaction.user.id }, "Pix enviado ao usuário");
  } catch (err) {
    logger.error({ err }, "Erro ao gerar cobrança");
    await interaction.editReply({
      content:
        "❌ Ocorreu um erro ao gerar o Pix. Tente novamente em alguns segundos.",
    });
  }
}

export async function assignRole(discordUserId: string): Promise<void> {
  try {
    const guild = await client.guilds.fetch(GUILD_ID);
    const member = await guild.members.fetch(discordUserId);
    await member.roles.add(ROLE_ID);
    logger.info({ discordUserId, ROLE_ID }, "Cargo atribuído com sucesso");

    // Notifica o usuário por DM
    try {
      await member.send(
        `🎉 Pagamento confirmado! Você recebeu o cargo **${PRODUCT_NAME}** no servidor.`,
      );
    } catch {
      logger.info({ discordUserId }, "Não foi possível enviar DM ao usuário");
    }
  } catch (err) {
    logger.error({ err, discordUserId }, "Erro ao atribuir cargo");
  }
}

export async function startBot(): Promise<void> {
  client.once(Events.ClientReady, async (c) => {
    logger.info({ tag: c.user.tag }, "Bot Discord conectado");
    await sendOrUpdateSalesEmbed();
  });

  client.on(Events.InteractionCreate, handleBuyButton);

  const token = process.env["DISCORD_TOKEN"];
  if (!token) throw new Error("DISCORD_TOKEN não configurado");

  await client.login(token);
}
