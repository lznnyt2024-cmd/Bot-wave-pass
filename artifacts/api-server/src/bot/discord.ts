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
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  PermissionFlagsBits,
  type Interaction,
  type ChatInputCommandInteraction,
  type ModalSubmitInteraction,
} from "discord.js";
import { readFileSync, writeFileSync } from "fs";
import { join } from "path";
import { createBilling } from "./abacatepay";
import { registerPayment } from "./store";
import { logger } from "../lib/logger";

// Caminho do config sempre relativo ao diretório do artifact (funciona em dev e prod)
const CONFIG_PATH = join(process.cwd(), "src/bot/products.json");

const GUILD_ID = process.env["DISCORD_GUILD_ID"]!;

// ─── Tipos ──────────────────────────────────────────────────────────────────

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

// ─── Config I/O ─────────────────────────────────────────────────────────────

function loadConfig(): ProductsConfig {
  return JSON.parse(readFileSync(CONFIG_PATH, "utf-8")) as ProductsConfig;
}

function saveConfig(config: ProductsConfig): void {
  writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2), "utf-8");
  logger.info("products.json atualizado");
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function hexToNumber(hex: string): number {
  return parseInt(hex.replace("#", ""), 16);
}

function toValidHex(raw: string): string {
  const cleaned = raw.trim().replace(/^#/, "");
  return /^[0-9a-fA-F]{6}$/.test(cleaned) ? `#${cleaned}` : "#5865F2";
}

function toValidStyle(raw: string): ProductConfig["buttonStyle"] {
  const map: Record<string, ProductConfig["buttonStyle"]> = {
    primary: "Primary",
    secondary: "Secondary",
    success: "Success",
    danger: "Danger",
  };
  return map[raw.trim().toLowerCase()] ?? "Primary";
}

const styleMap: Record<string, ButtonStyle> = {
  Primary: ButtonStyle.Primary,
  Secondary: ButtonStyle.Secondary,
  Success: ButtonStyle.Success,
  Danger: ButtonStyle.Danger,
};

function buildEmbedAndRows(config: ProductsConfig) {
  const embed = new EmbedBuilder()
    .setColor(hexToNumber(config.embed.color))
    .setTitle(config.embed.title)
    .setDescription(config.embed.description)
    .setFooter({ text: config.embed.footer })
    .setTimestamp();

  const rows: ActionRowBuilder<ButtonBuilder>[] = [];
  for (let i = 0; i < config.products.length; i += 5) {
    const chunk = config.products.slice(i, i + 5);
    rows.push(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        chunk.map((p) =>
          new ButtonBuilder()
            .setCustomId(`buy_${p.id}`)
            .setLabel(p.buttonLabel)
            .setStyle(styleMap[p.buttonStyle] ?? ButtonStyle.Primary),
        ),
      ),
    );
  }

  return { embed, rows };
}

// ─── Cliente Discord ─────────────────────────────────────────────────────────

export const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers],
});

// ─── Registro de comandos ────────────────────────────────────────────────────

async function registerCommands(): Promise<void> {
  const token = process.env["DISCORD_TOKEN"]!;
  const clientId = client.user!.id;

  const comprar = new SlashCommandBuilder()
    .setName("comprar")
    .setDescription("Envia o painel de vendas com os botões de pagamento");

  const personalizar = new SlashCommandBuilder()
    .setName("personalizar")
    .setDescription("Personaliza o painel de vendas")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sub) =>
      sub
        .setName("embed")
        .setDescription("Edita o título, descrição, cor e rodapé do embed"),
    )
    .addSubcommandGroup((group) =>
      group
        .setName("botao")
        .setDescription("Gerencia os botões do painel")
        .addSubcommand((sub) =>
          sub.setName("adicionar").setDescription("Adiciona um novo botão"),
        )
        .addSubcommand((sub) =>
          sub
            .setName("editar")
            .setDescription("Edita um botão existente")
            .addStringOption((opt) =>
              opt
                .setName("id")
                .setDescription("ID do botão (ex: wave-pass)")
                .setRequired(true),
            ),
        )
        .addSubcommand((sub) =>
          sub
            .setName("remover")
            .setDescription("Remove um botão")
            .addStringOption((opt) =>
              opt
                .setName("id")
                .setDescription("ID do botão a remover")
                .setRequired(true),
            ),
        )
        .addSubcommand((sub) =>
          sub.setName("listar").setDescription("Lista os botões configurados"),
        ),
    );

  const rest = new REST().setToken(token);
  await rest.put(Routes.applicationGuildCommands(clientId, GUILD_ID), {
    body: [comprar.toJSON(), personalizar.toJSON()],
  });

  logger.info("Slash commands registrados: /comprar, /personalizar");
}

