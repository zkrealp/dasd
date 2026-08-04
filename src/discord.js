const https = require('https');

const TOKEN    = process.env.DISCORD_BOT_TOKEN || '';
const GUILD_ID = process.env.DISCORD_GUILD_ID || '';
const CATEGORY = process.env.TICKET_CATEGORY_ID || '';
const STAFF_ROLES = (process.env.TICKET_STAFF_ROLES || '').split(',').map(s => s.trim()).filter(Boolean);

const DISCORD_API = 'discord.com';

function api(path, { method = 'GET', body } = {}) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const req = https.request({
      hostname: DISCORD_API,
      path,
      method,
      headers: {
        'Authorization': `Bot ${TOKEN}`,
        'Content-Type': 'application/json',
        'User-Agent': 'DiscordBot (realpecado, 1.0)'
      }
    }, (res) => {
      let buf = '';
      res.on('data', c => buf += c);
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(buf); } catch (_) {}
        if (res.statusCode >= 400) {
          const err = new Error(json && json.message ? json.message : `Discord API ${res.statusCode}`);
          err.status = res.statusCode;
          err.detail = json;
          reject(err);
        } else {
          resolve(json);
        }
      });
    });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

const PERMS = {
  VIEW_CHANNEL: 1n << 10n,
  SEND_MESSAGES: 1n << 11n,
  READ_MESSAGE_HISTORY: 1n << 16n
};

// Cria o canal do ticket na categoria de compras e posta a mensagem inicial.
async function createPurchaseTicket({ buyerName, buyerId, planName, price, currency }) {
  if (!TOKEN) throw new Error('DISCORD_BOT_TOKEN não configurado');
  if (!GUILD_ID) throw new Error('DISCORD_GUILD_ID não configurado');
  if (!CATEGORY) throw new Error('TICKET_CATEGORY_ID não configurado');

  const base = `ticket-${String(buyerName).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24)}`;
  const name = (base + '-' + Math.random().toString(36).slice(2, 6)).slice(0, 96);

  const allowUser = PERMS.VIEW_CHANNEL | PERMS.SEND_MESSAGES | PERMS.READ_MESSAGE_HISTORY;
  const allowStaff = PERMS.VIEW_CHANNEL | PERMS.SEND_MESSAGES | PERMS.READ_MESSAGE_HISTORY;
  const denyEveryone = PERMS.VIEW_CHANNEL | PERMS.SEND_MESSAGES;

  const overwrites = [
    { id: GUILD_ID, type: 0, deny: denyEveryone.toString() },
    { id: String(buyerId), type: 1, allow: allowUser.toString() },
    ...STAFF_ROLES.map(roleId => ({ id: roleId, type: 0, allow: allowStaff.toString() }))
  ];

  const channel = await api(`/api/v10/guilds/${GUILD_ID}/channels`, {
    method: 'POST',
    body: {
      name,
      type: 0,
      parent_id: CATEGORY,
      topic: `Compra de ${planName} — ${buyerName}`,
      permission_overwrites: overwrites
    }
  });

  const priceTxt = `${currency || 'R$'}${price}`;
  const msg = [
    `## 🎫 Ticket de Compra`,
    ``,
    `**Plano:** ${planName}`,
    `**Preço:** ${priceTxt}/mês`,
    `**Comprador:** <@${buyerId}> (${buyerName})`,
    ``,
    `Envie o comprovante (**PIX**) neste canal. Assim que confirmarmos o pagamento, seu plano será ativado automaticamente.`,
    ``,
    `— equipe REALPECADO`
  ].join('\n');

  try {
    await api(`/api/v10/channels/${channel.id}/messages`, {
      method: 'POST',
      body: { content: msg }
    });
  } catch (_) {}

  return channel;
}

async function sendChannelMessage(channelId, content) {
  return api(`/api/v10/channels/${channelId}/messages`, {
    method: 'POST',
    body: { content: String(content) }
  });
}

async function closeChannel(channelId) {
  return api(`/api/v10/channels/${channelId}`, { method: 'DELETE' });
}

module.exports = { createPurchaseTicket, sendChannelMessage, closeChannel };
