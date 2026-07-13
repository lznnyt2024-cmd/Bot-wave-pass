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

type ButtonType = "buy" | "info";

interface ProductConfig {
  id: string;
  type: ButtonType;
  buttonLabel: string;
  buttonStyle: "Primary" | "Secondary" | "Success" | "Danger";
  // Campos de compra
  name?: string;
  price?: number;
  roleId?: string;
  // Campos de informação
  embedTitle?: string;
  message?: string;
}

interface ProductsConfig {
  storeOpen: boolean;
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
  const statusLine = config.storeOpen
    ? ""
    : "\n\n🔴 **Vendas temporariamente fechadas.** Em breve voltaremos!";

  const embed = new EmbedBuilder()
    .setColor(config.storeOpen ? hexToNumber(config.embed.color) : 0xed4245)
    .setTitle(config.embed.title)
    .setDescription(config.embed.description + statusLine)
    .setFooter({ text: config.embed.footer })
    .setTimestamp();

  const rows: ActionRowBuilder<ButtonBuilder>[] = [];
  for (let i = 0; i < config.products.length; i += 5) {
    const chunk = config.products.slice(i, i + 5);
    rows.push(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        chunk.map((p) =>
          new ButtonBuilder()
            .setCustomId(`btn_${p.id}`)
            .setLabel(p.buttonLabel)
            .setStyle(styleMap[p.buttonStyle] ?? ButtonStyle.Primary)
            .setDisabled(p.type === "buy" && !config.storeOpen),
        ),
      ),
    );
  }

  return { embed, rows };
}

// ─── Painel de status ─────────────────────────────────────────────────────────

function buildStatusPanel(storeOpen: boolean): { embed: EmbedBuilder; row: ActionRowBuilder<ButtonBuilder> } {
  const embed = new EmbedBuilder()
    .setColor(storeOpen ? 0x57f287 : 0xed4245)
    .setTitle("⚙️ Controle de Vendas")
    .addFields({ name: "Status atual", value: storeOpen ? "🟢 Aberta" : "🔴 Fechada", inline: false })
    .setDescription("Use os botões abaixo para abrir ou fechar as vendas.\nO painel público será atualizado automaticamente.")
    .setTimestamp();

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId("status_open")
      .setLabel("🟢 Abrir Vendas")
      .setStyle(ButtonStyle.Success)
      .setDisabled(storeOpen),
    new ButtonBuilder()
      .setCustomId("status_close")
      .setLabel("🔴 Fechar Vendas")
      .setStyle(ButtonStyle.Danger)
      .setDisabled(!storeOpen),
  );

  return { embed, row };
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

  const status = new SlashCommandBuilder()
    .setName("status")
    .setDescription("Abre o painel de controle de vendas")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild);

  const rest = new REST().setToken(token);
  await rest.put(Routes.applicationGuildCommands(clientId, GUILD_ID), {
    body: [comprar.toJSON(), personalizar.toJSON(), status.toJSON()],
  });

  logger.info("Slash commands registrados: /comprar, /personalizar, /status");
}

// ─── Menu principal ───────────────────────────────────────────────────────────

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
          .setLabel("➕ Adicionar botão de compra")
          .setDescription("Novo botão que gera um Pix")
          .setValue("botao_add_buy"),
        new StringSelectMenuOptionBuilder()
          .setLabel("➕ Adicionar botão de informação")
          .setDescription("Botão que exibe uma mensagem")
          .setValue("botao_add_info"),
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

function buildBotaoBuyModal(existing?: ProductConfig): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(existing ? `modal_edit_buy:${existing.id}` : "modal_add_buy")
    .setTitle(existing ? `✏️ Editar: ${existing.id}` : "➕ Botão de compra")
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId("btn_label")
          .setLabel("Texto do botão")
          .setStyle(TextInputStyle.Short)
          .setValue(existing?.buttonLabel ?? "")
          .setMaxLength(80)
          .setRequired(true),
      ),
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId("btn_price")
          .setLabel("Preço em reais (ex: 50.00)")
          .setStyle(TextInputStyle.Short)
          .setValue(existing ? String(existing.price ?? "") : "")
          .setMaxLength(10)
          .setRequired(true),
      ),
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId("btn_roleid")
          .setLabel("ID do cargo após pagamento")
          .setStyle(TextInputStyle.Short)
          .setValue(existing?.roleId ?? "")
          .setMaxLength(20)
          .setRequired(true),
      ),
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId("btn_style")
          .setLabel("Cor: Primary | Secondary | Success | Danger")
          .setStyle(TextInputStyle.Short)
          .setValue(existing?.buttonStyle ?? "Success")
          .setMaxLength(10)
          .setRequired(true),
      ),
    );
}