// ─── /comprar ────────────────────────────────────────────────────────────────

async function handleSlashComprar(
  interaction: ChatInputCommandInteraction,
): Promise<void> {
  const config = loadConfig();
  const { embed, rows } = buildEmbedAndRows(config);
  await interaction.reply({ embeds: [embed], components: rows });
}

// ─── /personalizar embed ─────────────────────────────────────────────────────

async function handlePersonalizarEmbed(
  interaction: ChatInputCommandInteraction,
): Promise<void> {
  const config = loadConfig();

  const modal = new ModalBuilder()
    .setCustomId("modal_embed")
    .setTitle("✏️ Editar embed do painel");

  modal.addComponents(
    new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder()
        .setCustomId("embed_title")
        .setLabel("Título")
        .setStyle(TextInputStyle.Short)
        .setValue(config.embed.title)
        .setMaxLength(256)
        .setRequired(true),
    ),
    new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder()
        .setCustomId("embed_description")
        .setLabel("Descrição (suporta \\n para quebra de linha)")
        .setStyle(TextInputStyle.Paragraph)
        .setValue(config.embed.description)
        .setMaxLength(2000)
        .setRequired(true),
    ),
    new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder()
        .setCustomId("embed_color")
        .setLabel("Cor (hex, ex: #5865F2)")
        .setStyle(TextInputStyle.Short)
        .setValue(config.embed.color)
        .setMaxLength(7)
        .setRequired(true),
    ),
    new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder()
        .setCustomId("embed_footer")
        .setLabel("Rodapé")
        .setStyle(TextInputStyle.Short)
        .setValue(config.embed.footer)
        .setMaxLength(256)
        .setRequired(true),
    ),
  );

  await interaction.showModal(modal);
}

// ─── /personalizar botao adicionar ───────────────────────────────────────────

async function handleBotaoAdicionar(
  interaction: ChatInputCommandInteraction,
): Promise<void> {
  const modal = new ModalBuilder()
    .setCustomId("modal_botao_add")
    .setTitle("➕ Adicionar botão");

  modal.addComponents(
    new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder()
        .setCustomId("btn_id")
        .setLabel("ID único (sem espaços, ex: vip-mensal)")
        .setStyle(TextInputStyle.Short)
        .setMaxLength(32)
        .setRequired(true),
    ),
    new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder()
        .setCustomId("btn_label")
        .setLabel("Texto do botão (ex: ⭐ VIP Mensal — R$ 50)")
        .setStyle(TextInputStyle.Short)
        .setMaxLength(80)
        .setRequired(true),
    ),
    new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder()
        .setCustomId("btn_price")
        .setLabel("Preço em reais (ex: 50.00)")
        .setStyle(TextInputStyle.Short)
        .setMaxLength(10)
        .setRequired(true),
    ),
    new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder()
        .setCustomId("btn_roleid")
        .setLabel("ID do cargo a atribuir após pagamento")
        .setStyle(TextInputStyle.Short)
        .setMaxLength(20)
        .setRequired(true),
    ),
    new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder()
        .setCustomId("btn_style")
        .setLabel("Estilo: Primary | Secondary | Success | Danger")
        .setStyle(TextInputStyle.Short)
        .setValue("Primary")
        .setMaxLength(10)
        .setRequired(true),
    ),
  );

  await interaction.showModal(modal);
}

// ─── /personalizar botao editar ──────────────────────────────────────────────

