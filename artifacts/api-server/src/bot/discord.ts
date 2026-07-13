import {
  Client,
  GatewayIntentBits,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  AttachmentBuilder,
  Events,
  REST,
  Routes,
  SlashCommandBuilder,
  type Interaction,
  type ChatInputCommandInteraction,
} from "discord.js";
import { readFileSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import { createBilling } from "./abacatepay";
import { registerPayment } from "./store";
import { logger } from "../lib/logger";

const __dirname = dirname(fileURLToPath(import.meta.url));

const GUILD_ID = process.env["DISCORD_GUILD_ID"]!;

// ─── Tipos do arquivo de configuração ──────────────────────────────────────

interface ProductConfig {
  id: string;
  buttonLabel: string;
  buttonStyle: "Primary" | "Secondary" | "Success" | "Danger";
  name: string;
  price: number;
  roleId: string;
}

interface ProductsConfig {
  embed: {
    title: string;
    description: string;
    color: string;
    footer: string;
  };
  products: ProductConfig[];
}

function loadConfig(): ProductsConfig {
  const configPath = join(__dirname, "products.json");
  return JSON.parse(readFileSync(configPath, "utf-8")) as ProductsConfig;
}

function hexToNumber(hex: string): number {
  return parseInt(hex.replace("#", ""), 16);
}

const styleMap: Record<string, ButtonStyle> = {
  Primary: ButtonStyle.Primary,
  Secondary: ButtonStyle.Secondary,
  Success: ButtonStyle.Success,
  Danger: ButtonStyle.Danger,
};

// ─── Cliente Discord ────────────────────────────────────────────────────────

export const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers],
});

// ─── Slash command /comprar ─────────────────────────────────────────────────

async function registerCommands(): Promise<void> {
  const token = process.env["DISCORD_TOKEN"]!;
  const clientId = client.user!.id;

  const command = new SlashCommandBuilder()
    .setName("comprar")
    .setDescription("Envia o painel de vendas com os botões de pagamento");

  const rest = new REST().setToken(token);
  await rest.put(Routes.applicationGuildCommands(clientId, GUILD_ID), {
    body: [command.toJSON()],
  });

  logger.info("Slash command /comprar registrado");
}

// ─── Handlers ───────────────────────────────────────────────────────────────

async function handleSlashComprar(
  interaction: ChatInputCommandInteraction,
): Promise<void> {
  const config = loadConfig();

  const embed = new EmbedBuilder()
    .setColor(hexToNumber(config.embed.color))
    .setTitle(config.embed.title)
    .setDescription(config.embed.description)
    .setFooter({ text: config.embed.footer })
    .setTimestamp();

  // Divide os botões em linhas de até 5 (limite do Discord)
  const rows: ActionRowBuilder<ButtonBuilder>[] = [];
  for (let i = 0; i < config.products.length; i += 5) {
    const chunk = config.products.slice(i, i + 5);
    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      chunk.map((p) =>
        new ButtonBuilder()
          .setCustomId(`buy_${p.id}`)
          .setLabel(p.buttonLabel)
          .setStyle(styleMap[p.buttonStyle] ?? ButtonStyle.Primary),
      ),
    );
    rows.push(row);
  }

  await interaction.reply({ embeds: [embed], components: rows });
}

async function handleBuyButton(
  interaction: Interaction,
): Promise<void> {
  if (!interaction.isButton()) return;
  if (!interaction.customId.startsWith("buy_")) return;

  const productId = interaction.customId.replace("buy_", "");
  const config = loadConfig();
  const product = config.products.find((p) => p.id === productId);

  if (!product) {
    await interaction.reply({
      content: "❌ Produto não encontrado. Contate um administrador.",
      ephemeral: true,
    });
    return;
  }

  await interaction.deferReply({ ephemeral: true });

  try {
    const { billingId, pixCode, billingUrl, qrCodeBuffer } =
      await createBilling(interaction.user.id, product.name, product.price);

    registerPayment(billingId, interaction.user.id, product.roleId);

    const attachment = new AttachmentBuilder(qrCodeBuffer, {
      name: "qrcode.png",
    });

    const replyEmbed = new EmbedBuilder()
      .setColor(0x00c853)
      .setTitle("✅ Pix gerado!")
      .setDescription(
        [
          `**Produto:** ${product.name}`,
          `**Valor:** R$ ${product.price.toFixed(2).replace(".", ",")}`,
          "",
          pixCode
            ? `📋 **Pix Copia e Cola:**\n\`\`\`${pixCode}\`\`\``
            : `🔗 **Link de pagamento:** ${billingUrl}`,
          "",
          "📸 **QR Code abaixo** — escaneie com seu banco.",
          "",
          "⏳ Após o pagamento, seu cargo será atribuído automaticamente.",
        ].join("\n"),
      )
      .setImage("attachment://qrcode.png")
      .setFooter({ text: "Este Pix expira em 30 minutos" });

    await interaction.editReply({
      embeds: [replyEmbed],
      files: [attachment],
    });

    logger.info(
      { billingId, userId: interaction.user.id, product: product.id },
      "Pix enviado ao usuário",
    );
  } catch (err) {
    logger.error({ err }, "Erro ao gerar cobrança");
    await interaction.editReply({
      content:
        "❌ Ocorreu um erro ao gerar o Pix. Tente novamente em instantes.",
    });
  }
}

// ─── Atribuir cargo ─────────────────────────────────────────────────────────

export async function assignRole(
  discordUserId: string,
  roleId: string,
): Promise<void> {
  try {
    const guild = await client.guilds.fetch(GUILD_ID);
    const member = await guild.members.fetch(discordUserId);
    await member.roles.add(roleId);
    logger.info({ discordUserId, roleId }, "Cargo atribuído com sucesso");

    try {
      const config = loadConfig();
      const product = config.products.find((p) => p.roleId === roleId);
      await member.send(
        `🎉 Pagamento confirmado! Você recebeu o cargo **${product?.name ?? ""}** no servidor.`,
      );
    } catch {
      logger.info({ discordUserId }, "Não foi possível enviar DM ao usuário");
    }
  } catch (err) {
    logger.error({ err, discordUserId }, "Erro ao atribuir cargo");
  }
}

// ─── Inicialização ───────────────────────────────────────────────────────────

export async function startBot(): Promise<void> {
  client.once(Events.ClientReady, async (c) => {
    logger.info({ tag: c.user.tag }, "Bot Discord conectado");
    await registerCommands();
  });

  client.on(Events.InteractionCreate, async (interaction) => {
    if (interaction.isChatInputCommand() && interaction.commandName === "comprar") {
      await handleSlashComprar(interaction);
    } else {
      await handleBuyButton(interaction);
    }
  });

  const token = process.env["DISCORD_TOKEN"];
  if (!token) throw new Error("DISCORD_TOKEN não configurado");

  await client.login(token);
}
