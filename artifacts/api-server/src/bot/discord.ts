import {
  Client,
  GatewayIntentBits,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  AttachmentBuilder,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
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
  type StringSelectMenuInteraction,
} from "discord.js";
import { readFileSync, writeFileSync } from "fs";
import { join } from "path";
import { createBilling } from "./abacatepay";
import { registerPayment } from "./store";
import { logger } from "../lib/logger";

const CONFIG_PATH = join(process.cwd(), "src/bot/products.json");
const GUILD_ID = process.env["DISCORD_GUILD_ID"]!;

// ─── Tipos ───────────────────────────────────────────────────────────────────

interface ProductConfig {
  id: string;
  buttonLabel: string;
  buttonStyle: "Primary" | "Secondary" | "Success" | "Danger";
  name: string;
  price: number;
  roleId: string;
}

interface ProductsConfig {
  embed: { title: string; description: string; color: string; footer: string };
  products: ProductConfig[];
}

// ─── Config I/O ──────────────────────────────────────────────────────────────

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

// ─── Cliente ─────────────────────────────────────────────────────────────────

export const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers],
});

// ─── Registro de comandos ─────────────────────────────────────────────────────

async function registerCommands(): Promise<void> {
  const token = process.env["DISCORD_TOKEN"]!;
  const clientId = client.user!.id;

  const comprar = new SlashCommandBuilder()
    .setName("comprar")
    .setDescription("Envia o painel de vendas");

  const personalizar = new SlashCommandBuilder()
    .setName("personalizar")
    .setDescription("Personaliza o painel de vendas")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild);

  const rest = new REST().setToken(token);
  await rest.put(Routes.applicationGuildCommands(clientId, GUILD_ID), {
    body: [comprar.toJSON(), personalizar.toJSON()],
  });

  logger.info("Slash commands registrados: /comprar, /personalizar");
}

// ─── Menu principal do /personalizar ─────────────────────────────────────────

function buildMainMenu(): ActionRowBuilder<StringSelectMenuBuilder> {
  return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId("menu_personalizar")
      .setPlaceholder("O que você quer personalizar?")
      .addOptions(
        new StringSelectMenuOptionBuilder()
          .setLabel("📝 Editar embed")
          .setDescription("Título, descrição, cor e rodapé")
          .setValue("embed"),
        new StringSelectMenuOptionBuilder()
          .setLabel("➕ Adicionar botão")
          .setDescription("Cria um novo botão no painel")
          .setValue("botao_add"),
        new StringSelectMenuOptionBuilder()
          .setLabel("✏️ Editar botão")
          .setDescription("Altera texto, preço, cor ou cargo")
          .setValue("botao_edit"),
        new StringSelectMenuOptionBuilder()
          .setLabel("🗑️ Remover botão")
          .setDescription("Remove um botão do painel")
          .setValue("botao_remove"),
        new StringSelectMenuOptionBuilder()
          .setLabel("📋 Ver botões")
          .setDescription("Lista todos os botões configurados")
          .setValue("botao_list"),
      ),
  );
}

// ─── Modais ───────────────────────────────────────────────────────────────────

function buildEmbedModal(config: ProductsConfig): ModalBuilder {
  return new ModalBuilder()
    .setCustomId("modal_embed")
    .setTitle("✏️ Editar embed")
    .addComponents(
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
          .setLabel("Descrição (use \\n para pular linha)")
          .setStyle(TextInputStyle.Paragraph)
          .setValue(config.embed.description)
          .setMaxLength(2000)
          .setRequired(true),
      ),
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId("embed_color")
          .setLabel("Cor em hex (ex: #5865F2)")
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
}

function buildBotaoAddModal(): ModalBuilder {
  return new ModalBuilder()
    .setCustomId("modal_botao_add")
    .setTitle("➕ Adicionar botão")
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId("btn_id")
          .setLabel("ID único (ex: vip-mensal, sem espaços)")
          .setStyle(TextInputStyle.Short)
          .setMaxLength(32)
          .setRequired(true),
      ),
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId("btn_label")
          .setLabel("Texto do botão")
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
          .setLabel("ID do cargo após pagamento")
          .setStyle(TextInputStyle.Short)
          .setMaxLength(20)
          .setRequired(true),
      ),
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId("btn_style")
          .setLabel("Cor: Primary | Secondary | Success | Danger")
          .setStyle(TextInputStyle.Short)
          .setValue("Primary")
          .setMaxLength(10)
          .setRequired(true),
      ),
    );
}