function buildBotaoInfoModal(existing?: ProductConfig): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(existing ? `modal_edit_info:${existing.id}` : "modal_add_info")
    .setTitle(existing ? `✏️ Editar: ${existing.id}` : "➕ Botão de informação")
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId("btn_label")
          .setLabel("Texto do botão")
          .setStyle(TextInputStyle.Short)
          .setValue(existing?.buttonLabel ?? "")
          .setMaxLength(80)
          .setRequired(true),
      ),
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId("btn_embed_title")
          .setLabel("Título do embed")
          .setStyle(TextInputStyle.Short)
          .setValue(existing?.embedTitle ?? "")
          .setMaxLength(256)
          .setRequired(true),
      ),
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId("btn_message")
          .setLabel("Conteúdo (use \\n para pular linha)")
          .setStyle(TextInputStyle.Paragraph)
          .setValue(existing?.message ?? "")
          .setMaxLength(4000)
          .setRequired(true),
      ),
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId("btn_style")
          .setLabel("Cor: Primary | Secondary | Success | Danger")
          .setStyle(TextInputStyle.Short)
          .setValue(existing?.buttonStyle ?? "Secondary")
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
  return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(customId)
      .setPlaceholder(placeholder)
      .addOptions(
        products.map((p) =>
          new StringSelectMenuOptionBuilder()
            .setLabel(p.buttonLabel.slice(0, 100))
            .setDescription(
              p.type === "buy"
                ? `Compra | R$ ${(p.price ?? 0).toFixed(2)} | ${p.buttonStyle}`
                : `Informação | ${p.buttonStyle}`,
            )
            .setValue(p.id),
        ),
      ),
  );
}

// ─── Handler do menu principal ────────────────────────────────────────────────

async function handleMenuPersonalizar(
  interaction: StringSelectMenuInteraction,
): Promise<void> {
  const choice = interaction.values[0]!;
  const config = loadConfig();

  if (choice === "embed") {
    await interaction.showModal(buildEmbedModal(config));
    return;
  }

  if (choice === "botao_add_buy") {
    await interaction.showModal(buildBotaoBuyModal());
    return;
  }

  if (choice === "botao_add_info") {
    await interaction.showModal(buildBotaoInfoModal());
    return;
  }

  if (choice === "botao_list") {
    if (config.products.length === 0) {
      await interaction.update({
        content: "Nenhum botão configurado ainda.",
        embeds: [],
        components: [buildMainMenu()],
      });
      return;
    }
    const lines = config.products.map(
      (p, i) =>
        `**${i + 1}.** \`${p.id}\` — ${p.buttonLabel} | ${p.type === "buy" ? `R$ ${(p.price ?? 0).toFixed(2)}` : "Informação"} | ${p.buttonStyle}`,
    );
    await interaction.update({
      content: "",
      embeds: [
        new EmbedBuilder()
          .setTitle("🔘 Botões configurados")
          .setDescription(lines.join("\n"))
          .setColor(0x5865f2),
      ],
      components: [buildMainMenu()],
    });
    return;
  }

  if (choice === "botao_edit" || choice === "botao_remove") {
    if (config.products.length === 0) {
      await interaction.update({
        content: "Nenhum botão para editar/remover.",
        embeds: [],
        components: [buildMainMenu()],
      });
      return;
    }
    const menuId = choice === "botao_edit" ? "menu_botao_edit" : "menu_botao_remove";
    const placeholder =
      choice === "botao_edit" ? "Qual botão deseja editar?" : "Qual botão deseja remover?";

    await interaction.update({
      content: choice === "botao_edit" ? "Selecione o botão para editar:" : "Selecione o botão para remover:",
      embeds: [],
      components: [
        buildBotaoSelectMenu(menuId, placeholder, config.products),
        buildMainMenu(),
      ],
    });
    return;
  }
}

// ─── Handler seleção de botão ─────────────────────────────────────────────────

