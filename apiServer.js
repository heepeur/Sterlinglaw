const express = require('express');
const config = require('./config.json');

function createBotAPIServer(discordClient) {
  const app = express();
  const PORT = config.PORT_BOT_API;

  app.use(express.json());

  // Middleware de sécurité
  function checkSecret(req, res, next) {
    const secret = req.headers['x-bot-secret'];
    if (secret !== config.BOT_API_SECRET) {
      return res.status(403).json({ error: 'Secret invalide' });
    }
    next();
  }

  app.use(checkSecret);

  // =============================
  //  CHECK-ACCESS
  // =============================
  app.post('/check-access', async (req, res) => {
    const { discordId, guildId } = req.body;

    if (!discordId || !guildId) {
      return res.status(400).json({ error: 'discordId et guildId requis' });
    }

    try {
      const guild = await discordClient.guilds.fetch(guildId);
      const member = await guild.members.fetch(discordId);

      let userGrade = null;
      let accessGranted = false;

      for (const gradeName of config.WHITELISTED_GRADES) {
        const roleId = config.DISCORD_ROLES[gradeName];
        if (roleId && member.roles.cache.has(roleId)) {
          userGrade = gradeName;
          accessGranted = true;
          break;
        }
      }

      res.json({ accessGranted, grade: userGrade });

    } catch (error) {
      console.error('Erreur check-access:', error);
      res.status(500).json({
        error: 'Erreur lors de la vérification',
        accessGranted: false
      });
    }
  });

  // =============================
  //  UPDATE-GRADE
  // =============================
  app.post('/update-grade', async (req, res) => {
    const { discordId, newGrade } = req.body;

    if (!discordId || !newGrade) {
      return res.status(400).json({ error: 'discordId et newGrade requis' });
    }

    if (!config.WHITELISTED_GRADES.includes(newGrade)) {
      return res.status(400).json({ error: 'Grade invalide' });
    }

    try {
      const guild = await discordClient.guilds.fetch(config.DISCORD_GUILD_ID);
      const member = await guild.members.fetch(discordId);

      // Retirer tous les anciens grades
      for (const gradeName of config.WHITELISTED_GRADES) {
        const roleId = config.DISCORD_ROLES[gradeName];
        if (roleId && member.roles.cache.has(roleId)) {
          await member.roles.remove(roleId);
        }
      }

      // Ajouter le nouveau rôle
      const newRoleId = config.DISCORD_ROLES[newGrade];
      if (newRoleId) {
        await member.roles.add(newRoleId);
        return res.json({ success: true, message: 'Grade mis à jour' });
      }

      res.status(400).json({ error: 'ID de rôle non trouvé' });

    } catch (error) {
      console.error('Erreur update-grade:', error);
      res.status(500).json({ error: 'Erreur lors de la mise à jour du grade' });
    }
  });

  // =============================
  //  GET DISPLAY NAME
  // =============================
  app.post('/get-display-name', async (req, res) => {
    const { discordId, guildId } = req.body;

    try {
      const guild = await discordClient.guilds.fetch(guildId);
      const member = await guild.members.fetch(discordId);

      res.json({
        displayName: member.displayName || member.user.username
      });

    } catch (error) {
      console.error('Erreur get-display-name:', error);
      res.status(500).json({ error: 'Erreur', displayName: null });
    }
  });

  // =============================
  //  GET ALL MEMBERS
  // =============================
  app.post('/get-all-members', async (req, res) => {
    const { guildId } = req.body;

    try {
      const guild = await discordClient.guilds.fetch(guildId);
      await guild.members.fetch();

      const members = guild.members.cache.map(member => {
        const grades = [];

        for (const gradeName of config.WHITELISTED_GRADES) {
          const roleId = config.DISCORD_ROLES[gradeName];
          if (roleId && member.roles.cache.has(roleId)) {
            grades.push(gradeName);
          }
        }

        return {
          id: member.user.id,
          username: member.user.username,
          displayName: member.displayName,
          avatar: member.user.avatar,
          currentGrades: grades,
          isBot: member.user.bot
        };
      });

      res.json({
        members: members.filter(m => !m.isBot)
      });

    } catch (error) {
      console.error('Erreur get-all-members:', error);
      res.status(500).json({ error: 'Erreur récupération membres' });
    }
  });

  // =============================
  //  UPDATE MULTIPLE ROLES
  // =============================
  app.post('/update-roles', async (req, res) => {
    const { discordId, roles } = req.body;

    if (!discordId) {
      return res.status(400).json({ error: 'discordId requis' });
    }

    try {
      const guild = await discordClient.guilds.fetch(config.DISCORD_GUILD_ID);
      const member = await guild.members.fetch(discordId);

      // Suppression de tous les grades d'avocat
      for (const gradeName of config.WHITELISTED_GRADES) {
        const roleId = config.DISCORD_ROLES[gradeName];
        if (roleId && member.roles.cache.has(roleId)) {
          await member.roles.remove(roleId);
        }
      }

      // Ajout des nouveaux rôles
      if (roles && roles.length > 0) {
        for (const roleName of roles) {
          if (config.WHITELISTED_GRADES.includes(roleName)) {
            const roleId = config.DISCORD_ROLES[roleName];
            if (roleId) await member.roles.add(roleId);
          }
        }
      }

      res.json({ success: true, message: 'Rôles mis à jour' });

    } catch (error) {
      console.error('Erreur update-roles:', error);
      res.status(500).json({ error: 'Erreur lors de la mise à jour des rôles' });
    }
  });

  // =============================
  //  ADD CLIENT ROLE
  // =============================
  app.post('/add-client-role', async (req, res) => {
    const { username, guildId } = req.body;

    try {
      const guild = await discordClient.guilds.fetch(guildId);
      await guild.members.fetch();

      const member = guild.members.cache.find(
        m => m.user.username.toLowerCase() === username.toLowerCase()
      );

      if (!member) {
        return res.json({ success: false, error: 'Utilisateur Discord non trouvé' });
      }

      const clientRoleId = config.DISCORD_ROLES["Client"];
      if (!clientRoleId) {
        return res.json({ success: false, error: 'Rôle Client non configuré' });
      }

      await member.roles.add(clientRoleId);
      res.json({ success: true, message: 'Rôle Client ajouté' });

    } catch (error) {
      console.error('Erreur add-client-role:', error);
      res.status(500).json({
        success: false,
        error: 'Erreur lors de l\'ajout du rôle'
      });
    }
  });

  // =============================
  //  CREATE CONTRACT CHANNEL
  // =============================
  app.post('/create-contract-channel', async (req, res) => {
    const { clientNom, clientPrenom, contratId, description, montant, guildId } = req.body;

    try {
      const guild = await discordClient.guilds.fetch(guildId);
      const {
        ChannelType,
        EmbedBuilder,
        ActionRowBuilder,
        ButtonBuilder,
        ButtonStyle
      } = require('discord.js');

      const channelName =
        `contrat-${clientPrenom}-${clientNom}`
          .toLowerCase()
          .replace(/[^a-z0-9-]/g, '');

      const channel = await guild.channels.create({
        name: channelName,
        type: ChannelType.GuildText,
        parent: config.CATEGORY_CONTRATS_ID || null,
        topic: `Contrat #${contratId} - ${clientPrenom} ${clientNom}`
      });

      // Embed correct (ton bug venait d’ici)
      const embed = new EmbedBuilder()
        .setColor(0x3498db)
        .setTitle("📄 Nouveau Contrat")
        .addFields(
          { name: "👤 Client", value: `${clientPrenom} ${clientNom}`, inline: false },
          { name: "💼 Service", value: description, inline: false },
          { name: "💰 Montant", value: `${Number(montant).toFixed(2)} $`, inline: true },
          { name: "🆔 Contrat ID", value: `#${contratId}`, inline: true }
        )
        .setTimestamp()
        .setFooter({ text: "Sterling Law Office" });

      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`call_lawyer_${contratId}`)
          .setLabel("📞 Appeler un avocat")
          .setStyle(ButtonStyle.Primary)
      );

      await channel.send({ embeds: [embed], components: [row] });

      res.json({
        success: true,
        channelId: channel.id,
        channelName: channel.name
      });

    } catch (error) {
      console.error('Erreur create-contract-channel:', error);
      res.status(500).json({
        success: false,
        error: 'Erreur lors de la création du channel'
      });
    }
  });

  // LANCEMENT SERVEUR
  app.listen(PORT, () => {
    console.log(`API Bot démarrée sur http://localhost:${PORT}`);
  });

  return app;
}

module.exports = createBotAPIServer;