function buildBotaoEditModal(product: ProductConfig): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(`modal_botao_edit:${product.id}`)
    .setTitle(`✏️ Editar: ${product.id}`)
    .addComponents(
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
          .setLabel("ID do cargo após pagamento")
          .setStyle(TextInputStyle.Short)
          .setValue(product.roleId)
          .setMaxLength(20)
          .setRequired(true),
      ),
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId("btn_style")
          .setLabel("Cor: Primary | Secondary | Success | Danger")
          .setStyle(TextInputStyle.Short)
          .setValue(product.buttonStyle)
          .setMaxLength(10)
          .setRequired(true),
      ),
    );
}

function buildBotaoSelectMenu(
  customId: string,
  placeholder: string,
  products: ProductConfig[],
): ActionRowBuilder<StringSelectMenuBuilder> {
  const options = products.map((p) =>
    new StringSelectMenuOptionBuilder()
      .setLabel(p.buttonLabel.slice(0, 100))
      .setDescription(`ID: ${p.id} | R$ ${p.price.toFixed(2)}`)
      .setValue(p.id),
  );

  return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(customId)
      .setPlaceholder(placeholder)
      .addOptions(options),
  );
}

// ─── Handler do menu principal ────────────────────────────────────────────────

async function handleMenuPersonalizar(
  interaction: StringSelectMenuInteraction,
): Promise<void> {
  const choice = interaction.values[0];
  const config = loadConfig();

  if (choice === "embed") {
    await interaction.showModal(buildEmbedModal(config));
    return;
  }

  if (choice === "botao_add") {
    await interaction.showModal(buildBotaoAddModal());
    return;
  }

  if (choice === "botao_list") {
    if (config.products.length === 0) {
      await interaction.update({
        content: "Nenhum botão configurado ainda.",
        components: [buildMainMenu()],
      });
      return;
    }
    const lines = config.products.map(
      (p, i) =>
        `**${i + 1}.** \`${p.id}\` — ${p.buttonLabel}\n> R$ ${p.price.toFixed(2)} | ${p.buttonStyle} | Cargo: \`${p.roleId}\``,
    );
    await interaction.update({
      content: "",
      embeds: [
        new EmbedBuilder()
          .setTitle("🔘 Botões configurados")
          .setDescription(lines.join("\n\n"))
          .setColor(0x5865f2),
      ],
      components: [buildMainMenu()],
    });
    return;
  }

  if (choice === "botao_edit" || choice === "botao_remove") {
    if (config.products.length === 0) {
      await interaction.update({
        content: "Nenhum botão configurado para editar/remover.",
        components: [buildMainMenu()],
      });
      return;
    }

    const menuId =
      choice === "botao_edit" ? "menu_botao_edit" : "menu_botao_remove";
    const placeholder =
      choice === "botao_edit"
        ? "Qual botão deseja editar?"
        : "Qual botão deseja remover?";

    await interaction.update({
      content:
        choice === "botao_edit"
          ? "Selecione o botão que deseja editar:"
          : "Selecione o botão que deseja remover:",
      embeds: [],
      components: [
        buildBotaoSelectMenu(menuId, placeholder, config.products),
        buildMainMenu(),
      ],
    });
    return;
  }
}

// ─── Handler de seleção de botão (editar / remover) ──────────────────────────

async function handleBotaoSelect(
  interaction: StringSelectMenuInteraction,
): Promise<void> {
  const id = interaction.values[0]!;
  const config = loadConfig();
  const product = config.products.find((p) => p.id === id);

  if (interaction.customId === "menu_botao_edit") {
    if (!product) {
      await interaction.update({
        content: `❌ Botão \`${id}\` não encontrado.`,
        components: [buildMainMenu()],
      });
      return;
    }
    await interaction.showModal(buildBotaoEditModal(product));
    return;
  }

  if (interaction.customId === "menu_botao_remove") {
    const index = config.products.findIndex((p) => p.id === id);
    if (index === -1) {
      await interaction.update({
        content: `❌ Botão \`${id}\` não encontrado.`,
        components: [buildMainMenu()],
      });
      return;
    }
    const removed = config.products.splice(index, 1)[0]!;
    saveConfig(config);
    await interaction.update({
      content: `🗑️ Botão **${removed.buttonLabel}** removido com sucesso.`,
      embeds: [],
      components: [buildMainMenu()],
    });
    return;
  }
}

