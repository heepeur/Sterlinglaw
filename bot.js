const { Client, GatewayIntentBits } = require('discord.js');
const config = require('./config.json');
const createBotAPIServer = require('./apiServer');

// Création du client Discord
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers
  ]
});

client.once('ready', () => {
  console.log(`Bot connecté en tant que ${client.user.tag}`);
  
  // Démarrage de l'API serveur
  createBotAPIServer(client);
});

// Gestion des interactions (boutons)
client.on('interactionCreate', async interaction => {
  if (!interaction.isButton()) return;

  if (interaction.customId.startsWith('call_lawyer_')) {
    const contratId = interaction.customId.split('_')[2];
    
    // Récupérer tous les rôles d'avocats
    const roleMentions = config.ROLE_AVOCAT_PING_IDS
      .filter(id => id && id !== 'ID_ROLE_ASSOCIE') // Filtrer les IDs non configurés
      .map(id => `<@&${id}>`)
      .join(' ');

    await interaction.reply({
      content: `${roleMentions}\n\n🔔 **Demande d'assistance pour le contrat #${contratId}**\n${interaction.user} demande l'aide d'un avocat !`,
      allowedMentions: { roles: config.ROLE_AVOCAT_PING_IDS }
    });
  }
});

client.on('error', console.error);

// Connexion du bot
client.login(config.BOT_TOKEN);