async function handleBotaoEditar(
  interaction: ChatInputCommandInteraction,
): Promise<void> {
  const id = interaction.options.getString("id", true);
  const config = loadConfig();
  const product = config.products.find((p) => p.id === id);

  if (!product) {
    await interaction.reply({
      content: `❌ Nenhum botão com ID \`${id}\` encontrado. Use \`/personalizar botao listar\` para ver os IDs.`,
      ephemeral: true,
    });
    return;
  }

  const modal = new ModalBuilder()
    .setCustomId(`modal_botao_edit:${id}`)
    .setTitle(`✏️ Editar botão: ${id}`);

  modal.addComponents(
    new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder()
        .setCustomId("btn_label")
        .setLabel("Texto do botão")
        .setStyle(TextInputStyle.Short)
        .setValue(product.buttonLabel)
        .setMaxLength(80)
        .setRequired(true),
    ),
    new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder()
        .setCustomId("btn_name")
        .setLabel("Nome do produto")
        .setStyle(TextInputStyle.Short)
        .setValue(product.name)
        .setMaxLength(100)
        .setRequired(true),
    ),
    new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder()
        .setCustomId("btn_price")
        .setLabel("Preço em reais (ex: 50.00)")
        .setStyle(TextInputStyle.Short)
        .setValue(String(product.price))
        .setMaxLength(10)
        .setRequired(true),
    ),
    new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder()
        .setCustomId("btn_roleid")
        .setLabel("ID do cargo")
        .setStyle(TextInputStyle.Short)
        .setValue(product.roleId)
        .setMaxLength(20)
        .setRequired(true),
    ),
    new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder()
        .setCustomId("btn_style")
        .setLabel("Estilo: Primary | Secondary | Success | Danger")
        .setStyle(TextInputStyle.Short)
        .setValue(product.buttonStyle)
        .setMaxLength(10)
        .setRequired(true),
    ),
  );

  await interaction.showModal(modal);
}

// ─── /personalizar botao remover ─────────────────────────────────────────────

async function handleBotaoRemover(
  interaction: ChatInputCommandInteraction,
): Promise<void> {
  const id = interaction.options.getString("id", true);
  const config = loadConfig();
  const index = config.products.findIndex((p) => p.id === id);

  if (index === -1) {
    await interaction.reply({
      content: `❌ Nenhum botão com ID \`${id}\` encontrado.`,
      ephemeral: true,
    });
    return;
  }

  const removed = config.products.splice(index, 1)[0]!;
  saveConfig(config);

  await interaction.reply({
    content: `🗑️ Botão **${removed.buttonLabel}** removido com sucesso.`,
    ephemeral: true,
  });
}

// ─── /personalizar botao listar ──────────────────────────────────────────────

async function handleBotaoListar(
  interaction: ChatInputCommandInteraction,
): Promise<void> {
  const config = loadConfig();

  if (config.products.length === 0) {
    await interaction.reply({
      content: "Nenhum botão configurado ainda.",
      ephemeral: true,
    });
    return;
  }

  const lines = config.products.map(
    (p, i) =>
      `**${i + 1}.** \`${p.id}\` — ${p.buttonLabel} | R$ ${p.price.toFixed(2)} | ${p.buttonStyle}`,
  );

  await interaction.reply({
    embeds: [
      new EmbedBuilder()
        .setTitle("🔘 Botões configurados")
        .setDescription(lines.join("\n"))
        .setColor(0x5865f2),
    ],
    ephemeral: true,
  });
}

// ─── Modal Submits ────────────────────────────────────────────────────────────