// ─── Handler de modais ────────────────────────────────────────────────────────

async function handleModalSubmit(
  interaction: ModalSubmitInteraction,
): Promise<void> {
  const { customId } = interaction;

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

  if (customId === "modal_botao_add") {
    const config = loadConfig();
    const id = interaction.fields
      .getTextInputValue("btn_id")
      .trim()
      .replace(/\s+/g, "-");

    if (config.products.some((p) => p.id === id)) {
      await interaction.reply({
        content: `❌ Já existe um botão com ID \`${id}\`. Escolha outro.`,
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

    const label = interaction.fields.getTextInputValue("btn_label");
    config.products.push({
      id,
      buttonLabel: label,
      name: label,
      price,
      roleId: interaction.fields.getTextInputValue("btn_roleid").trim(),
      buttonStyle: toValidStyle(
        interaction.fields.getTextInputValue("btn_style"),
      ),
    });
    saveConfig(config);

    await interaction.reply({
      content: `✅ Botão \`${id}\` adicionado! Use \`/comprar\` para ver o painel.`,
      ephemeral: true,
    });
    return;
  }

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

// ─── Botão de compra ──────────────────────────────────────────────────────────

async function handleBuyButton(
  interaction: Interaction,
): Promise<void> {
  if (!interaction.isButton() || !interaction.customId.startsWith("buy_"))
    return;

  const productId = interaction.customId.replace("buy_", "");
  const config = loadConfig();
  const product = config.products.find((p) => p.id === productId);

  if (!product) {
    await interaction.reply({
      content: "❌ Produto não encontrado. Contate um administrador.",
      flags: 64, // ephemeral
    });
    return;
  }

  await interaction.deferReply({ flags: 64 }); // ephemeral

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
      content:
        "❌ Ocorreu um erro ao gerar o Pix. Tente novamente em instantes.",
    });
  }
}

// ─── Atribuir cargo ───────────────────────────────────────────────────────────

export async function assignRole(
  discordUserId: string,
  roleId: string,
): Promise<void> {
  try {
    const guild = await client.guilds.fetch(GUILD_ID);
    const member = await guild.members.fetch(discordUserId);
    await member.roles.add(roleId);
    logger.info({ discordUserId, roleId }, "Cargo atribuído");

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

// ─── Inicialização ────────────────────────────────────────────────────────────

export async function startBot(): Promise<void> {
  client.once(Events.ClientReady, async (c) => {
    logger.info({ tag: c.user.tag }, "Bot Discord conectado");
    await registerCommands();
  });

  client.on(Events.InteractionCreate, async (interaction) => {
    try {
      if (interaction.isChatInputCommand()) {
        if (interaction.commandName === "comprar") {
          const config = loadConfig();
          const { embed, rows } = buildEmbedAndRows(config);
          await interaction.reply({ embeds: [embed], components: rows });
        } else if (interaction.commandName === "personalizar") {
          await interaction.reply({
            content: "O que você quer personalizar?",
            components: [buildMainMenu()],
            ephemeral: true,
          });
        }
      } else if (interaction.isStringSelectMenu()) {
        if (interaction.customId === "menu_personalizar") {
          await handleMenuPersonalizar(interaction);
        } else if (
          interaction.customId === "menu_botao_edit" ||
          interaction.customId === "menu_botao_remove"
        ) {
          await handleBotaoSelect(interaction);
        }
      } else if (interaction.isModalSubmit()) {
        await handleModalSubmit(interaction);
      } else if (interaction.isButton()) {
        await handleBuyButton(interaction);
      }
    } catch (err) {
      logger.error({ err }, "Erro não tratado em interaction");
      try {
        const msg = { content: "❌ Ocorreu um erro inesperado.", ephemeral: true };
        if (
          interaction.isRepliable() &&
          !interaction.replied &&
          !interaction.deferred
        ) {
          await interaction.reply(msg);
        }
      } catch {
        // silencioso
      }
    }
  });

  const token = process.env["DISCORD_TOKEN"];
  if (!token) throw new Error("DISCORD_TOKEN não configurado");
  await client.login(token);
}