async function handleBotaoSelect(
  interaction: StringSelectMenuInteraction,
): Promise<void> {
  const id = interaction.values[0]!;
  const config = loadConfig();
  const product = config.products.find((p) => p.id === id);

  if (interaction.customId === "menu_botao_edit") {
    if (!product) {
      await interaction.update({ content: `❌ Botão \`${id}\` não encontrado.`, embeds: [], components: [buildMainMenu()] });
      return;
    }
    // Mostra o modal correto de acordo com o tipo
    await interaction.showModal(
      product.type === "info"
        ? buildBotaoInfoModal(product)
        : buildBotaoBuyModal(product),
    );
    return;
  }

  if (interaction.customId === "menu_botao_remove") {
    const index = config.products.findIndex((p) => p.id === id);
    if (index === -1) {
      await interaction.update({ content: `❌ Botão \`${id}\` não encontrado.`, embeds: [], components: [buildMainMenu()] });
      return;
    }
    const removed = config.products.splice(index, 1)[0]!;
    saveConfig(config);
    await interaction.update({
      content: `🗑️ Botão **${removed.buttonLabel}** removido.`,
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

  // Editar embed
  if (customId === "modal_embed") {
    const config = loadConfig();
    config.embed.title = interaction.fields.getTextInputValue("embed_title");
    config.embed.description = interaction.fields
      .getTextInputValue("embed_description")
      .replace(/\\n/g, "\n");
    config.embed.color = toValidHex(interaction.fields.getTextInputValue("embed_color"));
    config.embed.footer = interaction.fields.getTextInputValue("embed_footer");
    saveConfig(config);
    await interaction.reply({ content: "✅ Embed atualizado! Use `/comprar` para ver.", ephemeral: true });
    return;
  }

  // Adicionar botão de compra
  if (customId === "modal_add_buy") {
    const config = loadConfig();
    const label = interaction.fields.getTextInputValue("btn_label");
    const price = parseFloat(interaction.fields.getTextInputValue("btn_price").replace(",", "."));
    if (isNaN(price) || price <= 0) {
      await interaction.reply({ content: "❌ Preço inválido. Use o formato: `50.00`", ephemeral: true });
      return;
    }
    // Gera ID a partir do label
    const id = label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 32) + "-" + Date.now().toString().slice(-4);
    config.products.push({
      id,
      type: "buy",
      buttonLabel: label,
      buttonStyle: toValidStyle(interaction.fields.getTextInputValue("btn_style")),
      name: label,
      price,
      roleId: interaction.fields.getTextInputValue("btn_roleid").trim(),
    });
    saveConfig(config);
    await interaction.reply({ content: `✅ Botão de compra **${label}** adicionado!`, ephemeral: true });
    return;
  }

  // Adicionar botão de informação
  if (customId === "modal_add_info") {
    const config = loadConfig();
    const label = interaction.fields.getTextInputValue("btn_label");
    const id = label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 32) + "-" + Date.now().toString().slice(-4);
    config.products.push({
      id,
      type: "info",
      buttonLabel: label,
      buttonStyle: toValidStyle(interaction.fields.getTextInputValue("btn_style")),
      embedTitle: interaction.fields.getTextInputValue("btn_embed_title"),
      message: interaction.fields.getTextInputValue("btn_message").replace(/\\n/g, "\n"),
    });
    saveConfig(config);
    await interaction.reply({ content: `✅ Botão de informação **${label}** adicionado!`, ephemeral: true });
    return;
  }

  // Editar botão de compra
  if (customId.startsWith("modal_edit_buy:")) {
    const id = customId.replace("modal_edit_buy:", "");
    const config = loadConfig();
    const product = config.products.find((p) => p.id === id);
    if (!product) { await interaction.reply({ content: `❌ Botão \`${id}\` não encontrado.`, ephemeral: true }); return; }
    const price = parseFloat(interaction.fields.getTextInputValue("btn_price").replace(",", "."));
    if (isNaN(price) || price <= 0) {
      await interaction.reply({ content: "❌ Preço inválido. Use o formato: `50.00`", ephemeral: true });
      return;
    }
    product.buttonLabel = interaction.fields.getTextInputValue("btn_label");
    product.name = product.buttonLabel;
    product.price = price;
    product.roleId = interaction.fields.getTextInputValue("btn_roleid").trim();
    product.buttonStyle = toValidStyle(interaction.fields.getTextInputValue("btn_style"));
    saveConfig(config);
    await interaction.reply({ content: `✅ Botão \`${id}\` atualizado!`, ephemeral: true });
    return;
  }

  // Editar botão de informação
  if (customId.startsWith("modal_edit_info:")) {
    const id = customId.replace("modal_edit_info:", "");
    const config = loadConfig();
    const product = config.products.find((p) => p.id === id);
    if (!product) { await interaction.reply({ content: `❌ Botão \`${id}\` não encontrado.`, ephemeral: true }); return; }
    product.buttonLabel = interaction.fields.getTextInputValue("btn_label");
    product.embedTitle = interaction.fields.getTextInputValue("btn_embed_title");
    product.message = interaction.fields.getTextInputValue("btn_message").replace(/\\n/g, "\n");
    product.buttonStyle = toValidStyle(interaction.fields.getTextInputValue("btn_style"));
    saveConfig(config);
    await interaction.reply({ content: `✅ Botão \`${id}\` atualizado!`, ephemeral: true });
    return;
  }
}

// ─── Cliques nos botões do painel ─────────────────────────────────────────────

async function handlePanelButton(interaction: Interaction): Promise<void> {
  if (!interaction.isButton() || !interaction.customId.startsWith("btn_")) return;

  const productId = interaction.customId.replace("btn_", "");
  const config = loadConfig();
  const product = config.products.find((p) => p.id === productId);

  if (!product) {
    await interaction.reply({ content: "❌ Produto não encontrado.", ephemeral: true });
    return;
  }

  // Botão de informação — exibe como embed
  if (product.type === "info") {
    await interaction.reply({
      embeds: [
        new EmbedBuilder()
          .setColor(0x5865f2)
          .setTitle(product.embedTitle ?? product.buttonLabel)
          .setDescription(product.message ?? "Sem conteúdo configurado."),
      ],
      ephemeral: true,
    });
    return;
  }

  // Botão de compra — gera Pix
  await interaction.deferReply({ flags: 64 });

  try {
    const { billingId, pixCode, billingUrl, qrCodeBuffer } =
      await createBilling(interaction.user.id, product.name ?? product.buttonLabel, product.price ?? 0);

    registerPayment(billingId, interaction.user.id, product.roleId ?? "");

    const attachment = new AttachmentBuilder(qrCodeBuffer, { name: "qrcode.png" });

    const replyEmbed = new EmbedBuilder()
      .setColor(0x00c853)
      .setTitle("✅ Pix gerado!")
      .setDescription(
        [
          `**Produto:** ${product.name ?? product.buttonLabel}`,
          `**Valor:** R$ ${(product.price ?? 0).toFixed(2).replace(".", ",")}`,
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
    logger.info({ billingId, userId: interaction.user.id, product: product.id }, "Pix enviado");
  } catch (err) {
    logger.error({ err }, "Erro ao gerar cobrança");
    await interaction.editReply({ content: "❌ Erro ao gerar o Pix. Tente novamente." });
  }
}

// ─── Atribuir cargo ───────────────────────────────────────────────────────────

export async function assignRole(discordUserId: string, roleId: string): Promise<void> {
  try {
    const guild = await client.guilds.fetch(GUILD_ID);
    const member = await guild.members.fetch(discordUserId);
    await member.roles.add(roleId);
    logger.info({ discordUserId, roleId }, "Cargo atribuído");
    try {
      const config = loadConfig();
      const product = config.products.find((p) => p.roleId === roleId);
      await member.send(`🎉 Pagamento confirmado! Você recebeu o cargo **${product?.name ?? ""}** no servidor.`);
    } catch { /* DM bloqueada */ }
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
        } else if (interaction.commandName === "status") {
          const config = loadConfig();
          const { embed, row } = buildStatusPanel(config.storeOpen);
          await interaction.reply({ embeds: [embed], components: [row], ephemeral: true });
        }
      } else if (interaction.isStringSelectMenu()) {
        if (interaction.customId === "menu_personalizar") {
          await handleMenuPersonalizar(interaction);
        } else if (interaction.customId === "menu_botao_edit" || interaction.customId === "menu_botao_remove") {
          await handleBotaoSelect(interaction);
        }
      } else if (interaction.isModalSubmit()) {
        await handleModalSubmit(interaction);
      } else if (interaction.isButton()) {
        // Botões de controle de status
        if (interaction.customId === "status_open" || interaction.customId === "status_close") {
          const config = loadConfig();
          config.storeOpen = interaction.customId === "status_open";
          saveConfig(config);
          const { embed, row } = buildStatusPanel(config.storeOpen);
          await interaction.update({ embeds: [embed], components: [row] });
          logger.info({ storeOpen: config.storeOpen }, "Status da loja alterado");
        } else {
          await handlePanelButton(interaction);
        }
      }
    } catch (err) {
      logger.error({ err }, "Erro não tratado em interaction");
      try {
        if (interaction.isRepliable() && !interaction.replied && !interaction.deferred) {
          await interaction.reply({ content: "❌ Ocorreu um erro inesperado.", ephemeral: true });
        }
      } catch { /* silencioso */ }
    }
  });

  const token = process.env["DISCORD_TOKEN"];
  if (!token) throw new Error("DISCORD_TOKEN não configurado");
  await client.login(token);
}