async function handleModalSubmit(
  interaction: ModalSubmitInteraction,
): Promise<void> {
  const { customId } = interaction;

  // Modal: editar embed
  if (customId === "modal_embed") {
    const config = loadConfig();
    config.embed.title = interaction.fields.getTextInputValue("embed_title");
    config.embed.description = interaction.fields
      .getTextInputValue("embed_description")
      .replace(/\\n/g, "\n");
    config.embed.color = toValidHex(
      interaction.fields.getTextInputValue("embed_color"),
    );
    config.embed.footer = interaction.fields.getTextInputValue("embed_footer");
    saveConfig(config);

    await interaction.reply({
      content: "✅ Embed atualizado! Use `/comprar` para ver o resultado.",
      ephemeral: true,
    });
    return;
  }

  // Modal: adicionar botão
  if (customId === "modal_botao_add") {
    const config = loadConfig();
    const id = interaction.fields
      .getTextInputValue("btn_id")
      .trim()
      .replace(/\s+/g, "-");

    if (config.products.some((p) => p.id === id)) {
      await interaction.reply({
        content: `❌ Já existe um botão com ID \`${id}\`. Escolha outro ID.`,
        ephemeral: true,
      });
      return;
    }

    const price = parseFloat(
      interaction.fields.getTextInputValue("btn_price").replace(",", "."),
    );

    if (isNaN(price) || price <= 0) {
      await interaction.reply({
        content: "❌ Preço inválido. Use o formato: `50.00`",
        ephemeral: true,
      });
      return;
    }

    config.products.push({
      id,
      buttonLabel: interaction.fields.getTextInputValue("btn_label"),
      name: interaction.fields.getTextInputValue("btn_label"),
      price,
      roleId: interaction.fields.getTextInputValue("btn_roleid").trim(),
      buttonStyle: toValidStyle(
        interaction.fields.getTextInputValue("btn_style"),
      ),
    });

    saveConfig(config);

    await interaction.reply({
      content: `✅ Botão \`${id}\` adicionado! Use \`/comprar\` para ver o painel atualizado.`,
      ephemeral: true,
    });
    return;
  }

  // Modal: editar botão existente
  if (customId.startsWith("modal_botao_edit:")) {
    const id = customId.replace("modal_botao_edit:", "");
    const config = loadConfig();
    const product = config.products.find((p) => p.id === id);

    if (!product) {
      await interaction.reply({
        content: `❌ Botão \`${id}\` não encontrado.`,
        ephemeral: true,
      });
      return;
    }

    const price = parseFloat(
      interaction.fields.getTextInputValue("btn_price").replace(",", "."),
    );

    if (isNaN(price) || price <= 0) {
      await interaction.reply({
        content: "❌ Preço inválido. Use o formato: `50.00`",
        ephemeral: true,
      });
      return;
    }

    product.buttonLabel = interaction.fields.getTextInputValue("btn_label");
    product.name = interaction.fields.getTextInputValue("btn_name");
    product.price = price;
    product.roleId = interaction.fields.getTextInputValue("btn_roleid").trim();
    product.buttonStyle = toValidStyle(
      interaction.fields.getTextInputValue("btn_style"),
    );

    saveConfig(config);

    await interaction.reply({
      content: `✅ Botão \`${id}\` atualizado! Use \`/comprar\` para ver o painel.`,
      ephemeral: true,
    });
    return;
  }
}

// ─── Botão de compra ─────────────────────────────────────────────────────────

async function handleBuyButton(interaction: Interaction): Promise<void> {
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

    await interaction.editReply({ embeds: [replyEmbed], files: [attachment] });
    logger.info(
      { billingId, userId: interaction.user.id, product: product.id },
      "Pix enviado ao usuário",
    );
  } catch (err) {
    logger.error({ err }, "Erro ao gerar cobrança");
    await interaction.editReply({
      content: "❌ Ocorreu um erro ao gerar o Pix. Tente novamente em instantes.",
    });
  }
}

// ─── Atribuir cargo ──────────────────────────────────────────────────────────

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
    if (interaction.isChatInputCommand()) {
      if (interaction.commandName === "comprar") {
        await handleSlashComprar(interaction);
      } else if (interaction.commandName === "personalizar") {
        const sub = interaction.options.getSubcommand(false);
        const group = interaction.options.getSubcommandGroup(false);

        if (!group && sub === "embed") {
          await handlePersonalizarEmbed(interaction);
        } else if (group === "botao") {
          if (sub === "adicionar") await handleBotaoAdicionar(interaction);
          else if (sub === "editar") await handleBotaoEditar(interaction);
          else if (sub === "remover") await handleBotaoRemover(interaction);
          else if (sub === "listar") await handleBotaoListar(interaction);
        }
      }
    } else if (interaction.isModalSubmit()) {
      await handleModalSubmit(interaction);
    } else {
      await handleBuyButton(interaction);
    }
  });

  const token = process.env["DISCORD_TOKEN"];
  if (!token) throw new Error("DISCORD_TOKEN não configurado");
  await client.login(token);
}
